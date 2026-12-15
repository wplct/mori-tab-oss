// 网页跟随同源服务，商店版首次使用纯本地桌面。测试包仅额外允许回环地址。
export const extension = import.meta.env.MODE === "extension";
export const chromeStore =
  extension && import.meta.env.MORI_CHROME_STORE === true;
const storageKey = "mori-server";
export const nasOrigin = extension
  ? localStorage.getItem(storageKey) || ""
  : "";
export const localOnly = extension && !nasOrigin;
type Permission = { origins: string[] };
declare const chrome: {
  search: {
    query: (options: {
      text: string;
      disposition: "NEW_TAB" | "CURRENT_TAB";
    }) => void;
  };
  permissions: {
    request: (p: Permission) => Promise<boolean>;
    remove: (p: Permission) => Promise<boolean>;
  };
};

// Chrome 商店版将默认网络搜索交给浏览器，保留用户原有搜索提供商。
export function searchDefault(text: string, newTab: boolean) {
  chrome.search.query({
    text,
    disposition: newTab ? "NEW_TAB" : "CURRENT_TAB",
  });
}
// 用户点击后才向浏览器申请指定源的主机权限，避免携带路径、凭据或通配符。
export async function connect(value: string) {
  if (!URL.canParse(value)) throw Error("请输入完整的 HTTPS 根地址");
  const u = new URL(value);
  const test =
    import.meta.env.MORI_TEST_LOOPBACK === "yes" &&
    u.origin === "http://127.0.0.1:19314";
  if (
    (!test && u.protocol !== "https:") ||
    u.href !== u.origin + "/" ||
    !/^[a-z0-9.-]+$/i.test(u.hostname)
  )
    throw Error("请填写 HTTPS 根地址，可带端口，不含账号、路径或参数");
  if (!(await chrome.permissions.request({ origins: [u.origin + "/*"] })))
    throw Error("未授权，仍在使用本机桌面");
  localStorage.setItem(storageKey, u.origin);
  location.reload();
}
// 切回本机不删除旧服务器的待发队列，再次连接同一地址时可继续同步。
export async function disconnect() {
  if (!nasOrigin) return;
  await chrome.permissions.remove({ origins: [nasOrigin + "/*"] });
  localStorage.removeItem(storageKey);
  location.reload();
}
// 同一扩展的其他已打开标签同步切换工作区。
if (extension)
  window.addEventListener("storage", (e) => {
    if (e.key === storageKey && e.newValue !== nasOrigin) location.reload();
  });
