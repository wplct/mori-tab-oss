import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { build } from "vite";
import sharp from "sharp";

// 从当前依赖提取前端发行包的许可原文，连同项目许可证一同分发。
function notices() {
  const base = "node_modules/.pnpm";
  const licenses = [readFileSync("LICENSE", "utf8")];
  for (const name of [
    "react",
    "react-dom",
    "scheduler",
    "@dnd-kit/accessibility",
    "@dnd-kit/core",
    "@dnd-kit/utilities",
    "motion",
    "framer-motion",
    "motion-dom",
    "motion-utils",
    "idb-keyval",
    "lucide-react",
    "zod",
    "tslib",
  ]) {
    const entry = readdirSync(base).find((x) =>
      x.startsWith(name.replace("/", "+") + "@"),
    );
    const dir = join(base, entry, "node_modules", name);
    const file = readdirSync(dir).find((x) => /^licen[cs]e(\.|$)/i.test(x));
    licenses.push(name + "\n" + readFileSync(join(dir, file), "utf8"));
  }
  return licenses.join("\n-------------------------------------\n");
}

// 商店包没有固定服务器，也没有安装时主机权限。测试构建额外允许独立实例的回环地址。
export async function buildExtension(
  outDir,
  test = false,
  chromeStore = false,
) {
  await build({
    mode: "extension",
    define: {
      "import.meta.env.MORI_CHROME_STORE": JSON.stringify(chromeStore),
      "import.meta.env.MORI_TEST_LOOPBACK": JSON.stringify(test ? "yes" : "no"),
    },
    build: { outDir },
  });
  writeFileSync(join(outDir, "LICENSES.txt"), notices());
  const icons = {};
  for (const s of [16, 32, 48, 128]) {
    const name = "icon-" + s + ".png";
    await sharp("public/mark.svg", { density: 288 })
      .resize(s, s)
      .png()
      .toFile(join(outDir, name));
    icons[s] = name;
  }
  const manifest = {
    manifest_version: 3,
    name: "Mori Tab",
    version: "0.3.0",
    description:
      "用松林壁纸、时钟和可拖拽的快捷方式替换新标签页。支持文件夹、本机备份与可选的自托管同步。",
    chrome_url_overrides: { newtab: "index.html" },
    icons,
    ...(chromeStore ? { permissions: ["search"] } : {}),
    optional_host_permissions: [
      "https://*/*",
      ...(test ? ["http://127.0.0.1:19314/*"] : []),
    ],
    content_security_policy: {
      extension_pages: `default-src 'self'; script-src 'self'; connect-src https: ${test ? "http://127.0.0.1:19314" : ""}; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`,
    },
  };
  writeFileSync(
    join(outDir, "manifest.json"),
    JSON.stringify(manifest, null, 2) + "\n",
  );
}

// 每次从干净的构建目录生成可直接上传的商店 ZIP。
if (import.meta.main) {
  const chromeStore = process.argv[2] === "chrome";
  const target = chromeStore ? "Chrome" : "Edge";
  const dir = resolve(chromeStore ? "release/chrome/extension" : "extension");
  await buildExtension(dir, false, chromeStore);
  mkdirSync("release", { recursive: true });
  const { version } = JSON.parse(readFileSync(join(dir, "manifest.json")));
  const zip = execFileSync("zip", ["-qrX", "-", ".", "-x", "*.DS_Store"], {
    cwd: dir,
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, COPYFILE_DISABLE: "1" },
  });
  writeFileSync(`release/Mori-Tab-${target}-${version}.zip`, zip);
  await sharp("public/mark.svg", { density: 576 })
    .resize(300, 300)
    .png()
    .toFile(chromeStore ? "release/chrome/logo.png" : "release/logo.png");
}
