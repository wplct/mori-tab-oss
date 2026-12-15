// 验收仅启动独立临时实例，不接触 NAS 数据或正式绑定。
import { spawn } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
  mkdirSync,
  existsSync,
  statSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import sharp from "sharp";
import { URI } from "otpauth";
import jsQR from "jsqr";
import { chromium } from "playwright";
const dir = mkdtempSync(join(tmpdir(), "mori-test-")),
  url = "http://127.0.0.1:19313";
const server = spawn(process.execPath, ["--import", "tsx", "server/main.ts"], {
  env: { ...process.env, PORT: "19313", DATA_DIR: dir },
  stdio: "inherit",
});
mkdirSync("preview", { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });
try {
  for (let i = 0; i < 100 && !existsSync(dir + "/bootstrap.txt"); i++)
    await sleep(100);
  await sleep(250);
  const ctx = await browser.newContext({
    viewport: { width: 1664, height: 1030 },
  });
  const p = await ctx.newPage();
  p.setDefaultTimeout(4500);
  p.on("pageerror", (e) => console.error("页面错误", e.message));
  p.on("console", (msg) => {
    if (msg.type() === "error") console.log(msg.text().slice(0, 350));
  });
  const btn = (text) => p.getByRole("button", { name: text, exact: true });
  const shot = async (name) => {
    await sleep(300);
    await p.screenshot({ path: "preview/" + name + ".png" });
  };
  await p.goto(url);
  await p.locator("input").waitFor();
  await shot("setup");
  const token = readFileSync(dir + "/bootstrap.txt", "utf8");
  await p.locator("input").fill(token);
  await btn("下一步").click();
  const data = await p.locator(".qr").getAttribute("src");
  const img = await sharp(Buffer.from(data.split(",")[1], "base64"))
    .ensureAlpha()
    .raw()
    .toBuffer();
  const otp = URI.parse(jsQR(new Uint8ClampedArray(img), 300, 300).data);
  const code = otp.generate();
  await p.locator(".digits").fill(code);
  const auth = new Map();
  const [login] = await Promise.all([
    p.waitForResponse((r) => r.url().endsWith("/api/auth/login")),
    btn("完成绑定").click(),
  ]);
  const payload = await login.json();
  assert(!("codes" in payload));
  auth.set(ctx, { Authorization: "Bearer " + payload.session });
  await p.locator(".desktop").waitFor();
  const recoveryFile = dir + "/recovery-codes.txt";
  const readCodes = () => readFileSync(recoveryFile, "utf8").trim().split("\n");
  const [recovery, recovery2] = readCodes();
  assert.equal(readCodes().length, 6);
  assert.equal(statSync(recoveryFile).mode & 0o777, 0o600);
  const mirror = () =>
    JSON.parse(readFileSync(dir + "/sync/desktop.json", "utf8"));
  assert.equal(
    (await ctx.request.get(url + "/recovery-codes.txt")).status(),
    404,
  );
  assert.equal(
    (await ctx.request.get(url + "/sync/desktop.json")).status(),
    404,
  );
  const post = async (path, data, context = ctx) => {
    const res = await context.request.post(url + "/api/" + path, {
      headers: { "x-mori": "1", ...auth.get(context) },
      data,
    });
    if (path === "auth/login" && res.ok())
      auth.set(context, {
        Authorization: "Bearer " + (await res.json()).session,
      });
    return res;
  };
  const snap = async () =>
    (
      await ctx.request.get(url + "/api/desktop", { headers: auth.get(ctx) })
    ).json();
  assert.equal(
    (await post("auth/login", { code, device: "replay" })).status(),
    400,
  );
  console.log("扫码、绑定、防重放通过");
  // 复现暗色扩展给 body 覆盖不透明背景时的绘制顺序。
  await p.addStyleTag({ content: "body {background:rgb(26,29,30)!important}" });
  await p.locator("img.wall").evaluate((img) => img.decode());
  const region = await p.screenshot({
    clip: { x: 180, y: 450, width: 1270, height: 320 },
  });
  assert((await sharp(region).stats()).channels[1].stdev > 12);
  console.log("不透明页面底色下壁纸仍可见");
  await shot("empty");
  for (const [width, height] of [
    [1920, 1080],
    [1440, 900],
    [390, 844],
  ]) {
    await p.setViewportSize({ width, height });
    await shot("empty-" + width);
  }
  await p.setViewportSize({ width: 1664, height: 1030 });
  assert.equal((await snap()).desk.items.length, 0);
  const items = Array.from({ length: 50 }, (_, n) => ({
    id: "i" + n,
    name:
      [
        "Github",
        "云盘",
        "电影",
        "邮件",
        "设计",
        "办公",
        "文档",
        "翻译",
        "视频",
        "阅读",
      ][n % 10] + (n > 9 ? n : ""),
    color: [
      "#15141a",
      "#146bf6",
      "#fc5967",
      "#f8ab16",
      "#9459de",
      "#11746f",
      "#257adc",
      "#d64747",
      "#ed70ae",
      "#197976",
    ][n % 10],
    url: "https://example.org/" + n,
    parent: "g0",
    text: "",
    image: "",
  }));
  const ops = items.map((item) => ({
    id: randomUUID(),
    op: { type: "add", item },
  }));
  assert.equal((await post("sync", ops)).status(), 200);
  assert.equal((await post("sync", ops)).status(), 200);
  assert.equal((await snap()).desk.items.length, 50);
  await p.reload();
  await p.locator('[data-item="i0"]').waitFor();
  await shot("desktop");
  for (const [width, height] of [
    [1920, 1080],
    [1440, 900],
    [390, 844],
  ]) {
    await p.setViewportSize({ width, height });
    await shot("grid-" + width);
    assert.equal(
      await p.evaluate(() => document.documentElement.scrollWidth),
      width,
    );
  }
  await p.setViewportSize({ width: 1440, height: 900 });
  await sleep(350);
  // 按真实鼠标轨迹拖放，验证停留计时和插入位置。
  async function drag(from, to, x = 0.5, wait = 640) {
    const src = await p.locator(from).boundingBox(),
      dst = await p.locator(to).boundingBox();
    await p.mouse.move(src.x + src.width / 2, src.y + 35);
    await p.mouse.down();
    await p.mouse.move(dst.x + dst.width * x, dst.y + dst.height * 0.36, {
      steps: 12,
    });
    await sleep(wait);
    await p.mouse.up();
    await sleep(690);
  }
  await drag("[data-item=i0]", "[data-item=i1]");
  await p.locator(".mosaic").first().waitFor();
  await drag("[data-item=i2]", ".mosaic");
  await p.locator(".mosaic").first().click();
  await shot("folder");
  assert.equal(await p.locator(".folderBox .tile").count(), 3);
  await drag(".folderBox [data-item=i0]", ".leaf");
  assert.equal(
    (await snap()).desk.items.find((i) => i.id === "i0").parent,
    "g0",
  );
  await p.keyboard.press("Escape");
  await drag("[data-item=i4]", "[data-group=g1]");
  await p.locator("[data-group=g0]").click();
  assert.equal(
    (await snap()).desk.items.find((i) => i.id === "i4").parent,
    "g1",
  );
  await drag("[data-item=i6]", "[data-item=i3]", 0.14, 200);
  assert.deepEqual(
    (await snap()).desk.items
      .filter((i) => i.parent === "g0")
      .slice(1, 3)
      .map((i) => i.id),
    ["i6", "i3"],
  );
  await p.locator("[data-item=i3] button").click({ button: "right" });
  await btn("删除").click();
  await btn("撤销").click();
  await sleep(680);
  assert((await snap()).desk.items.some((i) => i.id === "i3"));
  await p.getByTitle("添加图标").click();
  await btn("获取图标").waitFor();
  assert.equal(await btn("AI").count(), 0);
  await shot("add");
  await p
    .getByPlaceholder("输入网址或网站名称")
    .fill("http://192.168.1.10:8080");
  await p.getByPlaceholder("默认使用域名").fill("私人站点");
  await p.evaluate(async () => {
    const blob = await (await fetch("/mark.svg")).blob();
    const clipboardData = new DataTransfer();
    clipboardData.items.add(
      new File([blob], "mori.svg", { type: "image/svg+xml" }),
    );
    window.dispatchEvent(new ClipboardEvent("paste", { clipboardData }));
  });
  await sleep(300);
  await btn("添加到桌面").click();
  await sleep(1000);
  assert((await snap()).desk.items.find((i) => i.name === "私人站点")?.image);
  await p.getByTitle("设置", { exact: true }).click();
  await shot("settings");
  await btn("AI 模型").click();
  await p.locator("input[type=checkbox]").check();
  await p
    .getByPlaceholder("https://api.example.com/v1")
    .fill("http://127.0.0.1:1/v1");
  await p.getByLabel("模型名称").fill("test");
  await p.getByLabel("API Key").fill("temporary");
  await btn("保存配置").click();
  await p.getByText("已保存到 NAS").waitFor();
  const config = await (
    await ctx.request.get(url + "/api/settings/model", {
      headers: auth.get(ctx),
    })
  ).json();
  assert(config.hasKey && !config.key);
  assert.equal((await post("ai/suggest", { query: "测试站点" })).status(), 400);
  await p.keyboard.press("Escape");
  // 在独立测试桌面验证候选图、候选标题、完整目标网址分别保存。
  const icons = await Promise.all(
    ["red", "blue"].map(
      async (background) =>
        "data:image/webp;base64," +
        (
          await sharp({
            create: { width: 32, height: 32, channels: 3, background },
          })
            .webp()
            .toBuffer()
        ).toString("base64"),
    ),
  );
  // 透明黑色图案模拟官网暗色标识，测试候选区和预览区共用配色。
  icons[0] =
    "data:image/svg+xml," +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320" viewBox="0 0 48 48"><path d="M24 2 46 24 24 46 2 24Z" fill="black"/></svg>',
    );
  // 用延迟返回模拟 Pi 等待阶段，验证停止后可以重新发起请求。
  await p.route("**/api/settings/model", (route) =>
    route.fulfill({ json: { enabled: true, pi: true } }),
  );
  let extraReads = 0,
    attempts = 0;
  await p.route("**/api/sites/resolve", async (route) => {
    extraReads++;
    await route.abort();
  });
  await p.route("**/api/ai/suggest", async (route) => {
    assert.equal(route.request().postDataJSON().query, "https://example.org/");
    assert.equal(route.request().headers()["accept"], "text/event-stream");
    if (++attempts === 1) await sleep(1000);
    const result = {
      engine: "pi",
      name: "示例",
      titles: ["示例", "示例代码", "Example – 示例代码分享社区"],
      color: "#0078ad",
      group: "编程",
      url: "https://example.org/",
      icons,
    };
    await route.fulfill({
      contentType: "text/event-stream",
      body:
        'event: progress\ndata: {"stage":"identify"}\n\nevent: result\ndata: ' +
        JSON.stringify(result) +
        "\n\n",
    });
  });
  await p.getByTitle("添加图标").click();
  const target = "https://example.org/project?view=1#first";
  await p.getByPlaceholder("输入网址或网站名称").fill(target);
  await btn("AI").waitFor();
  assert.equal(await btn("获取图标").count(), 0);
  await btn("AI").click();
  await p.getByRole("progressbar", { name: "Pi 执行进度" }).waitFor();
  await shot("pi-progress");
  await btn("停止").click();
  assert.equal(await p.getByRole("progressbar").count(), 0);
  await btn("AI").click();
  await p.locator(".sample .transparent-mark").waitFor();
  await btn("图片图标 1").locator(".transparent-mark").waitFor();
  const colorPicker = p.getByLabel("背景色");
  assert.equal(await colorPicker.inputValue(), "#f5f7ff");
  await colorPicker.fill("#ffccaa");
  await btn("自动配色").click();
  assert.equal(await colorPicker.inputValue(), "#f5f7ff");
  await sleep(230);
  const previewImage = await p.locator(".sample .badge").screenshot();
  const pixel = await sharp(previewImage)
    .extract({ left: 15, top: 10, width: 1, height: 1 })
    .raw()
    .toBuffer();
  assert(pixel[0] > 230 && pixel[1] > 230 && pixel[2] > 230);
  await btn("图片图标 2").click();
  // 小图的提示使用原图尺寸，选回高清图后自动消失。
  const lowRes = p.getByText(/32×32 像素，放大后会模糊/);
  await lowRes.waitFor();
  await btn("图片图标 1").click();
  await lowRes.waitFor({ state: "hidden" });
  await btn("图片图标 2").click();
  await lowRes.waitFor();
  await btn("示例代码").click();
  assert.equal(await btn("图片图标 2").getAttribute("aria-pressed"), "true");
  assert.equal(
    await p.getByPlaceholder("https://", { exact: true }).inputValue(),
    target,
  );
  assert.equal(extraReads, 0);
  await shot("pi");
  await btn("添加到桌面").click();
  await sleep(900);
  const saved = (await snap()).desk.items.find((i) => i.name === "示例代码");
  assert.equal(saved.parent, "g2");
  assert.equal(
    await p.locator("nav .current").getAttribute("data-group"),
    "g2",
  );
  assert.equal(
    await p.locator(".slot.arrived").getAttribute("data-item"),
    saved.id,
  );
  await p.locator(".slot.arrived").waitFor({ state: "detached" });
  // 从编程页新增同名链接到主页的现有文件夹，确认自动展开且定位的是新条目。
  const folder = (await snap()).desk.items.find((i) => i.folder);
  await p.getByTitle("添加图标").click();
  await p
    .getByPlaceholder("输入网址或网站名称")
    .fill("https://example.org/folder");
  await p.getByPlaceholder("默认使用域名").fill("示例代码");
  await p.getByLabel("保存位置").selectOption(folder.id);
  await btn("添加到桌面").click();
  const arrived = p.locator(".folderBox .slot.arrived");
  await arrived.waitFor();
  assert.equal(
    await p.locator("nav .current").getAttribute("data-group"),
    folder.parent,
  );
  assert.notEqual(await arrived.getAttribute("data-item"), saved.id);
  await p.keyboard.press("Escape");
  await sleep(700);
  console.log("跨组添加、文件夹定位、动画收尾和 AI 按钮切换通过");
  assert.equal(saved.url, target);
  const rgb = await sharp(dir + "/sync/assets/" + saved.image + ".webp")
    .raw()
    .toBuffer();
  assert(rgb[2] > 210 && rgb[0] < 20);
  await p.unroute("**/api/settings/model");
  await p.unroute("**/api/ai/suggest");
  await p.unroute("**/api/sites/resolve");
  console.log("标题、图片独立选择与保存通过，没有重复抓取");
  const back = await (
    await ctx.request.get(url + "/api/backup/export", {
      headers: auth.get(ctx),
    })
  ).json();
  assert(Object.keys(back.images).length);
  assert.deepEqual(mirror(), await snap());
  assert(!JSON.stringify(mirror()).includes(recovery));
  for (const [id, bytes] of Object.entries(back.images)) {
    const file = readFileSync(dir + "/sync/assets/" + id + ".webp");
    assert.equal(file.toString("base64"), bytes);
  }
  assert.equal(
    JSON.parse(readFileSync(dir + "/sync/history/00000000.json", "utf8")).desk
      .items.length,
    0,
  );
  const previous = mirror();

  assert(!JSON.stringify(back).includes("temporary"));
  assert.equal(
    (
      await post("backup/import", { ...back, version: (await snap()).version })
    ).status(),
    200,
  );
  assert.equal(
    (await post("sites/resolve", { url: "http://192.168.1.10/" })).status(),
    400,
  );
  assert.deepEqual(mirror(), await snap());
  assert.equal(mirror().version, previous.version + 1);
  assert.deepEqual(
    JSON.parse(
      readFileSync(
        dir +
          "/sync/history/" +
          String(previous.version).padStart(8, "0") +
          ".json",
        "utf8",
      ),
    ),
    previous,
  );
  const other = await browser.newContext();
  assert.equal(
    (
      await post("auth/login", { code: recovery, device: "其他设备" }, other)
    ).status(),
    200,
  );
  assert.equal(
    (
      await post("auth/login", { code: recovery, device: "重复" }, other)
    ).status(),
    400,
  );
  assert.equal(readCodes().length, 5);
  assert(!readCodes().includes(recovery));
  assert(readCodes().includes(recovery2));
  await p.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await ctx.setOffline(true);
  await p.reload({ waitUntil: "domcontentloaded" });
  await p.locator("[data-item=i3]").waitFor();
  console.log(
    "离线缓存启动",
    await p.evaluate(() => Math.round(performance.now())),
    "ms",
  );
  await p.locator("[data-item=i3] button").click({ button: "right" });
  await btn("删除").click();
  await sleep(480);
  assert.equal(
    (
      await post(
        "sync",
        [{ id: randomUUID(), op: { type: "prefs", values: { radius: 25 } } }],
        other,
      )
    ).status(),
    200,
  );
  await ctx.setOffline(false);
  await sleep(1200);
  const newer = await snap();
  assert.equal(newer.desk.prefs.radius, 25);
  assert(!newer.desk.items.some((i) => i.id === "i3"));
  const touch = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
  });
  const mobile = await touch.newPage();
  await mobile.goto(url);
  await mobile.getByText("使用恢复码").click();

  await mobile.locator("input").fill(recovery2);
  await mobile.getByText("进入桌面").click();
  const cell = mobile.locator("[data-item=i5] button");
  await cell.waitFor({ timeout: 4500 });
  const rect = await cell.boundingBox(),
    cdp = await touch.newCDPSession(mobile);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: rect.x + 35, y: rect.y + 26 }],
  });
  await sleep(650);

  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await mobile
    .getByRole("button", { name: "复制网址" })
    .waitFor({ timeout: 2500 });
  console.log("移动端长按菜单通过");
  await mobile.keyboard.press("Escape");
  await sleep(270);
  const dest = await mobile.locator("[data-item=i7] button").boundingBox();
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: rect.x + 35, y: rect.y + 26 }],
  });
  await sleep(320);
  for (let i = 1; i <= 8; i++) {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [
        {
          x: rect.x + 35 + ((dest.x - rect.x) * i) / 8,
          y: rect.y + 26 + ((dest.y - rect.y) * i) / 8,
        },
      ],
    });
    await sleep(15);
  }
  await sleep(520);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await sleep(700);
  assert.equal(
    (await snap()).desk.items.find((i) => i.id === "i5").parent,
    (await snap()).desk.items.find((i) => i.id === "i7").parent,
  );
  assert.notEqual(
    (await snap()).desk.items.find((i) => i.id === "i5").parent,
    "g0",
  );
  console.log("移动端拖拽合并通过");
  await touch.close();
  const sessions = await (
    await ctx.request.get(url + "/api/auth/devices", { headers: auth.get(ctx) })
  ).json();
  await post("auth/revoke", {
    id: sessions.devices.find((i) => i.device === "其他设备").id,
  });
  assert.equal(
    (
      await other.request.get(url + "/api/desktop", {
        headers: auth.get(other),
      })
    ).status(),
    401,
  );
  console.log("跨设备同步、离线编辑、图片、备份与撤销登录通过");
} finally {
  await browser.close();
  server.kill();
  await sleep(100);
  rmSync(dir, { recursive: true, force: true });
}
