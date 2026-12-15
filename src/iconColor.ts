// 把 RGB 分量转到线性空间，避免把饱和蓝色误判为亮底。
function channel(n: number) {
  const c = n / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}
// 计算人眼感知的相对亮度。
function luminance(r: number, g: number, b: number) {
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}
// 由六位十六进制背景色计算文字前景色。
export function ink(color: string) {
  const rgb = parseInt(color.slice(1), 16);
  return luminance(rgb >> 16, (rgb >> 8) & 255, rgb & 255) > 0.179
    ? "#111821"
    : "#ffffff";
}
// 仅对透明标志选底。低透明度的边缘按实际覆盖面积计权，完整图片保留原色。
export function iconTone(pixels: Uint8ClampedArray) {
  let clear = 0,
    weight = 0,
    light = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const alpha = pixels[i + 3] / 255;
    if (alpha < 0.12) clear++;
    if (alpha < 0.25) continue;
    weight += alpha;
    light += alpha * luminance(pixels[i], pixels[i + 1], pixels[i + 2]);
  }
  if (!weight || clear < (pixels.length / 4) * 0.06) return "";
  return light / weight < 0.195 ? "#f5f7ff" : "#182432";
}
// 在浏览器本地缩小取样，避免全尺寸读取上传图片。
export function sampleIcon(img: HTMLImageElement) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 32;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(img, 0, 0, 32, 32);
  return iconTone(ctx.getImageData(0, 0, 32, 32).data);
}
