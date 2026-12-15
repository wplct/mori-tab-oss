import { chromium } from "playwright";
import { mkdtempSync, rmSync, readFileSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
// 在全新浏览器 配置加载真实商店归档，所有截图只含本地生成的示例数据。
const chromeStore = process.argv[2] === "chrome";
const target = chromeStore ? "Chrome" : "Edge";
const output = chromeStore ? "release/chrome" : "release";
const root = mkdtempSync(join(tmpdir(), "mori-shop-"));
const addon = join(root, "extension");
execFileSync("unzip", [
  "-q",
  `release/Mori-Tab-${target}-0.3.0.zip`,
  "-d",
  addon,
]);
const ctx = await chromium.launchPersistentContext("", {
  channel: chromeStore ? "chrome" : "msedge",
  ignoreDefaultArgs: ["--disable-extensions"],
  args: ["--enable-unsafe-extension-debugging"],
  viewport: { width: 1280, height: 800 },
});
try {
  const cdp = await ctx.browser().newBrowserCDPSession();
  const { id } = await cdp.send("Extensions.loadUnpacked", { path: addon });
  const p = ctx.pages()[0],
    requests = [],
    errors = [];
  p.setDefaultTimeout(8000);
  p.on("request", (r) => {
    if (/^https?:/.test(r.url())) requests.push(r.url());
  });
  p.on("pageerror", (e) => errors.push(e.message));
  await p.goto("chrome://newtab/");
  await p.locator(".desktop").waitFor();
  assert.equal(await p.evaluate(() => location.host), id);
  assert.deepEqual(
    (await p.evaluate(() => chrome.permissions.getAll())).origins,
    [],
  );
  await p.locator(".wall").evaluate((img) => img.decode());
  await ctx.setOffline(true);
  const data = {
    format: 1,
    images: {},
    desk: {
      groups: ["主页", "办公", "编程", "记录"].map((name, i) => ({
        id: "g" + i,
        name,
        icon: ["Home", "Briefcase", "Code", "Book"][i],
      })),
      items: [],
      prefs: {
        time: true,
        date: true,
        lunar: true,
        newTab: false,
        labels: true,
        autoHide: false,
        wall: "",
        avatar: "",
        blur: 0,
        brightness: 100,
        shade: 14,
        size: 76,
        gap: 30,
        radius: 18,
        engine: "本站",
        custom: "",
      },
    },
  };
  const colors = [
    "#2b6abc",
    "#c64b70",
    "#177a66",
    "#f2bd60",
    "#4e548f",
    "#427686",
    "#894b83",
    "#ff8368",
    "#365893",
    "#267770",
  ];
  const labels = [
    "阅读清单",
    "灵感图库",
    "工具箱",
    "周末计划",
    "个人空间",
    "云盘",
    "音乐收藏",
    "旅行地图",
    "学习笔记",
    "设计资源",
    "配色",
    "手册",
    "字体",
  ];
  for (const [i, name] of labels.entries())
    data.desk.items.push({
      id: "i" + i,
      parent: i >= 10 ? "i2" : "g0",
      name,
      ...(i === 2
        ? { folder: true }
        : {
            url: "https://example.org/" + i,
            image: "",
            color: colors[i % 10],
            text: name.slice(0, 1),
          }),
    });
  // 通过用户界面导入示例，并验证本地图片导出和桌面重开。
  const btn = (name) => p.getByRole("button", { name, exact: true });
  await p.getByTitle("设备与备份").click();
  p.on("dialog", (dialog) => dialog.accept());
  await p.locator('input[accept=".json"]').setInputFiles({
    name: "demo.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(data)),
  });
  await p.getByTitle("工具箱").waitFor();
  if (chromeStore) {
    // 即使导入其他浏览器的备份，初始搜索仍遵守 Chrome 设置。
    assert.equal(
      await p.evaluate(() => typeof chrome.search.query),
      "function",
    );
    assert.deepEqual(
      (await p.evaluate(() => chrome.permissions.getAll())).permissions,
      ["newTabPageOverride", "search"],
    );
    const menu = p.getByTitle("选择搜索引擎");
    assert.equal(await menu.innerText(), "浏览器");
    await menu.click();
    await btn("本站").click();
    await p.locator("#search").fill("灵感");
    await p.locator(".results button").waitFor();
    await p.reload();
    await p.getByTitle("工具箱").waitFor();
    assert.equal(await menu.innerText(), "浏览器");
    await p.locator(".wall").evaluate((img) => img.decode());
  }
  await delay(460);
  await p.screenshot({ path: join(output, "desktop.png") });
  if (!chromeStore)
    copyFileSync(join(output, "desktop.png"), "docs/desktop.png");
  await p.getByTitle("工具箱").click();
  await p.locator(".folderBox").waitFor();
  await delay(420);
  await p.screenshot({ path: join(output, "folder.png") });
  await p.keyboard.press("Escape");
  await p.getByTitle("添加图标").click();
  await p
    .getByPlaceholder("输入网址", { exact: true })
    .fill("https://example.org/");
  await p.getByPlaceholder("默认使用域名").fill("我的主页");
  await p.locator('input[type="file"]').setInputFiles("public/mark.svg");
  await p.locator(".sample img").first().waitFor();
  await btn("添加到桌面").click();
  await p.getByTitle("我的主页").waitFor();
  await p.reload();
  await p.getByTitle("我的主页").locator("img").first().waitFor();
  await p.getByTitle("设备与备份").click();
  const download = p.waitForEvent("download");
  await btn("导出备份").click();
  const backup = JSON.parse(
    readFileSync(await (await download).path(), "utf8"),
  );
  assert.equal(backup.desk.items.length, 14);
  assert.equal(Object.keys(backup.images).length, 1);
  await p.locator('input[accept=".json"]').setInputFiles({
    name: "saved.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(backup)),
  });
  await p.locator('input[accept=".json"]').waitFor({ state: "detached" });
  await p.getByTitle("我的主页").locator("img").first().waitFor();
  assert.deepEqual(requests, []);
  assert.deepEqual(errors, []);
  if (chromeStore) {
    // 在离线上下文捕获真实搜索导航，不向外发送测试词。
    const term = "MoriSearchTest";
    await p.route(/^https?:/, (route) => route.abort());
    const request = p.waitForRequest(
      (r) => r.isNavigationRequest() && r.url().includes(term),
    );
    await p.locator("#search").fill(term);
    await p.locator("#search").press("Enter");
    assert.equal(new URL((await request).url()).protocol, "https:");
    console.log("Chrome 默认搜索导航通过，已拦截测试请求");
  }
  console.log(
    target +
      " 商店 ZIP 通过：零启动主机权限、离线运行、图片、备份恢复、本机操作无 HTTP 请求",
  );
} finally {
  await ctx.close();
  rmSync(root, { recursive: true, force: true });
}
