import { eventStream } from "./events.ts";
import { configCipher } from "./cipher.ts";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import serve from "@fastify/static";
import { DatabaseSync } from "node:sqlite";
import { randomBytes, randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  unlinkSync,
} from "node:fs";
import { resolve } from "node:path";
import { Secret, TOTP } from "otpauth";
import QR from "qrcode";
import { z } from "zod";
import {
  initial,
  apply,
  action,
  schema,
  validate,
  assets,
  type Desk,
} from "../shared/desk.ts";
import {
  image,
  resolveSite,
  modelSchema,
  suggest,
  usesPi,
  type Model,
} from "./sites.ts";

import {
  digest as hash,
  issueRecovery,
  reconcileRecovery,
  mirror,
} from "./files.ts";

const dir = resolve(process.env.DATA_DIR || ".data");
mkdirSync(dir, { recursive: true, mode: 0o700 });
const app = Fastify({ logger: false, bodyLimit: 10 * 1024 * 1024 });
// 已有桌面副本时禁止将丢失的数据库静默初始化成空桌面。
if (existsSync(dir + "/sync/desktop.json") && !existsSync(dir + "/mori.db"))
  throw Error("原数据库缺失，保留已有桌面副本并停止启动");
const db = new DatabaseSync(dir + "/mori.db");
db.exec(`PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY,v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, hash TEXT UNIQUE, device TEXT, expires INTEGER);
CREATE TABLE IF NOT EXISTS ops(id TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS images(id TEXT PRIMARY KEY,data BLOB,created INTEGER);`);
// 用事务保证操作去重和桌面版本同时落库。
function transaction<T>(fn: () => T) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const value = fn();
    db.exec("COMMIT");
    return value;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
// 读取单用户配置。
function get(k: string) {
  return db.prepare("SELECT v FROM kv WHERE k=?").get(k)?.v as
    string | undefined;
}
// 写入单用户配置。
function set(k: string, v: string) {
  db.prepare("INSERT OR REPLACE INTO kv VALUES(?,?)").run(k, v);
}
// 只在首次启动时生成密钥，避免重置已绑定的身份。
function initFile(name: string, size: number) {
  const file = dir + "/" + name;
  if (!existsSync(file))
    writeFileSync(file, randomBytes(size).toString("hex"), {
      mode: 0o600,
      flag: "wx",
    });
  return readFileSync(file, "utf8").trim();
}
if (get("otp") && !existsSync(dir + "/master.key"))
  throw Error("缺少原始 master.key");
const key = Buffer.from(initFile("master.key", 32), "hex");
const { seal, open } = configCipher(key);
// 已绑定的旧实例只在首次升级时补发可读的恢复码。
function recoveryHashes(): string[] {
  return JSON.parse(get("recovery") || "[]");
}
function prepareRecovery() {
  if (get("issuedRecoveryFile")) return;
  set("recovery", JSON.stringify(issueRecovery(dir, recoveryHashes())));
  set("issuedRecoveryFile", "1");
}
if (get("bound")) {
  transaction(prepareRecovery);
  reconcileRecovery(dir, recoveryHashes());
}
if (!get("otp")) {
  initFile("bootstrap.txt", 20);
  set("otp", seal(new Secret({ size: 20 }).base32));
}
const otp = new TOTP({
  issuer: "Mori Tab",
  label: "NAS",
  secret: open(get("otp")!),
  period: 30,
  digits: 6,
});
const boot = () => !get("bound");
const loginId = (req: FastifyRequest) =>
  db
    .prepare("SELECT id FROM sessions WHERE hash=? AND expires>?")
    .get(
      hash(
        req.headers.authorization?.match(/^Bearer ([\da-f]{64})$/)?.[1] || "",
      ),
      Date.now(),
    )?.id;
const attempts = new Map<string, number[]>();
app.addHook("onRequest", async (req, reply) => {
  reply
    .header("X-Content-Type-Options", "nosniff")
    .header("Referrer-Policy", "no-referrer")
    .header(
      "Content-Security-Policy",
      "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    );
  if (!req.url.startsWith("/api/")) return;
  reply.header("Cache-Control", "private, no-store");
  if (req.method !== "GET" && req.headers["x-mori"] !== "1")
    return reply.code(403).send({ error: "请求来源无效" });
  if (
    ["/api/auth/status", "/api/auth/setup", "/api/auth/login"].includes(
      req.routeOptions.url || "",
    )
  )
    return;
  if (!loginId(req)) return reply.code(401).send({ error: "请重新登录" });
});
app.setErrorHandler((error, req, res) => {
  const e = error as Error & { statusCode?: number };
  if (e instanceof z.ZodError)
    return res
      .code(400)
      .send({ error: "输入格式有误，请检查网址、名称和设置" });
  if (e.statusCode && e.statusCode < 500)
    return res.code(e.statusCode).send({ error: "请求格式或大小不符合要求" });
  console.error(req.routeOptions.url, e.name, e.stack?.split("\n").slice(1, 4));
  return res.code(500).send({ error: "服务处理失败" });
});
// 限制单台设备及全局失败尝试次数。
function throttle(ip: string) {
  for (const k of [ip, "*"]) {
    const recent = (attempts.get(k) || []).filter(
      (t) => Date.now() - t < 300000,
    );
    if (recent.length >= (k === "*" ? 45 : 10)) return true;
    attempts.set(k, [...recent, Date.now()]);
  }
  return false;
}
app.get("/health", async () => ({ ok: db.prepare("SELECT 1").get() != null }));
app.get("/api/auth/status", async (req) => ({
  setup: boot(),
  active: !!loginId(req),
  expires: db
    .prepare("SELECT expires FROM sessions WHERE id=?")
    .get(loginId(req) ?? "")?.expires,
}));
// 首次扫码必须先出示本地一次性凭证。
app.post("/api/auth/setup", async (req, res) => {
  if (throttle(req.ip)) return res.code(429).send({ error: "请五分钟后再试" });
  if (
    !boot() ||
    z.object({ token: z.string() }).parse(req.body).token !==
      readFileSync(dir + "/bootstrap.txt", "utf8").trim()
  )
    return res.code(400).send({ error: "初始化凭证无效" });
  return { qr: await QR.toDataURL(otp.toString(), { width: 300, margin: 2 }) };
});
app.post("/api/auth/login", async (req, res) => {
  if (throttle(req.ip))
    return res.code(429).send({ error: "尝试过多，请五分钟后再试" });
  const { code, token, device } = z
    .object({
      code: z.string().max(64),
      token: z.string().optional(),
      device: z.string().max(50),
    })
    .parse(req.body);
  const setup = boot();
  if (setup && token !== readFileSync(dir + "/bootstrap.txt", "utf8").trim())
    return res.code(400).send({ error: "请先完成初始化" });
  const now = Date.now(),
    delta = otp.validate({ token: code, window: 1, timestamp: now }),
    step = Math.floor(now / 30000) + (delta ?? 0);
  const hashes = recoveryHashes();
  const recovery = !setup && hashes.includes(hash(code));
  if (!recovery && (delta === null || step <= Number(get("last") || 0)))
    return res.code(400).send({ error: "动态码无效或已使用，请等待下一组" });
  const secret = randomBytes(32).toString("hex"),
    expires = now + 30 * 86400000;
  transaction(() => {
    if (setup) {
      set("bound", "1");
      prepareRecovery();
    }
    if (recovery)
      set("recovery", JSON.stringify(hashes.filter((h) => h !== hash(code))));
    else set("last", String(step));
    db.prepare("DELETE FROM sessions WHERE expires<=?").run(now);
    db.prepare("INSERT INTO sessions VALUES(?,?,?,?)").run(
      randomUUID(),
      hash(secret),
      device,
      expires,
    );
  });
  if (setup) unlinkSync(dir + "/bootstrap.txt");
  attempts.delete(req.ip);
  if (recovery) reconcileRecovery(dir, recoveryHashes());
  return { expires, session: secret };
});
app.get("/api/auth/devices", async (req) => ({
  current: loginId(req),
  devices: db
    .prepare("SELECT id,device,expires FROM sessions WHERE expires>?")
    .all(Date.now()),
}));
app.post("/api/auth/revoke", async (req, res) => {
  const current = loginId(req),
    id = z.object({ id: z.string().optional() }).parse(req.body).id || current;
  db.prepare("DELETE FROM sessions WHERE id=?").run(id!);
  return { ok: true };
});
// 每个版本只包含桌面结构及图片标识。
const snapshot = (): { version: number; desk: Desk } =>
  JSON.parse(get("desktop") || JSON.stringify({ version: 0, desk: initial }));
const file = (id: string) =>
  db.prepare("SELECT data FROM images WHERE id=?").get(id)?.data as
    Uint8Array | undefined;
// 数据库提交完成后再发布明文副本，重启和重复请求可修复上次中断的写入。
function publishDesktop(result: ReturnType<typeof snapshot>) {
  validate(schema.parse(result.desk));
  mirror(dir, result, file);
  return result;
}
publishDesktop(snapshot());
// 先写入图片再引用，避免断线后产生损坏图标。
function save(desk: Desk, version: number) {
  validate(schema.parse(desk));
  for (const id of assets(desk))
    if (!db.prepare("SELECT 1 FROM images WHERE id=?").get(id))
      throw Error("缺少图片");
  const result = { version: version + 1, desk };
  set("desktop", JSON.stringify(result));
  return result;
}
app.get("/api/desktop", async (req) => {
  const s = snapshot();
  return String(s.version) === (req.query as { version?: string }).version
    ? { version: s.version }
    : s;
});
app.post("/api/sync", async (req) => {
  const ops = z
    .array(z.object({ id: z.uuid(), op: action }))
    .max(250)
    .parse(req.body);
  return publishDesktop(
    transaction(() => {
      const s = snapshot();
      let changed = false;
      for (const { id, op } of ops)
        if (db.prepare("INSERT OR IGNORE INTO ops VALUES(?)").run(id).changes) {
          s.desk = apply(s.desk, op);
          changed = true;
        }
      return changed ? save(s.desk, s.version) : s;
    }),
  );
});
// 用户图片采用永久标识，重试上传不会重复写入。
app.post("/api/assets/upload", async (req, res) => {
  const { id, data, wall } = z
    .object({ id: z.uuid(), data: z.string(), wall: z.boolean() })
    .parse(req.body);
  if (!file(id)) {
    const bytes = await image(Buffer.from(data, "base64"), wall).catch(
      () => null,
    );
    if (!bytes) return res.code(400).send({ error: "图片无法解码" });
    db.prepare("INSERT OR IGNORE INTO images VALUES(?,?,?)").run(
      id,
      bytes,
      Date.now(),
    );
  }
  return { id };
});
app.get("/api/assets/:id", async (req, res) => {
  const data = file((req.params as { id: string }).id);
  if (!data) return res.code(404).send({ error: "图片不存在" });
  return res.type("image/webp").send(Buffer.from(data));
});
app.get("/api/backup/export", async () => {
  const { desk } = snapshot();
  return {
    format: 1,
    desk,
    images: Object.fromEntries(
      assets(desk).map((id) => [id, Buffer.from(file(id)!).toString("base64")]),
    ),
  };
});
app.post(
  "/api/backup/import",
  { bodyLimit: 128 * 1024 * 1024 },
  async (req, res) => {
    const b = z
      .object({
        format: z.literal(1),
        desk: schema,
        images: z.record(z.string(), z.string()),
        version: z.number(),
      })
      .parse(req.body);
    const desk = validate(b.desk),
      pics = new Map<string, Buffer>();
    for (const id of assets(desk)) {
      if (!b.images[id]) return res.code(400).send({ error: "备份缺少图片" });
      const bytes = Buffer.from(b.images[id], "base64");
      if (
        !bytes.subarray(8, 12).equals(Buffer.from("WEBP")) ||
        !(await image(bytes, true).catch(() => null))
      )
        return res.code(400).send({ error: "备份图片无效" });
      pics.set(id, bytes);
    }
    if (snapshot().version !== b.version)
      return res.code(409).send({ error: "桌面已更新，请同步后再恢复" });
    return publishDesktop(
      transaction(() => {
        for (const [id, data] of pics)
          db.prepare("INSERT OR IGNORE INTO images VALUES(?,?,?)").run(
            id,
            data,
            Date.now(),
          );
        return save(desk, b.version);
      }),
    );
  },
);
app.post("/api/sites/resolve", async (req, res) => {
  const url = z
    .object({ url: z.url({ protocol: /^https?$/ }) })
    .parse(req.body).url;
  const message = "内网或无法访问的网站，请手动填写";
  if (req.headers.accept === "text/event-stream")
    return eventStream(
      res,
      (flow) => resolveSite(url, flow),
      () => message,
    );
  return resolveSite(url).catch(() => res.code(400).send({ error: message }));
});
// 变更接口主机时必须重新提供密钥，禁止沿用旧凭据。
function model(): Model {
  return get("model")
    ? JSON.parse(open(get("model")!))
    : { base: "", name: "", key: "", enabled: false };
}
app.get("/api/settings/model", async () => {
  const m = model();
  const { key, ...config } = m;
  return { ...config, hasKey: !!key, pi: usesPi(m) };
});
app.post("/api/settings/model", async (req, res) => {
  const m = modelSchema.parse(req.body),
    old = model();
  if (!m.key && m.base === old.base) m.key = old.key;
  if ((req.body as { test?: boolean }).test) return runAI(m, "", true, res);
  set("model", seal(JSON.stringify(m)));
  return { ok: true };
});
// 仅将可读错误返回界面，不回传上游密钥或原始响应。
function aiMessage(e: unknown) {
  const msg = e instanceof Error ? e.message : "";
  return /^(模型请求|接口响应|含网址|未获得|非公开|请先启用|请使用|请先配置)/.test(
    msg,
  )
    ? msg
    : "模型连接或响应异常，可手动添加";
}
// 保留旧网页及设置页的 JSON 请求，流式请求使用相同的模型和错误处理。
async function runAI(m: Model, q: string, test: boolean, res: FastifyReply) {
  try {
    return await suggest(m, q, test);
  } catch (e) {
    return res.code(400).send({ error: aiMessage(e) });
  }
}
app.post("/api/ai/suggest", async (req, res) => {
  const query = z
    .object({ query: z.string().trim().min(1).max(512) })
    .parse(req.body).query;
  const config = model();
  if (req.headers.accept === "text/event-stream")
    return eventStream(
      res,
      (flow) => suggest(config, query, false, flow),
      aiMessage,
    );
  return runAI(config, query, false, res);
});
if (existsSync("dist")) await app.register(serve, { root: resolve("dist") });
await app.listen({
  port: Number(process.env.PORT || 18276),
  host: process.env.HOST || "127.0.0.1",
});
