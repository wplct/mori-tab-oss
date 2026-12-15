import test from "node:test";
import assert from "node:assert/strict";
import { iconTone, ink } from "../src/iconColor.ts";
import sharp from "sharp";
import { iconCandidate, proxyDomain, rankedIcons } from "../server/sites.ts";

// 模拟小 favicon 排在高清应用图标前面，并夹有一张不适合方形裁剪的横幅。
test("按图片实际像素优先选高清方图，去重且保留低清备选", async () => {
  const [tiny, banner, app] = await Promise.all(
    [
      [32, 32],
      [800, 160],
      [512, 512],
    ].map(async ([width, height]) =>
      iconCandidate(
        await sharp({
          create: { width, height, channels: 3, background: "#ffda52" },
        })
          .png()
          .toBuffer(),
      ),
    ),
  );
  assert.equal(tiny.score, 32);
  assert.equal(app.score, 320);
  assert.deepEqual(rankedIcons([tiny, banner, app, app]), [
    app.icon,
    tiny.icon,
    banner.icon,
  ]);
  assert.deepEqual(rankedIcons([tiny]), [tiny.icon]);
});

// 小画布的矢量图可以重新渲染，不能当作同尺寸位图降级。
test("小尺寸 SVG 按桌面裁剪分辨率渲染", async () => {
  const vector = await iconCandidate(
    Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/></svg>',
    ),
  );
  const meta = await sharp(
    Buffer.from(vector.icon.split(",")[1], "base64"),
  ).metadata();
  assert.equal(meta.width, 320);
  assert.equal(meta.height, 320);
});

// 透明像素的 RGB 不应影响黑色或白色图案的衬底。
test("黑鲸鱼配浅底、白标配深底，完整图片不重新着色", () => {
  assert.equal(
    iconTone(new Uint8ClampedArray([0, 0, 0, 255, 0, 0, 0, 0])),
    "#f5f7ff",
  );
  assert.equal(
    iconTone(new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 0])),
    "#182432",
  );
  assert.equal(
    iconTone(new Uint8ClampedArray([0, 0, 0, 255, 200, 30, 30, 255])),
    "",
  );
  assert.equal(ink("#ffeb90"), "#111821");
  assert.equal(ink("#12304c"), "#ffffff");
});
// 域名列表以标签为边界，不能误匹配其他后缀相近的主机。
test("代理仅对指定站点及子域使用远端解析", () => {
  const list = ["google.com", "gstatic.com"];
  for (const host of ["google.com", "gemini.google.com", "www.gstatic.com"])
    assert(proxyDomain(host, list));
  for (const host of [
    "notgoogle.com",
    "google.com.example.com",
    "nas.local",
    "192.168.0.1",
  ])
    assert(!proxyDomain(host, list));
});

// 单独加载带代理配置的模块，使用保留的测试域名确认不会先尝试本地解析。
test("代理域名在解析前选路，内网和非标准端口仍拒绝", async () => {
  const socket = process.env.MORI_PROXY_SOCKET,
    domains = process.env.MORI_PROXY_DOMAINS;
  try {
    process.env.MORI_PROXY_SOCKET = "/tmp/mori-test.sock";
    process.env.MORI_PROXY_DOMAINS = "site.invalid";
    const { publicAddress } = await import(
      "../server/sites.ts?proxy-test" as string
    );
    const route = await publicAddress(new URL("https://app.site.invalid/"));
    assert(route.proxied);
    for (const url of [
      "https://nas.local/",
      "https://127.0.0.1/",
      "https://app.site.invalid:2222/",
      "https://user@app.site.invalid/",
    ])
      await assert.rejects(publicAddress(new URL(url)), /非公开站点/);
  } finally {
    if (socket === undefined) delete process.env.MORI_PROXY_SOCKET;
    else process.env.MORI_PROXY_SOCKET = socket;
    if (domains === undefined) delete process.env.MORI_PROXY_DOMAINS;
    else process.env.MORI_PROXY_DOMAINS = domains;
  }
});
