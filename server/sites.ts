import type { Lookup } from "../shared/progress.ts";
import { lookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { HttpsProxyAgent } from "https-proxy-agent";
import { createGunzip } from "node:zlib";
import ipaddr from "ipaddr.js";
import { load } from "cheerio";
import sharp from "sharp";
import { decodeIco, isIco } from "icojs";
import { z } from "zod";

export const modelSchema = z.object({
  base: z.url({ protocol: /^https?$/ }).max(1000),
  key: z.string().max(4096).default(""),
  name: z.string().trim().min(1).max(128),
  enabled: z.boolean(),
});
export type Model = z.infer<typeof modelSchema>;
// 通过 Unix 套接字接入 NAS 的回环代理，不改动 Pi 模型、登录及同步请求。
function siteProxy(path?: string) {
  if (!path) return;
  const agent = new HttpsProxyAgent("http://127.0.0.1:17890", {
    keepAlive: true,
    maxSockets: 8,
    timeout: 10000,
  });
  Object.assign(agent.connectOpts, { path });
  return agent;
}
const proxy = siteProxy(process.env.MORI_PROXY_SOCKET);
const domains =
  process.env.MORI_PROXY_DOMAINS?.split(",")
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean) || [];
// 只有指定站点及其子域允许由代理解析域名，其他站点始终固定到已校验的公网地址。
export function proxyDomain(host: string, list: string[]) {
  return list.some((domain) => host === domain || host.endsWith("." + domain));
}
// 只允许普通公网地址，每次请求及重定向均先校验。
export async function publicAddress(u: URL) {
  const host = u.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (
    !/^https?:$/.test(u.protocol) ||
    u.username ||
    u.password ||
    u.port ||
    (!host.includes(".") && !host.includes(":")) ||
    /\.(local|lan|home|internal|localhost)$/i.test(host)
  )
    throw Error("非公开站点");
  // 已配置的 HTTPS 公网站点由本机代理解析。NAS 的 DNS 会为 Gemini 混入保留地址。
  if (proxy && u.protocol === "https:" && proxyDomain(host, domains))
    return { proxied: true as const };
  const answers = await lookup(host, { all: true, verbatim: false });
  if (
    !answers.length ||
    answers.some((a) => ipaddr.process(a.address).range() !== "unicast")
  )
    throw Error("非公开站点");
  return { proxied: false as const, ...answers[0] };
}
// 每次跳转重新检查目的地，避免把 NAS 变成任意请求代理。
async function download(
  u: URL,
  limit: number,
  signal?: AbortSignal,
  hops = 0,
): Promise<{ data: Buffer; url: URL }> {
  signal?.throwIfAborted();
  const addr = await publicAddress(u);
  const trusted = addr.proxied;
  // 其他 HTTPS 站点优先直连，网络失败才经代理连接同一已验证 IP，保留 TLS 主机名。
  function request(viaProxy: boolean) {
    const timeout = AbortSignal.timeout(viaProxy ? 9000 : 4200);
    return new Promise<Buffer | URL>((resolve, reject) => {
      const req = (u.protocol === "https:" ? https : http).get(
        u,
        {
          agent: viaProxy ? proxy : false,
          ...(viaProxy && !trusted
            ? { hostname: addr.address, servername: u.hostname }
            : {}),
          maxHeaderSize: 65536,
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
          ...(!trusted && {
            family: addr.family,
            lookup: (_h, _o, cb) => cb(null, addr.address, addr.family),
          }),
          headers: {
            Host: u.host,
            "Accept-Encoding": "gzip",
            "User-Agent": "Mozilla/5.0 MoriTab/1.0",
          },
        },
        (res) => {
          const status = res.statusCode || 0;
          if (
            status >= 300 &&
            status < 400 &&
            res.headers.location &&
            hops < 3
          ) {
            res.destroy();
            try {
              resolve(new URL(res.headers.location, u));
            } catch {
              reject(Error("无效跳转"));
            }
            return;
          }
          if (status !== 200) {
            res.destroy();
            reject(Error("网站不可用"));
            return;
          }
          let total = 0;
          const chunks: Buffer[] = [];
          // Gemini 首页体积较大，按解压后的体积做限制，超限同步停止传输。
          const input =
            res.headers["content-encoding"] === "gzip"
              ? res.pipe(createGunzip())
              : res;
          res.on("error", reject);
          input.on("data", (chunk) => {
            total += chunk.length;
            if (total > limit) {
              input.destroy();
              res.destroy();
              reject(Error("文件过大"));
            } else chunks.push(chunk);
          });
          input
            .on("end", () => resolve(Buffer.concat(chunks)))
            .on("error", reject);
        },
      );
      req.on("error", reject);
    });
  }
  let result: Buffer | URL;
  try {
    result = await request(!!trusted);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (
      !proxy ||
      trusted ||
      u.protocol !== "https:" ||
      signal?.aborted ||
      ![
        "ECONNRESET",
        "ETIMEDOUT",
        "ENETUNREACH",
        "EHOSTUNREACH",
        "ABORT_ERR",
      ].includes(code || "")
    )
      throw error;
    result = await request(true);
  }
  return result instanceof URL
    ? download(result, limit, signal, hops + 1)
    : { data: result, url: u };
}
// 上传和抓取共用同一套转换，保留输出尺寸以便比较候选图标。
async function normalizeImage(data: Buffer, wall = false) {
  if (isIco(data)) {
    const variants = await decodeIco(data);
    const best = variants
      .filter((v) => v.width <= 512)
      .sort((a, b) => b.width - a.width)[0];
    if (!best) throw Error("不支持的 ICO");
    data = Buffer.from(best.buffer);
  }
  const options = { limitInputPixels: 42000000 };
  let input = sharp(data, options).rotate();
  const info = await input.metadata();
  if (
    !["webp", "png", "jpeg", "gif", "avif", "heif", "svg"].includes(
      info.format || "",
    )
  )
    throw Error("不支持的图片");
  // 小尺寸 SVG 直接按目标密度栅格化，位图不插值放大。
  if (!wall && info.format === "svg") {
    const side = Math.max(info.width, info.height);
    if (side < 320)
      input = sharp(data, {
        ...options,
        density: Math.min(100000, Math.ceil((72 * 320) / side)),
      });
  }
  return input
    .resize(wall ? 3840 : 320, wall ? 3840 : 320, {
      fit: "inside",
      withoutEnlargement: true,
    })
    .webp({ quality: 92 })
    .toBuffer({ resolveWithObject: true });
}
// 落库时只保存图片内容。
export async function image(data: Buffer, wall = false) {
  return (await normalizeImage(data, wall)).data;
}
// 桌面按正方形裁剪，横幅即使很宽也只有短边可用，优先选完整的方形标志。
export async function iconCandidate(data: Buffer) {
  const { data: bytes, info } = await normalizeImage(data);
  const short = Math.min(info.width, info.height);
  return {
    icon: "data:image/webp;base64," + bytes.toString("base64"),
    score: short * (short / Math.max(info.width, info.height)),
  };
}
// 按清晰度稳定排序，同分时沿用网站声明顺序，保留低分图供手选。
export function rankedIcons(
  candidates: Awaited<ReturnType<typeof iconCandidate>>[],
) {
  return [
    ...new Set(candidates.sort((a, b) => b.score - a.score).map((c) => c.icon)),
  ];
}
export type Site = { title: string; titles: string[]; icons: string[] };
// 从网站声明和实际页面抽取可独立选择的标题，保留官网全称。
export function pageNames(html: string) {
  const $ = load(html);
  const tags = [
    'meta[property="og:site_name"]',
    'meta[name="application-name"]',
    'meta[name="apple-mobile-web-app-title"]',
    'meta[property="og:title"]',
    'meta[name="twitter:title"]',
  ];
  const full = $("title").first().text();
  return {
    $,
    names: [
      ...tags.map((t) => $(t).first().attr("content")),
      full.split(/\s+[|–—-]\s+|[|｜_]/)[0],
      full,
      $("h1").first().text(),
    ],
  };
}
// Gemini 首页在部分出口无法连接。并行读取官网声明的 512px 图标，保留新声明优先级。
const geminiAsset =
  "https://www.gstatic.com/lamda/images/gemini_sparkle_4g_512_lt_f94943af3be039176192d.png";
// 微博首页会跳转到访客验证页。补充新浪在 App Store 发布的 512px 应用图标（350962117）。
const weiboAsset =
  "https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/b1/cc/87/b1cc8729-e21e-773f-f3b1-18697972c3b0/WeiboAppIcon-0-0-1x_U007epad-0-1-0-85-220.png/512x512bb.jpg";
const weiboHosts = new Set([
  "weibo.com",
  "www.weibo.com",
  "weibo.cn",
  "m.weibo.cn",
]);
let geminiCache: { site: Site; until: number } | undefined;
// 只访问站点首页，丢弃原网址的查询参数、路径与锚点。
export async function resolveSite(raw: string, flow?: Lookup) {
  let root = new URL("/", raw);
  const names: (string | undefined)[] = [];
  await publicAddress(root);
  flow?.signal.throwIfAborted();
  flow?.report({ stage: "page", host: root.hostname });
  const icons = new Set<string>();
  // 略过页面中格式错误的候选链接，仍保留其余来源。
  function add(path: string | undefined, base = root) {
    if (path && URL.canParse(path, base)) icons.add(new URL(path, base).href);
  }
  const gemini = root.origin === "https://gemini.google.com";
  const weibo = weiboHosts.has(root.hostname);
  if (weibo) {
    names.push("微博", "新浪微博");
    icons.add(weiboAsset);
  }
  if (gemini && geminiCache && geminiCache.until > Date.now()) {
    const site = geminiCache.site;
    flow?.report({
      stage: "icons",
      host: root.hostname,
      done: site.icons.length,
      total: site.icons.length,
      found: site.icons.length,
    });
    return site;
  }
  const asset = gemini
    ? download(new URL(geminiAsset), 1500000, flow?.signal).catch(() => null)
    : null;
  // 图标已返回时不再长时间等待首页，若图片下载失败仍允许正常抓取。
  const pageStop = new AbortController();
  const pageSignal = flow
    ? AbortSignal.any([flow.signal, pageStop.signal])
    : pageStop.signal;
  const pageTimeout = AbortSignal.timeout(2000);
  if (asset)
    void asset.then((file) => {
      if (!file) return;
      if (pageTimeout.aborted) pageStop.abort();
      else
        pageTimeout.addEventListener("abort", () => pageStop.abort(), {
          once: true,
        });
    });
  const page = await download(root, 2_000_000, pageSignal).catch(() => null);
  flow?.signal.throwIfAborted();
  // 验证页的标题、域名和图标都不代表目标网站，保留原域名查找备用图标。
  const visitor =
    weibo &&
    ["passport.weibo.com", "visitor.passport.weibo.cn"].includes(
      page?.url.hostname || "",
    );
  if (page && !visitor) {
    root = page.url;
    const { $, names: pageTitles } = pageNames(page.data.toString());
    names.push(...pageTitles);
    $('link[rel*="icon" i]')
      .toArray()
      .sort(
        (a, b) =>
          Number(!!b.attribs.rel.includes("apple")) -
          Number(!!a.attribs.rel.includes("apple")),
      )
      .forEach((i) => add(i.attribs.href));
    $('img[alt*="logo" i],img[class*="logo" i],img[id*="logo" i]')
      .slice(0, 2)
      .each((_, i) => {
        add(i.attribs.src);
      });
    const manifest = $('link[rel="manifest"]').attr("href");
    if (manifest && URL.canParse(manifest, root) && !(gemini && icons.size)) {
      flow?.report({ stage: "manifest", host: root.hostname });
      const file = await download(
        new URL(manifest, root),
        200000,
        flow?.signal,
      ).catch(() => null);
      if (file) {
        try {
          const manifestData = JSON.parse(file.data.toString());
          names.push(manifestData.short_name, manifestData.name);
          const list = manifestData.icons;
          if (Array.isArray(list))
            for (const icon of list.slice(0, 4))
              if (typeof icon?.src === "string") add(icon.src, file.url);
        } catch {
          /* 个别网站把 manifest 重定向到 HTML，继续使用页面图标。 */
        }
      }
    }
  }
  const official = await asset;
  if (official) {
    names.push("Gemini", "Google Gemini");
    icons.add(geminiAsset);
  } else {
    add("/apple-touch-icon.png");
    add("/favicon.ico");
  }
  const candidates = Array.from(icons).slice(0, 9);
  const fallback = official ? geminiAsset : new URL("/favicon.ico", root).href;
  if (!candidates.includes(fallback)) candidates[8] = fallback;
  names.push(root.hostname.replace(/^www\./i, ""), root.hostname);
  const titles = [
    ...new Set(
      names
        .filter((s): s is string => typeof s === "string")
        .map((s) => s.replace(/\s+/g, " ").trim().slice(0, 96))
        .filter(Boolean),
    ),
  ].slice(0, 9);

  flow?.signal.throwIfAborted();
  let done = 0;
  const unique = new Set<string>();
  // 单张图片失败也计入已检查数量，成功数量只算去重后的可用图标。
  function reportIcons() {
    flow?.report({
      stage: "icons",
      host: root.hostname,
      done,
      total: candidates.length,
      found: unique.size,
    });
  }
  reportIcons();
  const found = await Promise.allSettled(
    candidates.map(async (path) => {
      try {
        const file =
          official && path === geminiAsset
            ? official
            : await download(new URL(path), 1500000, flow?.signal);
        flow?.signal.throwIfAborted();
        const candidate = await iconCandidate(file.data);
        unique.add(candidate.icon);
        return candidate;
      } finally {
        done++;
        reportIcons();
      }
    }),
  );
  flow?.signal.throwIfAborted();
  const site = {
    title: titles[0],
    titles,
    icons: rankedIcons(
      found.flatMap((i) => (i.status === "fulfilled" ? [i.value] : [])),
    ),
  };
  // 只缓存成功的公开站点结果，不缓存模型输入或链接参数。
  if (gemini && site.icons.length)
    geminiCache = { site, until: Date.now() + 600000 };
  return site;
}
// 使用同一个判断向界面报告实际运行引擎。
export function usesPi(model: Model) {
  if (!model.base) return false;
  const base = new URL(model.base);
  return (
    base.origin === "https://api.deepseek.com" &&
    ["/", "/v1", "/v1/"].includes(base.pathname) &&
    ["deepseek-flash", "deepseek-v4-pro"].includes(model.name)
  );
}
// 用户明确触发 AI 时只传站名、公开域名或简短指令。
export async function suggest(
  model: Model,
  query: string,
  test = false,
  flow?: Lookup,
) {
  if (!test && !model.enabled) throw Error("请先启用 AI");
  const base = new URL(model.base);
  if (base.username || base.password || base.search || base.hash)
    throw Error("请使用不含凭据和参数的接口地址");
  let input = query.trim();
  if (!test) {
    if (URL.canParse(input) && /^https?:/i.test(input)) {
      const url = new URL(input);
      await publicAddress(url);
      input = url.hostname;
    } else {
      if (
        /[:/?#@=\\]|\b\d{1,3}(?:\.\d{1,3}){3}\b|localhost|\.(lan|local|home|internal)\b/i.test(
          input,
        )
      )
        throw Error("含网址或私密参数，请单独填写公开站名");
      for (const [domain] of input.matchAll(/[\w-]+(?:\.[\w-]+)+/g))
        await publicAddress(new URL("https://" + domain));
    }
  }
  // 官方 DeepSeek 使用 Pi 的受限网页读取工具，保留现有兼容接口的调用方式。
  if (usesPi(model)) {
    const { piSuggest } = await import("./pi.ts");
    const fixed = /^https?:\/\//i.test(query.trim())
      ? new URL("/", query.trim())
      : undefined;
    return piSuggest(model, input, fixed, resolveSite, test, flow);
  }
  flow?.report({ stage: "identify" });
  const result = await fetch(
    model.base.replace(/\/+$/, "") + "/chat/completions",
    {
      method: "POST",
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        ...(model.key ? { Authorization: "Bearer " + model.key } : {}),
      },
      signal: flow
        ? AbortSignal.any([flow.signal, AbortSignal.timeout(25000)])
        : AbortSignal.timeout(25000),
      body: JSON.stringify({
        model: model.name,
        messages: [
          {
            role: "system",
            content: test
              ? "Reply OK"
              : '根据站名或指令给出网站官方公网主页，简短中文名，分组名和品牌颜色。只输出 JSON，格式 {"url":"https://...","name":"名称","group":"编程","color":"#123456"}。不得输出私有地址。',
          },
          { role: "user", content: test ? "test" : input },
        ],
        max_tokens: test ? 32 : 600,
      }),
    },
  );
  if (!result.ok) throw Error("模型请求失败 HTTP " + result.status);
  const body = (await result.json()) as {
    choices?: { message: { content: string } }[];
  };
  if (!body.choices?.length) throw Error("接口响应格式不兼容");
  if (test) return { ok: true };
  const json = body.choices[0].message.content.match(/\{[^{}]+\}/)?.[0];
  if (!json) throw Error("未获得有效网站建议");
  const rec = z
    .object({
      url: z.url({ protocol: /^https?$/ }),
      name: z.string().min(1).max(100),
      group: z.string().max(100),
      color: z.string().regex(/^#[\da-f]{6}$/i),
    })
    .parse(JSON.parse(json));
  await publicAddress(new URL(rec.url));
  return { ...rec, url: new URL(rec.url).origin + "/" };
}
