import {
  localOnly,
  chromeStore,
  extension,
  nasOrigin,
  connect,
  disconnect,
} from "./connection";
import { ink } from "./iconColor";
import type { Progress, Lookup } from "../shared/progress";
import { useEffect, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ImagePlus,
  LoaderCircle,
  Sparkles,
  Trash2,
} from "lucide-react";
import {
  api,
  asData,
  backup,
  commit,
  logout,
  restore,
  stage,
  useDesk,
} from "./store";
import { Badge, Glyph, glyphs, Modal, IconImage } from "./common";
import type { Desk, Group, Link } from "../shared/desk";
type Close = { close: () => void };
type Prefs = Desk["prefs"];
export const engines: Record<string, string> = {
  Google: "https://www.google.com/search?q=%s",
  Bing: "https://www.bing.com/search?q=%s",
  百度: "https://www.baidu.com/s?wd=%s",
  自定义: "",
  本站: "",
};
// 缺少协议时补齐 HTTPS，禁止执行非网页协议。
export function address(input: string) {
  const raw = input.trim(),
    s = /^https?:\/\//i.test(raw) ? raw : "https://" + raw;
  if (!URL.canParse(s) || /\s/.test(raw) || /^[a-z]+:(?!\d|\/\/)/i.test(raw))
    return "";
  const u = new URL(s);
  if (
    u.username ||
    u.password ||
    (!/^https?:\/\//i.test(raw) &&
      !u.hostname.includes(".") &&
      !u.hostname.includes(":") &&
      u.hostname !== "localhost")
  )
    return "";
  return u.href;
}
// 根据裁剪窗口实际位置输出方形图片。
async function crop(
  data: string,
  zoom: number,
  x: number,
  y: number,
  wall = false,
) {
  const img = new Image();
  img.src = data;
  await img.decode();
  const canvas = document.createElement("canvas"),
    ctx = canvas.getContext("2d")!;
  if (wall) {
    const ratio = Math.min(1, 3840 / Math.max(img.width, img.height));
    canvas.width = img.width * ratio;
    canvas.height = img.height * ratio;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  } else {
    canvas.width = canvas.height = 320;
    const scale = (320 / Math.min(img.width, img.height)) * zoom,
      w = img.width * scale,
      h = img.height * scale;
    ctx.drawImage(img, ((320 - w) * x) / 100, ((320 - h) * y) / 100, w, h);
  }
  // 预览固定为 320px，清晰度提示必须使用裁剪前的实际像素。
  return {
    data: canvas.toDataURL("image/webp", 0.93),
    width: img.naturalWidth,
    height: img.naturalHeight,
  };
}
// 按实际完成的阶段展示进度。模型耗时未知，当前段只显示流动光带。
function LookupProgress({
  step,
  engine,
  stop,
}: {
  step: Progress;
  engine: string;
  stop: () => void;
}) {
  const pi = engine === "Pi",
    ai = engine !== "网站";
  const labels = [
    ...(ai ? ["识别"] : []),
    "读取",
    "图标",
    ...(pi ? ["整理"] : []),
  ];
  const complete = step.stage === "done";
  const stage =
    step.stage === "rank"
      ? "整理"
      : step.stage === "icons"
        ? "图标"
        : step.stage === "page" || step.stage === "manifest"
          ? "读取"
          : labels[0];
  const index = complete ? labels.length : labels.indexOf(stage);
  const message =
    step.stage === "done"
      ? `已找到 ${step.titles} 个标题 · ${step.icons} 张图片`
      : step.stage === "rank"
        ? `正在整理标题和分组 · 已找到 ${step.icons} 张图片`
        : step.stage === "icons"
          ? `检查图标 ${step.done}/${step.total} · 可用 ${step.found} 张`
          : step.stage === "manifest"
            ? "正在读取网站清单"
            : step.stage === "page"
              ? "正在读取网页标题和图标"
              : step.stage === "identify"
                ? "正在识别站名和官网"
                : pi
                  ? "正在启动会话"
                  : "正在连接 NAS";
  return (
    <section className={"lookupStatus" + (complete ? " finished" : "")}>
      <div className="row">
        {complete ? (
          <Check size={15} />
        ) : (
          <LoaderCircle className="spin" size={15} />
        )}
        <strong>{engine}</strong>
        <span className="grow" role="status">
          {message}
        </span>
        {!complete && <button onClick={stop}>停止</button>}
      </div>
      {!complete && "host" in step && <small>{step.host}</small>}
      {!complete && (
        <div
          className="steps"
          role="progressbar"
          aria-label={engine + " 执行进度"}
          aria-valuetext={message}
          aria-valuenow={index}
          aria-valuemin={0}
          aria-valuemax={labels.length}
        >
          {labels.map((label, i) => (
            <div
              key={label}
              className={i < index ? "past" : i === index ? "current" : ""}
            >
              <div className="track">
                <i
                  style={{
                    width:
                      i < index
                        ? "100%"
                        : i === index && step.stage === "icons"
                          ? (100 * step.done) / step.total + "%"
                          : "0%",
                  }}
                />
              </div>
              {label}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
// 图片可从文件、剪贴板、拖放或网站候选导入。
export function LinkEditor({
  original,
  parent,
  reveal,
  close,
}: { original?: Link; parent: string; reveal: (link: Link) => void } & Close) {
  const { desk } = useDesk(),
    [query, Q] = useState(original?.url || ""),
    [url, U] = useState(original?.url || ""),
    [name, N] = useState(original?.name || ""),
    [group, G] = useState(parent);
  const [color, C] = useState(original?.color || "#287a9c"),
    [tone, setTone] = useState(""),
    [manual, setManual] = useState(!!original?.manualColor),
    [text, T] = useState(original?.text || ""),
    [titles, setTitles] = useState<string[]>([]),
    [brand, setBrand] = useState("#287a9c"),
    [pics, P] = useState<string[]>([]),
    [pic, B] = useState(""),
    [keep, K] = useState(!!original?.image);
  const [zoom, Z] = useState(1),
    [x, X] = useState(50),
    [y, Y] = useState(50),
    [preview, V] = useState(""),
    [resolution, setResolution] = useState(""),
    [busy, W] = useState(""),
    [msg, M] = useState(""),
    [ai, A] = useState<boolean>();
  const request = useRef(0),
    pending = useRef<AbortController | null>(null);
  const [pi, setPi] = useState(false),
    [engine, setEngine] = useState("网站"),
    [progress, showProgress] = useState<Progress | null>(null);
  // 终止在途请求，并让已排队的旧响应失效。
  function cancelLookup() {
    request.current++;
    pending.current?.abort();
    pending.current = null;
    showProgress(null);
    W("");
  }
  const item: Link = {
    id: original?.id || "preview",
    name: name.trim() || "网站",
    url,
    parent: group,
    color,
    manualColor: manual,
    image: keep ? original?.image || "" : "",
    text,
  };
  // 即使站点只提供一张图片，也能独立选择两款文字图标。
  const initials = Array.from(titles[0] || "").slice(0, 2);
  const styles = [
    { label: initials[0], fill: brand },
    {
      label: initials.join(""),
      fill: brand === "#263547" ? "#287a9c" : "#263547",
    },
  ];
  // 重置上一张图的裁剪参数。
  function select(data: string) {
    if (pic !== data || keep) {
      V("");
      setTone("");
    }
    B(data);
    K(false);
    Z(1);
    X(50);
    Y(50);
  }
  // 手动上传优先于网络返回的候选图。
  async function upload(f?: File) {
    if (!f) return;
    if (!f.type.startsWith("image/") || f.size > 20 * 1024 * 1024)
      return M("请选择小于 20 MB 的图片");
    cancelLookup();
    const data = await asData(f);
    P((old) => [data, ...old]);
    select(data);
  }
  useEffect(() => {
    if (!localOnly)
      api("settings/model")
        .then((m) => {
          A(m.enabled);
          setPi(!!m.pi);
        })
        .catch(() => A(false));
    const paste = (e: ClipboardEvent) => {
      const f = e.clipboardData?.files[0];
      if (f) {
        e.preventDefault();
        void upload(f);
      }
    };
    window.addEventListener("paste", paste);
    return () => {
      window.removeEventListener("paste", paste);
      request.current++;
      pending.current?.abort();
    };
  }, []);
  useEffect(() => {
    let active = true;
    V("");
    setResolution("");
    if (pic)
      crop(pic, zoom, x, y)
        .then(({ data, width, height }) => {
          if (!active) return;
          V(data);
          // 图标按设备像素比显示，缩放后像素不足时提醒用户换图。
          if (
            Math.min(width, height) <
            desk.prefs.size * window.devicePixelRatio * zoom
          )
            setResolution(
              `${width}×${height} 像素，放大后会模糊，可换图或上传高清图`,
            );
        })
        .catch(() => M("图片无法解码，请更换"));
    return () => {
      active = false;
    };
  }, [pic, x, y, zoom, desk.prefs.size]);
  // 输入改变后丢弃旧站点的候选，防止迟到的响应覆盖当前网址。
  function changeQuery(value: string) {
    cancelLookup();
    if (titles.includes(name)) N("");
    setTitles([]);
    P([]);
    if (pic && titles.length) select("");
    Q(value);
    U(address(value));
    M("");
  }
  // 解析入口只生成建议，保存前允许逐项修改。
  async function resolve(useAI: boolean, input = query) {
    cancelLookup();
    const seq = request.current;
    const controller = new AbortController();
    pending.current = controller;
    const flow: Lookup = {
      signal: controller.signal,
      report: (step) => {
        if (seq === request.current) showProgress(step);
      },
    };
    setEngine(useAI ? (pi ? "Pi" : "AI") : "网站");
    showProgress({ stage: "start" });
    const dest = address(input);
    M("");
    W(useAI ? "AI 正在读取网站" : "正在获取标题和图标");
    try {
      if (!dest && !useAI)
        throw Error("请输入网址，或在设置中启用 AI 后输入站名");
      if (dest) {
        U(dest);
        if (!name) N(new URL(dest).hostname);
      }
      // 只把站点来源交给识别服务，用户粘贴的完整路径留在表单里。
      const origin = dest ? new URL(dest).origin + "/" : "";
      const rec = useAI
        ? await api("ai/suggest", { query: origin || input }, flow)
        : null;
      if (seq !== request.current) return;
      const target = dest || rec.url;
      U(target);
      if (rec) {
        N(rec.name);
        if (!manual) C(rec.color);
        const found = desk.groups.find((g) => g.name === rec.group);
        if (found) G(found.id);
      }
      // Pi 的工具结果已经包含图片，普通抓取和兼容接口才需要请求站点。
      const data =
        rec?.engine === "pi"
          ? rec
          : await api(
              "sites/resolve",
              { url: new URL(target).origin + "/" },
              flow,
            );
      if (seq !== request.current) return;
      const choices = [
        ...new Set<string>(
          [
            rec?.name,
            ...(data.titles || [data.title]),
            new URL(target).hostname,
          ].filter(Boolean),
        ),
      ].slice(0, 9);
      showProgress({
        stage: "done",
        host: new URL(target).hostname,
        titles: choices.length,
        icons: data.icons.length,
      });
      setTitles(choices);
      setBrand(rec?.color || color);
      N(choices[0]);
      P(data.icons);
      select(data.icons[0] || "");
      if (!data.icons.length) M("网站未提供可用图片，可选文字图标或上传图片");
    } catch (e) {
      if (seq === request.current) {
        showProgress(null);
        M(
          (e as Error).name === "TimeoutError"
            ? "识别超时，请重试"
            : (e as Error).message,
        );
      }
    } finally {
      if (seq === request.current) {
        pending.current = null;
        W("");
      }
    }
  }
  // 将用户确认的候选图写入本地队列。
  async function save() {
    const dest = address(url || query);
    if (!dest) return M("请输入完整的网站地址");
    W("保存中");
    try {
      const value = {
        ...item,
        color: !manual && (preview || item.image) && tone ? tone : color,
        name: name.trim() || new URL(dest).hostname,
        url: dest,
        id: original?.id || crypto.randomUUID(),
        image: preview ? await stage(preview) : item.image,
      };
      if (original)
        commit(
          { type: "edit", item: value },
          ...(original.parent === group
            ? []
            : [{ type: "move" as const, id: value.id, parent: group }]),
        );
      else commit({ type: "add", item: value });
      // 只在本机主动新增或改变保存位置时定位，不打断其他设备的浏览。
      if (original?.parent !== value.parent) reveal(value);
      close();
    } catch {
      M("无法保存，请检查输入内容和存储空间");
      W("");
    }
  }
  return (
    <Modal close={close} title={original ? "编辑图标" : "添加图标"}>
      <div
        className="stack"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          void upload(e.dataTransfer.files[0]);
        }}
      >
        <div className="row lookup">
          <input
            autoFocus
            onPaste={(e) => {
              const input = e.clipboardData.getData("text/plain").trim();
              if (localOnly || !address(input)) return;
              e.preventDefault();
              changeQuery(input);
              void resolve(false, input);
            }}
            placeholder={localOnly ? "输入网址" : "输入网址或网站名称"}
            value={query}
            onChange={(e) => changeQuery(e.target.value)}
            onKeyDown={(e) => {
              if (
                !localOnly &&
                !busy &&
                e.key === "Enter" &&
                !e.nativeEvent.isComposing
              )
                void resolve(!!ai);
            }}
          />
          {ai !== undefined && (
            <button
              title={ai ? "AI 识别" : "获取图标"}
              className="soft"
              disabled={!!busy || !query.trim()}
              onClick={() => resolve(ai)}
            >
              {ai ? (
                <>
                  <Sparkles size={15} /> AI
                </>
              ) : (
                "获取图标"
              )}
            </button>
          )}
        </div>
        {localOnly && <small>图片可上传或粘贴，留空时将使用文字图标。</small>}
        {progress && (
          <LookupProgress step={progress} engine={engine} stop={cancelLookup} />
        )}
        {((busy && (!progress || progress.stage === "done")) || msg) && (
          <small className="row">
            {busy && <LoaderCircle size={14} className="spin" />}
            {busy || msg}
          </small>
        )}
        <div className="row">
          <label>
            名称
            <input
              maxLength={100}
              value={name}
              placeholder="默认使用域名"
              onChange={(e) => N(e.target.value)}
            />
          </label>
          <label>
            保存位置
            <select value={group} onChange={(e) => G(e.target.value)}>
              {[...desk.groups, ...desk.items.filter((i) => "folder" in i)].map(
                (g) => (
                  <option key={g.id} value={g.id}>
                    {"folder" in g ? "文件夹 · " : ""}
                    {g.name}
                  </option>
                ),
              )}
            </select>
          </label>
        </div>
        {titles.length > 0 && (
          <div className="row wrap names" role="group" aria-label="候选标题">
            {titles.map((title) => (
              <button
                key={title}
                title={title}
                aria-pressed={name === title}
                className={"soft " + (name === title ? "selected" : "")}
                onClick={() => N(title)}
              >
                {name === title && <Check size={13} />}
                <span>{title}</span>
              </button>
            ))}
          </div>
        )}
        <label>
          目标网址
          <input
            placeholder="https://"
            value={url}
            onChange={(e) => U(e.target.value)}
          />
        </label>
        <div className="row">
          <div className="sample">
            <Badge item={item} preview={preview} onTone={setTone} />
          </div>
          <div className="stack grow">
            <div className="row wrap" role="group" aria-label="候选图标">
              {pics.map((p, i) => (
                <button
                  key={i}
                  aria-label={"图片图标 " + (i + 1)}
                  aria-pressed={pic === p}
                  className={"choice " + (p === pic ? "selected" : "")}
                  onClick={() => select(p)}
                >
                  <IconImage src={p} color={color} manual={manual} />
                </button>
              ))}
              {titles.length > 0 &&
                styles.map(({ label, fill }, i) => {
                  const active =
                    !pic && !keep && color === fill && text === label;
                  return (
                    <button
                      key={i + "-text"}
                      aria-label={"文字图标 " + (i + 1)}
                      aria-pressed={active}
                      className={"choice " + (active ? "selected" : "")}
                      onClick={() => {
                        select("");
                        T(label);
                        setManual(false);
                        C(fill);
                      }}
                    >
                      <span
                        className="monogram"
                        style={{ backgroundColor: fill, color: ink(fill) }}
                      >
                        {label}
                      </span>
                    </button>
                  );
                })}
              <button className="soft" onClick={() => select("")}>
                文字
              </button>
              <label className="soft">
                <ImagePlus size={16} /> 上传
                <input
                  hidden
                  type="file"
                  accept="image/*"
                  onChange={(e) => upload(e.target.files?.[0])}
                />
              </label>
              <input
                aria-label="背景色"
                type="color"
                value={(!manual && (pic || keep) && tone) || color}
                onChange={(e) => {
                  setManual(true);
                  C(e.target.value);
                }}
              />
              {manual && (pic || keep) && tone && (
                <button className="soft" onClick={() => setManual(false)}>
                  自动配色
                </button>
              )}
            </div>
            {!pic && !keep && (
              <input
                placeholder="图标文字，默认首字"
                value={text}
                maxLength={5}
                onChange={(e) => T(e.target.value)}
              />
            )}
            <small>{resolution || "可直接粘贴图片，或拖放到窗口内"}</small>
          </div>
        </div>
        {pic && (
          <>
            <Range
              label="缩放"
              value={zoom}
              min={0.5}
              max={3}
              step={0.05}
              set={Z}
            />
            <Range label="水平" value={x} set={X} />
            <Range label="垂直" value={y} set={Y} />
          </>
        )}
        <button
          className="primary"
          disabled={!!busy || (!!pic && !preview)}
          onClick={save}
        >
          {original ? "保存修改" : "添加到桌面"}
        </button>
      </div>
    </Modal>
  );
}
// 编辑分组名称、图形和在侧栏中的顺序。
export function GroupEditor({
  group,
  close,
  remove,
}: { group?: Group; remove: (id: string) => void } & Close) {
  const {
      desk: { groups },
    } = useDesk(),
    [name, N] = useState(group?.name || ""),
    [icon, I] = useState(group?.icon || "Star");
  const i = groups.findIndex((g) => g.id === group?.id);
  return (
    <Modal title={group ? "编辑分组" : "添加分组"} close={close}>
      <div className="stack">
        <input
          autoFocus
          placeholder="分组名称"
          maxLength={12}
          value={name}
          onChange={(e) => N(e.target.value)}
        />
        <div className="row wrap">
          {Object.keys(glyphs).map((k) => (
            <button
              className={"choice " + (icon === k ? "selected" : "")}
              key={k}
              onClick={() => I(k)}
            >
              <Glyph icon={k} />
            </button>
          ))}
        </div>
        <input
          placeholder="也可输入自定义表情或单字"
          maxLength={6}
          value={Object.hasOwn(glyphs, icon) ? "" : icon}
          onChange={(e) => I(e.target.value)}
        />
        <div className="row">
          {group && (
            <>
              <button
                className="soft"
                disabled={i === 0}
                onClick={() =>
                  commit({
                    type: "sort",
                    id: group.id,
                    before: groups[i - 1].id,
                  })
                }
              >
                <ArrowUp size={16} />
              </button>
              <button
                className="soft"
                disabled={i === groups.length - 1}
                onClick={() =>
                  commit({
                    type: "sort",
                    id: group.id,
                    before: groups[i + 2]?.id,
                  })
                }
              >
                <ArrowDown size={16} />
              </button>
              <button
                className="soft danger"
                disabled={groups.length === 1}
                onClick={() => {
                  remove(group.id);
                  close();
                }}
              >
                <Trash2 size={16} />
                删除分组
              </button>
            </>
          )}
          <button
            className="primary grow"
            disabled={!name.trim() || !icon.trim()}
            onClick={() => {
              commit({
                type: "group",
                group: {
                  id: group?.id || crypto.randomUUID(),
                  name: name.trim(),
                  icon,
                },
              });
              close();
            }}
          >
            保存
          </button>
        </div>
        {group && <small>删除分组后，原有图标将移至首个分组。</small>}
      </div>
    </Modal>
  );
}
// 共用带数值展示的滑动条。
function Range({
  label,
  value,
  set,
  min = 0,
  max = 100,
  step = 1,
}: {
  label: string;
  value: number;
  set: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
}) {
  return (
    <label className="row range">
      {label}
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => set(+e.target.value)}
      />
      <small>{value}</small>
    </label>
  );
}
// 模型凭据只在用户编辑时短暂保留于当前表单。
function ModelSettings() {
  const [m, S] = useState({
      base: "",
      name: "",
      key: "",
      enabled: false,
      hasKey: false,
    }),
    [msg, M] = useState("");
  useEffect(() => {
    if (!localOnly)
      api("settings/model")
        .then((v) => S({ ...v, key: "" }))
        .catch(() => M("无法连接 NAS"));
  }, []);
  // 测试不更改已保存的配置。
  async function submit(test: boolean) {
    M(test ? "正在连接…" : "保存中…");
    try {
      await api("settings/model", { ...m, test });
      if (!test) S({ ...(await api<typeof m>("settings/model")), key: "" });
      M(test ? "连接成功" : "已保存到 NAS");
    } catch (e) {
      M((e as Error).message);
    }
  }
  return (
    <div className="stack">
      <label className="row">
        启用 AI 辅助
        <input
          type="checkbox"
          checked={m.enabled}
          onChange={(e) => S({ ...m, enabled: e.target.checked })}
        />
      </label>
      <label>
        API Base URL
        <input
          value={m.base}
          placeholder="https://api.example.com/v1"
          onChange={(e) => S({ ...m, base: e.target.value })}
        />
      </label>
      <label>
        API Key
        <input
          type="password"
          value={m.key}
          autoComplete="new-password"
          placeholder={m.hasKey ? "已加密保存，留空沿用原密钥" : "可选"}
          onChange={(e) => S({ ...m, key: e.target.value })}
        />
      </label>
      <label>
        模型名称
        <input
          value={m.name}
          onChange={(e) => S({ ...m, name: e.target.value })}
        />
      </label>
      <small>
        官方 DeepSeek 的 deepseek-flash 和 deepseek-v4-pro 由 NAS 上的 Pi
        运行。主动识别时会发送站名、公开域名或指令，以及网页候选标题和图标数量。更换接口地址需重新填写密钥。
      </small>
      <div className="row">
        <button className="soft" onClick={() => submit(true)}>
          测试连接
        </button>
        <button className="primary grow" onClick={() => submit(false)}>
          保存配置
        </button>
      </div>
      <small>{msg}</small>
    </div>
  );
}
// 只在用户主动连接时申请权限，并明确区分两个桌面。
function ServerSettings() {
  const [url, setUrl] = useState(""),
    [msg, setMsg] = useState("");
  return (
    <div className="stack">
      <b>本机桌面</b>
      <small>图标、文件夹和图片都保存在此浏览器中。卸载前请导出备份。</small>
      <label>
        自托管服务地址
        <input
          type="url"
          value={url}
          placeholder="https://nas.example.org"
          onChange={(e) => setUrl(e.target.value)}
        />
      </label>
      <small>
        仅连接你信任的 Mori Tab
        服务。授权后将切换到独立的同步桌面，登录信息和该桌面的更改会发送至指定服务器。本机桌面不会自动上传。同步模式下，粘贴网址会将站点域名交给服务查找图标。
      </small>
      <button
        className="primary"
        disabled={!url.trim()}
        onClick={() => connect(url.trim()).catch((e) => setMsg(e.message))}
      >
        授权并连接
      </button>
      {msg && <small role="alert">{msg}</small>}
    </div>
  );
}
// 管理登录设备、备份和恢复。
function Account() {
  const [sessions, S] = useState<{
      current: string;
      devices: { id: string; device: string; expires: number }[];
    }>({ current: "", devices: [] }),
    [msg, M] = useState("");
  const load = () => api("auth/devices").then(S);
  useEffect(() => {
    if (!localOnly) load().catch(() => M("无法连接 NAS"));
  }, []);
  // 把异步操作的错误显示在设置面板中。
  async function run(fn: () => Promise<unknown>) {
    try {
      M("处理中…");
      await fn();
      M("");
    } catch (e) {
      M((e as Error).message);
    }
  }
  return (
    <div className="stack">
      {localOnly ? (
        <ServerSettings />
      ) : (
        <>
          {extension && (
            <>
              <small>{nasOrigin}</small>
              <button className="soft" onClick={() => run(disconnect)}>
                返回本机桌面并撤销主机权限
              </button>
              <small>
                保留离线缓存和待同步内容。如需清除本机的服务缓存，请先退出当前设备。
              </small>
            </>
          )}
          <b>受信任的设备</b>
          {sessions.devices.map((d) => (
            <div key={d.id} className="row">
              <div className="grow">
                {d.device} {d.id === sessions.current ? "· 本机" : ""}
                <br />
                <small>有效至 {new Date(d.expires).toLocaleDateString()}</small>
              </div>
              {d.id !== sessions.current && (
                <button
                  className="soft"
                  onClick={() =>
                    run(async () => {
                      await api("auth/revoke", { id: d.id });
                      await load();
                    })
                  }
                >
                  撤销
                </button>
              )}
            </div>
          ))}
        </>
      )}
      <hr />
      <b>桌面备份</b>
      {!localOnly && (
        <small>
          NAS 自动保存桌面和历史版本至 data/sync/。一次性恢复码保存在
          data/recovery-codes.txt。导出的桌面备份不含恢复码。
        </small>
      )}
      <div className="row">
        <button className="soft" onClick={() => run(backup)}>
          导出备份
        </button>
        <label className="soft">
          恢复备份
          <input
            hidden
            type="file"
            accept=".json"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void run(() => restore(file));
            }}
          />
        </label>
      </div>
      {!localOnly && (
        <button className="soft danger" onClick={() => run(logout)}>
          退出当前设备
        </button>
      )}
      <a
        href="https://github.com/wplct/mori-tab-oss/blob/main/PRIVACY.md"
        target="_blank"
        rel="noreferrer"
        style={{ color: "var(--accent)" }}
      >
        隐私政策
      </a>
      <small>{msg}</small>
    </div>
  );
}
// 外观调整实时预览，滑动结束后合并同步。
export function Settings({ close, page = 0 }: Close & { page?: number }) {
  const [tab, T] = useState(page),
    {
      desk: { prefs: p },
    } = useDesk(),
    [msg, M] = useState(""),
    [custom, C] = useState(p.custom);
  const change = (values: Partial<Prefs>) => commit({ type: "prefs", values });
  // 壁纸保留长宽比，头像居中裁剪。
  async function upload(file?: File) {
    if (!file) return;
    try {
      const { data } = await crop(await asData(file), 1, 50, 50, tab === 1);
      const id = await stage(data, tab === 1);
      change(tab === 1 ? { wall: id } : { avatar: id });
      M("");
    } catch {
      M("请选择可读取的图片");
    }
  }
  const ranges =
    tab === 0
      ? ([
          ["size", "图标大小", 40, 104],
          ["gap", "图标间距", 12, 54],
          ["radius", "图标圆角", 0, 56],
        ] as const)
      : ([
          ["blur", "模糊", 0, 30],
          ["brightness", "亮度", 20, 150],
          ["shade", "遮罩", 0, 90],
        ] as const);
  return (
    <Modal title="设置" close={close} wide>
      <div className="tabs">
        {["桌面", "壁纸", "搜索", "AI 模型", "设备与备份"].map((n, i) => (
          <button
            className={i === tab ? "selected" : ""}
            key={n}
            onClick={() => {
              T(i);
              M("");
            }}
          >
            {n}
          </button>
        ))}
      </div>
      <div className="stack">
        {tab === 0 && (
          <>
            <div className="checks">
              {(
                [
                  ["time", "时钟"],
                  ["date", "日期"],
                  ["lunar", "农历"],
                  ["labels", "图标名称"],
                  ["autoHide", "隐藏侧栏"],
                  ["newTab", "新标签打开"],
                ] as const
              ).map(([k, l]) => (
                <label className="row" key={k}>
                  <input
                    type="checkbox"
                    checked={p[k]}
                    onChange={(e) => change({ [k]: e.target.checked })}
                  />
                  {l}
                </label>
              ))}
            </div>
            <div className="row">
              <label className="soft">
                上传头像
                <input
                  hidden
                  type="file"
                  accept="image/*"
                  onChange={(e) => upload(e.target.files?.[0])}
                />
              </label>
              <button onClick={() => change({ avatar: "" })}>恢复头像</button>
            </div>
          </>
        )}
        {tab === 1 && (
          <div className="row">
            {[""].map((id) => (
              <button
                key={id}
                className="wallopt"
                onClick={() => change({ wall: id })}
                style={{
                  backgroundImage: "url(/forest.webp)",
                }}
              >
                {p.wall === id && <Check size={16} />}
                松林木屋
              </button>
            ))}
            <label className="soft">
              上传壁纸
              <input
                hidden
                type="file"
                accept="image/*"
                onChange={(e) => upload(e.target.files?.[0])}
              />
            </label>
          </div>
        )}
        {tab < 2 &&
          ranges.map(([k, l, min, max]) => (
            <Range
              key={k}
              label={l}
              min={min}
              max={max}
              value={p[k]}
              set={(v) => change({ [k]: v })}
            />
          ))}
        {tab === 2 && (
          <>
            {chromeStore ? (
              <small>
                新标签页跟随 Chrome
                默认搜索引擎。点击搜索框左侧可仅为当前页选择其他引擎或本站搜索。
              </small>
            ) : (
              <label>
                默认搜索引擎
                <select
                  value={p.engine}
                  onChange={(e) =>
                    change({ engine: e.target.value as Prefs["engine"] })
                  }
                >
                  {Object.keys(engines).map((n) => (
                    <option key={n}>{n}</option>
                  ))}
                </select>
              </label>
            )}
            <label>
              自定义搜索网址，用 %s 表示关键词
              <input
                placeholder="https://example.com/search?q=%s"
                value={custom}
                onChange={(e) => C(e.target.value)}
              />
            </label>
            <button
              className="primary"
              disabled={
                !custom.includes("%s") ||
                !address(custom) ||
                !/^https?:\/\//i.test(custom)
              }
              onClick={() => {
                change(chromeStore ? { custom } : { custom, engine: "自定义" });
                M("已保存");
              }}
            >
              {chromeStore ? "保存自定义搜索" : "使用自定义搜索"}
            </button>
          </>
        )}
        {tab === 3 &&
          (localOnly ? (
            <>
              <small>
                AI 识别需要先连接自托管服务，模型密钥由你的服务保管。
              </small>
              <ServerSettings />
            </>
          ) : (
            <ModelSettings />
          ))}
        {tab === 4 && <Account />}
        {msg && <small>{msg}</small>}
      </div>
    </Modal>
  );
}
