import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  rmSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { once } from "node:events";
import { chromium } from "playwright";
import sharp from "sharp";
import { URI } from "otpauth";
import jsQR from "jsqr";
import { buildExtension } from "../tools/extension.mjs";

// 在独立的临时浏览器配置下安装扩展，不触碰日常浏览器或正式设备。
async function withExtension(channel, path, run) {
  const ctx = await chromium.launchPersistentContext("", {
    channel,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: ["--enable-unsafe-extension-debugging"],
  });
  try {
    ctx.setDefaultTimeout(15000);
    const pipe = await ctx.browser().newBrowserCDPSession();
    const { id } = await pipe.send("Extensions.loadUnpacked", { path });
    const p = ctx.pages()[0];
    const errors = [];
    ctx.on("weberror", (event) => {
      console.error(event.error().message);
      errors.push(event.error().message);
    });
    await p.goto("chrome://newtab/");
    await p.locator(".desktop").waitFor();
    assert.equal(
      await p.evaluate(() => location.href),
      "chrome-extension://" + id + "/index.html",
    );
    assert.equal(
      await p.locator(".wall").evaluate(async (img) => {
        await img.decode();
        return img.naturalWidth;
      }),
      3840,
    );
    await run(p, ctx);
    assert.deepEqual(errors, []);
    console.log(
      channel,
      ctx.browser().version(),
      "新标签页、NAS 连接与壁纸通过",
    );
  } finally {
    await ctx.close();
  }
}

// 只在临时测试服务器上绑定一次，后续用独立测试设备登录。
async function bind(web, data) {
  await web
    .getByPlaceholder("首次绑定凭证")
    .fill(readFileSync(join(data, "bootstrap.txt"), "utf8"));
  await web.getByText("下一步").click();
  const qr = await web.locator(".qr").getAttribute("src");
  const pixels = await sharp(Buffer.from(qr.split(",")[1], "base64"))
    .ensureAlpha()
    .raw()
    .toBuffer();
  const otp = URI.parse(jsQR(new Uint8ClampedArray(pixels), 300, 300).data);
  await web.locator(".digits").fill(otp.generate());
  await web.getByText("完成绑定").click();
  await web.locator(".desktop").waitFor();
}

// 使用真实文件上传、裁切和保存，覆盖图片单独同步的路径。
async function add(page, name) {
  await page.getByTitle("添加图标").click();
  await page.getByPlaceholder(/^输入网址/).fill("https://example.org/");
  await page.getByPlaceholder("默认使用域名").fill(name);
  await page.locator('input[type="file"]').setInputFiles("public/mark.svg");
  await page.locator(".sample .badge img").first().waitFor();
  await page.getByText("添加到桌面").click();
  await page.getByTitle(name).waitFor();
}

// 分别验证网页到插件、插件到网页、离线重新打开新标签和恢复网络后上传。
async function syncTest(p, ctx, origin, data, channel) {
  const web = await ctx.newPage();
  await web.goto(origin);
  await bind(web, data);
  const uploaded = web.waitForResponse(
    (r) => r.url() === origin + "/api/sync" && r.ok(),
  );
  await add(web, "网页添加");
  await uploaded;
  await p.bringToFront();
  // 在独立实例连接前验证本地桌面不上传，重开标签保留内容。
  await add(p, "仅本机");
  await p.reload();
  await p.getByTitle("仅本机").waitFor();
  await p.getByTitle("设备与备份").click();
  const field = p.getByPlaceholder("https://nas.example.org");
  await field.fill("https://user@example.org/path");
  await p.getByText("授权并连接").click();
  await p.getByRole("alert").waitFor();
  await field.fill(origin);
  await p.getByText("授权并连接").click();
  await p.getByText("使用恢复码").click();
  await p
    .getByPlaceholder("恢复码")
    .fill(
      readFileSync(join(data, "recovery-codes.txt"), "utf8").split("\n")[0],
    );
  await p.getByText("进入桌面").click();
  await p.getByTitle("网页添加").locator("img").first().waitFor();
  await ctx.setOffline(true);
  await add(p, "离线添加");
  await p.getByText(/1 项待同步/).waitFor();
  const next = await ctx.newPage();
  await next.addInitScript(() => {
    // 记录缓存数据真正挂到桌面的时刻，排除默认壁纸和加载占位。
    const observer = new MutationObserver(() => {
      if (document.querySelector('[title="离线添加"]')) {
        window.deskMs = performance.now();
        observer.disconnect();
      }
    });
    observer.observe(document, { subtree: true, childList: true });
  });
  await next.goto("chrome://newtab/");
  await next.getByTitle("离线添加").waitFor();
  await next.getByTitle("网页添加").locator("img").first().waitFor();
  console.log(
    channel,
    "离线新标签页显示缓存桌面",
    Math.round(await next.evaluate(() => window.deskMs)),
    "ms",
  );
  await next.getByText(/1 项待同步/).waitFor();
  await p.close();
  const sent = next.waitForResponse(
    (r) => r.url() === origin + "/api/sync" && r.ok(),
  );
  await ctx.setOffline(false);
  await sent;
  await web.bringToFront();
  await web.reload();
  await web.getByTitle("离线添加").locator("img").first().waitFor();
  const snap = JSON.parse(
    readFileSync(join(data, "sync/desktop.json"), "utf8"),
  );
  assert.deepEqual(
    snap.desk.items.map((i) => i.name),
    ["网页添加", "离线添加"],
  );
  for (const item of snap.desk.items)
    assert(existsSync(join(data, "sync/assets", item.image + ".webp")));
  await next.bringToFront();
  await next.getByTitle("设备与备份").click();
  // 必选测试权限不能通过 API 移除，检查真实撤销目标并模拟浏览器的成功响应。
  await next.evaluate((expected) => {
    chrome.permissions.remove = async ({ origins }) => {
      if (origins.length !== 1 || origins[0] !== expected + "/*")
        throw Error("撤销目标错误");
      return true;
    };
  }, origin);
  await next.getByText("返回本机桌面并撤销主机权限").click();
  await next.getByTitle("仅本机").waitFor();
  assert.equal(await next.getByTitle("网页添加").count(), 0);
  console.log(channel, "双向同步、图片、离线重连和本机隔离通过");
}

// 临时实例只使用回环地址，自动化测试不接触用户自己的 NAS。
async function test() {
  const channels = ["msedge"];
  const root = mkdtempSync(join(tmpdir(), "mori-extension-"));
  const dir = join(root, "addon");
  const origin = "http://127.0.0.1:19314";
  try {
    await buildExtension(dir, true);
    const manifest = JSON.parse(
      readFileSync(join(dir, "manifest.json"), "utf8"),
    );
    assert.equal(manifest.host_permissions, undefined);
    // 无界面模式无法点击原生授权框，仅测试清单预先授予回环测试服务。
    manifest.host_permissions = [origin + "/*"];
    manifest.optional_host_permissions = ["https://*/*"];
    writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest));
    assert.equal(manifest.permissions, undefined);
    assert.equal(manifest.content_scripts, undefined);
    for (const channel of channels) {
      const data = join(root, channel);
      const api = spawn(
        process.execPath,
        ["--import", "tsx", "server/main.ts"],
        {
          env: {
            ...process.env,
            DATA_DIR: data,
            HOST: "127.0.0.1",
            PORT: "19314",
          },
          stdio: "inherit",
        },
      );
      const exited = once(api, "exit");
      try {
        for (
          let i = 0;
          i < 300 && !existsSync(join(data, "bootstrap.txt"));
          i++
        )
          await sleep(80);
        assert(existsSync(join(data, "bootstrap.txt")));
        await withExtension(channel, dir, (p, ctx) =>
          syncTest(p, ctx, origin, data, channel),
        );
      } finally {
        api.kill();
        await exited;
      }
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
await test();
