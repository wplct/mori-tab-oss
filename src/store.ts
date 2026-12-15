import { localOnly, nasOrigin, extension } from "./connection";
import type { Lookup } from "../shared/progress";
import { readEvents } from "./events";
import { useEffect, useState, useSyncExternalStore } from "react";
import {
  createStore,
  getMany,
  setMany,
  get,
  set,
  update,
  clear,
} from "idb-keyval";
import {
  schema,
  validate,
  apply,
  assets,
  initial,
  action,
  type Desk,
  type Action,
} from "../shared/desk";
type Packet = { id: string; op: Action };
type Cache = { desk: Desk; version: number; queue: Packet[]; expires: number };
type Status = "loading" | "setup" | "login" | "ready" | "down";
const empty: Cache = { desk: initial, version: -1, queue: [], expires: 0 };
let state = {
  ...empty,
  status: "loading" as Status,
  offline: false,
  warning: "",
};
const subs = new Set<() => void>();
// 本机和不同服务各有独立缓存，切换时不传送上一个桌面的内容。
const db = extension
  ? createStore("mori:" + (nasOrigin || "local"), "cache")
  : undefined;
const channel = new BroadcastChannel("mori" + nasOrigin);
const key = "desktop-v1";
// 推送本地快照，所有组件共用同一份桌面。
function show(patch: Partial<typeof state>) {
  state = { ...state, ...patch };
  subs.forEach((f) => f());
}
// 订阅桌面和登录状态。
export function useDesk() {
  return useSyncExternalStore(
    (fn) => {
      subs.add(fn);
      return () => {
        subs.delete(fn);
      };
    },
    () => state,
  );
}
// 同一 NAS 的不同端口共享 Cookie，改用按来源隔离的会话。
async function authHeaders(): Promise<Record<string, string>> {
  const session = await get<string>("session", db);
  return session ? { Authorization: "Bearer " + session } : {};
}
// 两种客户端共用固定的 API 前缀，禁止将认证信息跟随重定向发送。
export async function api<T = any>(
  path: string,
  body?: unknown,
  flow?: Lookup,
): Promise<T> {
  if (localOnly) throw Error("请先连接自己的 Mori Tab 服务");
  const response = await fetch(nasOrigin + "/api/" + path, {
    credentials: "omit",
    redirect: "error",
    headers: {
      ...(await authHeaders()),
      "X-Mori": "1",
      ...(flow ? { Accept: "text/event-stream" } : {}),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    method: body === undefined ? "GET" : "POST",
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: flow
      ? AbortSignal.any([flow.signal, AbortSignal.timeout(50000)])
      : AbortSignal.timeout(
          path.startsWith("backup/")
            ? 120000
            : path === "ai/suggest" || path === "settings/model"
              ? 50000
              : 35000,
        ),
  });
  if (response.status === 401) {
    await lock();
    throw Error("请重新登录");
  }
  if (
    flow &&
    response.ok &&
    response.body &&
    response.headers.get("content-type")?.startsWith("text/event-stream")
  )
    return readEvents<T>(response.body, flow.report);
  const result = await response.json();
  if (!response.ok) throw Error(result.error || "操作失败");
  return result;
}
// 保留未同步操作，重新验证后再发送。
async function lock() {
  await set("session", null, db);
  show({ ...empty, status: "login" });
  await update<Cache>(key, (c) => ({ ...(c || empty), expires: 0 }), db);
  channel.postMessage("lock");
}
// 主动退出时清空该浏览器的离线数据。
export async function logout() {
  await sync();
  if (state.queue.length) throw Error("还有未同步内容，请联网后退出");
  await api("auth/revoke", {});
  await clear(db);
  show({ ...empty, status: "login" });
  channel.postMessage("lock");
}
// 持久化图片，队列重试时无需重新选择文件。
export async function stage(data: string, wall = false) {
  const id = crypto.randomUUID();
  await set(id, data, db);
  if (!localOnly) await set("pending:" + id, wall, db);
  return id;
}
// 从本地读取缩略图，首次使用才向 NAS 请求。
export function usePicture(id?: string) {
  const [pic, setPic] = useState({ id: "", data: "" });
  useEffect(() => {
    if (!id || id === "forest") return;
    let active = true;
    // 远程响应转为本地数据 URL 以支持离线显示。
    async function read() {
      let data = await get<string>(id!, db);
      if (!data && !localOnly) {
        const response = await fetch(nasOrigin + "/api/assets/" + id, {
          headers: await authHeaders(),
          credentials: "omit",
          redirect: "error",
        });
        if (!response.ok) return;
        data = await asData(await response.blob());
        if (active) await set(id!, data, db);
      }
      if (active && data) setPic({ id: id!, data });
    }
    read().catch(() => {
      if (active) setPic({ id, data: "" });
    });
    return () => {
      active = false;
    };
  }, [id, state.offline]);
  return id === "forest" ? "/forest.webp" : pic.id === id ? pic.data : "";
}
// 用浏览器标准格式读取上传图片。
export function asData(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}
// 多标签页的本地修改通过 IndexedDB 读写事务串行化。
async function mutate(fn: (c: Cache) => Cache) {
  let next: Cache;
  await update<Cache>(key, (c) => (next = fn(c || empty)), db);
  if (state.status === "ready") show(next!);
  channel.postMessage("refresh");
}
// 第一帧直接应用，再将可重放的操作持久化。
export function commit(...actions: Action[]) {
  const packets = actions.map((a) => ({
    id: crypto.randomUUID(),
    op: action.parse(a),
  }));
  const add = (s: Cache): Cache => ({
    version: s.version,
    expires: s.expires,
    desk: packets.reduce((d, p) => apply(d, p.op), s.desk),
    queue: localOnly ? [] : [...s.queue, ...packets],
  });
  show(add(state));
  void mutate(add)
    .then(schedule)
    .catch(() => show({ warning: "本地存储失败，请检查磁盘空间" }));
}
let timer = 0;
// 拖动连续修改时合并请求。
function schedule() {
  if (localOnly) return;
  clearTimeout(timer);
  timer = window.setTimeout(() => void sync(), 230);
}
// 只上传该批操作依赖的图片。
async function upload(id: string) {
  const wall = await get<boolean>("pending:" + id, db);
  if (typeof wall !== "boolean") return;
  const data = await get<string>(id, db);
  if (!data) throw Error("缺少待上传图片");
  await api("assets/upload", { id, data: data.split(",")[1], wall });
  await set("pending:" + id, null, db);
}
// 网络返回期间仍可编辑，把新操作叠加到 NAS 返回的版本。
export async function sync() {
  if (localOnly || state.status !== "ready") return;
  await navigator.locks.request("mori-sync", async () => {
    const c = await get<Cache>(key, db);
    if (!c || !c.expires || state.status !== "ready") return;
    if (c.expires <= Date.now()) return lock();
    const sent = c.queue.slice(0, 250);
    try {
      for (const id of assets(c.desk)) await upload(id);
      for (const { op } of sent) {
        if (
          (op.type === "add" || op.type === "edit") &&
          "image" in op.item &&
          op.item.image
        )
          await upload(op.item.image);
        if (op.type === "prefs")
          for (const id of [op.values.wall, op.values.avatar])
            if (id) await upload(id);
      }
      const result = sent.length
        ? await api("sync", sent)
        : await api("desktop?version=" + c.version);
      if (result.desk) {
        result.desk = validate(schema.parse(result.desk));
        const ids = new Set(sent.map((p) => p.id));
        await mutate((latest) => {
          const queue = latest.queue.filter((p) => !ids.has(p.id));
          return {
            ...latest,
            version: result.version,
            desk: queue.reduce((d, p) => apply(d, p.op), result.desk),
            queue,
          };
        });
      }
      show({ offline: false, warning: "" });
      if (state.queue.length) schedule();
    } catch (e) {
      if (state.status === "ready")
        show({
          offline: true,
          warning: e instanceof TypeError ? "" : (e as Error).message,
        });
    }
  });
}
// 本地备份使用与自托管服务相同的格式，图片仅由用户选择导出。
async function localBackup() {
  const desk = (await get<Cache>(key, db))?.desk || initial;
  const ids = assets(desk);
  const values = await getMany<string>(ids, db);
  const images = Object.fromEntries(
    ids.map((id, i) => {
      const data = values[i];
      if (!data) throw Error("缺少本机图片，已中止备份");
      return [id, data.split(",")[1]];
    }),
  );
  return { format: 1, desk, images };
}
// 导出当前工作区，不包含会话和模型配置。
export async function backup() {
  await sync();
  if (state.queue.length) throw Error("请等待桌面同步");
  const result = localOnly ? await localBackup() : await api("backup/export");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(result)], { type: "application/json" }),
  );
  a.download = "Mori-" + new Date().toISOString().slice(0, 10) + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
// 恢复前使用版本前提，避免覆盖其他设备刚提交的内容。
export async function restore(file: File) {
  await sync();
  if (state.queue.length) throw Error("请先完成同步");
  if (file.size > 128 * 1024 * 1024) throw Error("备份超过 128 MiB");
  const data = JSON.parse(await file.text());
  if (!confirm("用这份备份替换当前桌面和壁纸？")) return;
  if (localOnly) {
    if (data.format !== 1) throw Error("备份格式不支持");
    const desk = validate(schema.parse(data.desk));
    const entries: [string, string][] = [];
    for (const id of assets(desk)) {
      const b64 = data.images?.[id];
      if (typeof b64 !== "string" || !b64.startsWith("UklGR"))
        throw Error("备份图片不完整");
      const img = new Image();
      img.src = "data:image/webp;base64," + b64;
      await img.decode();
      entries.push([id, img.src]);
    }
    // 图片与完整桌面放入同一事务，解码或配额失败时原数据不变。
    await setMany([...entries, [key, { ...empty, desk }]], db);
    channel.postMessage("refresh");
    location.reload();
    return;
  }
  await navigator.locks.request("mori-sync", async () => {
    const result = await api("backup/import", {
      ...data,
      version: state.version,
    });
    await mutate((c) => ({
      ...c,
      desk: c.queue.reduce((d, p) => apply(d, p.op), result.desk),
      version: result.version,
    }));
  });
}
// 首次登录先取回最新版本，再显示私人桌面。
export async function enter(expires: number, session?: string) {
  if (session) await set("session", session, db);
  await update<Cache>(key, (c) => ({ ...(c || empty), expires }), db);
  const c = await get<Cache>(key, db);
  show({ ...c, status: "ready", offline: false, warning: "" });
  await sync();
}
// 先尝试本地缓存，未登录时再查询是否需要初始化。
export async function boot() {
  const c = await get<Cache>(key, db);
  if (localOnly) {
    show({ ...(c || empty), status: "ready" });
    return;
  }
  if (c && c.expires > Date.now()) {
    show({ ...c, status: "ready" });
    return sync();
  }
  try {
    const status = await api("auth/status");
    if (status.active) return enter(status.expires);
    show({ status: status.setup ? "setup" : "login" });
  } catch {
    show({ status: "down" });
  }
}
channel.onmessage = async (e) => {
  if (e.data === "lock") show({ ...empty, status: "login" });
  else if (state.status === "ready") {
    const c = await get<Cache>(key, db);
    if (c && (localOnly || c.expires)) show(c);
  }
};
window.addEventListener("online", () => void sync());
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) void sync();
});
setInterval(() => {
  if (!document.hidden) void sync();
}, 20000);
