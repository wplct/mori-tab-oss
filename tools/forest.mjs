// 以固定种子绘制暮色松林、湖面倒影和亮灯的木屋。
import { createCanvas } from "@napi-rs/canvas";
import sharp from "sharp";
let seed = 12041;
// 使用相同的随机序列保证每次构建壁纸一致。
const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const w = 3840,
  h = 2160,
  lake = 1570,
  canvas = createCanvas(w, h),
  c = canvas.getContext("2d");
// 绘制矩形色块。
function rect(x, y, a, b, col) {
  c.fillStyle = col;
  c.fillRect(x, y, a, b);
}
// 绘制剪影。
function poly(col, ...points) {
  c.beginPath();
  for (let i = 0; i < points.length; i += 2) c.lineTo(points[i], points[i + 1]);
  c.closePath();
  c.fillStyle = col;
  c.fill();
}
// 在雾气中叠加柔光。
function glow(x, y, a, b, col) {
  c.save();
  c.translate(x, y);
  c.scale(a, b);
  const g = c.createRadialGradient(0, 0, 0, 0, 0, 1);
  g.addColorStop(0, col);
  g.addColorStop(1, "transparent");
  rect(-1, -1, 2, 2, g);
  c.restore();
}
// 用不同尺度的锯齿、下垂枝条和针叶生成松树。
function pine(x, y, size, col, detail = false) {
  c.save();
  c.translate(x, y - size);
  c.scale(size, size);
  c.rotate((r() - 0.5) * 0.07);
  poly(col, 0, 0, 0.013, 1, -0.014, 1);
  const count = detail ? 112 : 44;
  for (let i = 0; i < count; i++) {
    let f = ((i + 0.6) / count) * 0.88,
      side = i % 2 ? 1 : -1,
      a = (0.009 + 0.19 * f ** 0.77) * (0.42 + 0.62 * r()) * side,
      b = 0.012 + Math.abs(a) * (0.2 + 0.67 * r());
    poly(col, 0, f, a, f + b, 0, f + b * 0.75);
    let n = detail ? 34 : 7;
    for (let j = 0; j < n; j++) {
      let t = r(),
        xx = t * a,
        yy = f + b * t,
        dx = (0.25 + r()) * (1.03 - t) * a * 0.45,
        dy = Math.abs(dx) * (0.45 + 1.2 * r());
      poly(col, xx, yy - 0.005, xx + dx, yy + dy, xx, yy + dy * 0.66);
      if (detail)
        for (let k = 0; k < 5; k++) {
          let q = r();
          let u = xx + dx * q,
            v = yy + dy * q;
          poly(
            col,
            u,
            v - 0.004,
            u + side * r() * 0.011,
            v + 0.003 + r() * 0.021,
            u - 0.006 * side,
            v + 0.004,
          );
        }
    }
  }
  c.restore();
}
let sky = c.createLinearGradient(0, 0, 0, lake);
["#081c2b", "#294955", "#769493", "#e4bd97"].forEach((s, i) =>
  sky.addColorStop(i / 3, s),
);
rect(0, 0, w, h, sky);
for (let i = 0; i < 1200; i++)
  rect(
    r() * w,
    r() * 940,
    1 + r() * 2,
    1 + r() * 2,
    "rgba(215,250,255," + r() * 0.6 + ")",
  );
glow(2680, 780, 1100, 680, "#f0c9ad80");
for (let i = 0; i < 410; i++)
  glow(r() * w, 340 + r() * 910, 100 + 700 * r(), 15 + 140 * r(), "#a2d2cf11");
// 让远山逐层靠拢，两侧树木形成取景框。
for (let j = 0; j < 7; j++) {
  const color = [
    "#708789",
    "#5e787e",
    "#41616a",
    "#30525b",
    "#1a4049",
    "#10323b",
    "#09232a",
  ][j];
  let noise = 0;
  for (let x = 0; x < w; x += 5) {
    noise = noise * 0.969 + (r() - 0.5) * 17;
    let y =
      850 +
      j * 120 +
      noise +
      Math.sin(x / 326 + j * 1.8) * 124 +
      Math.sin(x / 133 + j * 2) * 35 -
      Math.pow(Math.abs(x - 2080) / 2010, 2) * (640 + j * 52);
    rect(x, y, 6, lake - y, color);
    if (j > 0 && r() < 0.45) pine(x, y + 25, 30 + r() * j * j * 12, color);
  }
  for (let i = 0; i < 30; i++)
    glow(
      r() * w,
      935 + j * 101 + r() * 135,
      250 + r() * 900,
      60 + r() * 130,
      "#9ccacc24",
    );
}
for (let i = 0; i < 80; i++) {
  let x = r() * w;
  pine(
    x,
    lake + 25,
    140 + r() * 240 + Math.pow(Math.abs(x - 2130) / 2120, 3) * 1450,
    "#071e23",
    true,
  );
}
rect(0, lake - 28, w, 60, "#06181d");
// 林间木屋和窗棂。
c.save();
c.translate(2740, 1539);
glow(0, -90, 440, 300, "#ffc47645");
rect(-260, -185, 502, 185, "#151f20");
poly("#142125", -130, -310, 20, -173, -280, -173);
for (let i = -250; i < 245; i += 4) rect(i, -176, 1, 169, "#493d2e");
for (let i = -236; i < 221; i += 47) {
  rect(i, -147, 38, 120, "#100f0d");
  let g = c.createLinearGradient(0, -146, 0, -30);
  g.addColorStop(0, "#ffad50");
  g.addColorStop(1, i < 0 ? "#ffe1a0" : "#cd6c31");
  rect(i + 4, -143, 31, 112, g);
  rect(i, -116, 38, 5, "#38251a");
  rect(i + 18, -146, 3, 116, "#623a20");
}
poly(
  "#08181c",
  -340,
  -150,
  -135,
  -337,
  173,
  -337,
  309,
  -150,
  49,
  -150,
  -134,
  -301,
  -303,
  -150,
);
poly("#22363a", -135, -337, 175, -337, 314, -152, 64, -152);
for (let i = -131; i < 178; i += 9)
  poly("#16282d", i, -334, i + 4, -334, i + 145, -152, i + 141, -152);
poly(
  "#0a171b",
  -353,
  -146,
  -136,
  -345,
  80,
  -144,
  59,
  -141,
  -136,
  -323,
  -330,
  -143,
);
rect(-285, -24, 575, 23, "#0a171b");
rect(-268, -18, 540, 3, "#a37449");
for (let x of [-280, -100, 180, 266]) rect(x, -162, 8, 148, "#161b18");
for (let x of [-155, 105]) glow(x, -81, 245, 146, "#ffa23350");
c.restore();
for (let i = 0; i < 230; i++)
  glow(r() * w, lake - 14, 100, 10 + r() * 20, "#06171bf0");
for (let x of [2300, 3070, 3200, 3560, 300, 600, 750])
  pine(x, 1560, 330 + r() * 600, "#041619", true);
let copy = createCanvas(w, lake);
copy.getContext("2d").drawImage(canvas, 0, 0);
for (let y = lake; y < h; y++) {
  let d = y - lake;
  let s = (r() - 0.5) * (5 + d * 0.35);
  c.drawImage(copy, 0, lake - 1 - d, w, 1, s, y, w, 1);
  rect(0, y, w, 1, "rgba(5,24,29," + (0.28 + r() * 0.28) + ")");
  for (let k = 0; k < 12; k++) rect(r() * w, y, r() * 80, 1, "#aedfdc13");
}
for (let side of [-1, 1])
  for (let i = 0; i < 9; i++)
    pine(
      1920 + side * (1390 + r() * 600),
      1880 + r() * 410,
      1450 + r() * 1700,
      "#031216",
      true,
    );
for (let i = 0; i < 470; i++) {
  let x = r() * w,
    y = h - 100 + r() * 200 - 450 * Math.pow(Math.abs(x - 1920) / 1920, 3);
  glow(x, y, 215, 40 + r() * 100, "#020f13dd");
}
for (let i = 0; i < 65; i++) {
  let x = r() * w,
    y = 870 + r() * 1250;
  glow(x, y, 14, 14, "#fbd9753d");
  glow(x, y, 4, 4, "#ffeaa3ae");
}
let pixels = c.getImageData(0, 0, w, h);
for (let i = 0; i < pixels.data.length; i += 4) {
  let n = (r() - 0.5) * 9;
  for (let j = 0; j < 3; j++) pixels.data[i + j] += n;
}
await sharp(pixels.data, { raw: { width: w, height: h, channels: 4 } })
  .webp({ quality: 89 })
  .toFile("public/forest.webp");
await sharp("public/forest.webp")
  .resize(980)
  .png()
  .toFile(".forest-preview.png");
