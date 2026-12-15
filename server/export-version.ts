// 只读历史快照和 WebP 图片，生成可从网页导入的独立备份。
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { assets, schema, validate } from "../shared/desk.ts";
const dir = resolve(process.env.DATA_DIR || ".data");
const version = process.argv[2];
if (!/^\d+$/.test(version)) throw Error("请输入历史版本号");
const name = version.padStart(8, "0");
const state = JSON.parse(
  readFileSync(dir + "/sync/history/" + name + ".json", "utf8"),
);
if (state.version !== Number(version)) throw Error("版本号不匹配");
const desk = validate(schema.parse(state.desk));
const images = Object.fromEntries(
  assets(desk).map((id) => [
    id,
    readFileSync(dir + "/sync/assets/" + id + ".webp").toString("base64"),
  ]),
);
mkdirSync(dir + "/backups", { recursive: true, mode: 0o700 });
const path = dir + "/backups/desktop-" + name + "-" + Date.now() + ".json";
writeFileSync(path, JSON.stringify({ format: 1, desk, images }), {
  mode: 0o600,
  flag: "wx",
  flush: true,
});
console.log("已生成", path);
