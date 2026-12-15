import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { assets, type Desk } from "../shared/desk.ts";

// 写完并刷盘后再原子替换，避免中途断电留下半份文件。
function publish(path: string, data: string | Uint8Array) {
  const temp = path + "." + randomUUID() + ".tmp";
  writeFileSync(temp, data, { mode: 0o600, flag: "wx", flush: true });
  renameSync(temp, path);
}

// 每个同步版本单独保留。图片只写一份，历史版本沿用原始标识。
export function mirror(
  dir: string,
  state: { version: number; desk: Desk },
  read: (id: string) => Uint8Array | undefined,
) {
  const base = dir + "/sync";
  for (const folder of ["assets", "history"])
    mkdirSync(base + "/" + folder, { recursive: true, mode: 0o700 });
  const current = base + "/desktop.json";
  const content = JSON.stringify(state, null, 2) + "\n";
  const history =
    base + "/history/" + String(state.version).padStart(8, "0") + ".json";
  if (existsSync(history) && readFileSync(history, "utf8") !== content)
    throw Error("该版本已有不同的桌面快照，已停止覆盖");
  for (const id of assets(state.desk)) {
    const path = base + "/assets/" + id + ".webp";
    if (existsSync(path)) continue;
    const image = read(id);
    if (!image) throw Error("桌面图片缺失");
    publish(path, image);
  }
  if (!existsSync(history)) publish(history, content);
  if (!existsSync(current) || readFileSync(current, "utf8") !== content)
    publish(current, content);
}

// 数据库仅以摘要校验，NAS 上的明文只由文件所有者读取。
export const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");

// 首次升级追加六个新码，保留旧码摘要。重启不会再创建一批。
export function issueRecovery(dir: string, existing: string[]) {
  const codes = Array.from({ length: 6 }, () =>
    randomBytes(10).toString("hex"),
  );
  publish(dir + "/recovery-codes.txt", codes.join("\n") + "\n");
  return [...existing, ...codes.map(digest)];
}

// 仅保留仍有效的明文码，登录事务完成后和重启时均核对。
export function reconcileRecovery(dir: string, hashes: string[]) {
  const path = dir + "/recovery-codes.txt";
  if (!existsSync(path)) return;
  const codes = readFileSync(path, "utf8").split(/\s+/).filter(Boolean);
  const valid = codes.filter((code) => hashes.includes(digest(code)));
  if (valid.length !== codes.length)
    publish(path, valid.map((code) => code + "\n").join(""));
}
