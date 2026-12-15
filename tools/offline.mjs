// 仅预缓存构建产物，用户资源与 API 数据由登录态管理。
import { readdirSync, writeFileSync } from "node:fs";
const paths = [
  "/",
  "/mark.svg",
  "/forest.webp",
  ...readdirSync("dist/assets").map((f) => "/assets/" + f),
];
writeFileSync(
  "dist/sw.js",
  `
const key='mori-'+${Date.now()},shell=${JSON.stringify(paths)}
// 完成全部缓存后才启用新版本。
self.addEventListener('install',e=>e.waitUntil(caches.open(key).then(c=>c.addAll(shell)).then(()=>self.skipWaiting())))
// 移除过期静态资源。
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('mori-')&&k!==key).map(k=>caches.delete(k)))).then(()=>self.clients.claim())))
// 网络中断时仍可启动已缓存的桌面。
self.addEventListener('fetch',e=>{
 const u=new URL(e.request.url)
 if(u.origin===location.origin&&shell.includes(u.pathname))e.respondWith(caches.match(u.pathname).then(r=>r||fetch(e.request)))
})
`,
);
