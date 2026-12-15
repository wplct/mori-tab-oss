import { createRoot } from "react-dom/client";
import { useEffect, useState, useRef, type CSSProperties } from "react";
import {
  Plus,
  Settings2,
  Search,
  ChevronDown,
  CloudOff,
  Leaf,
  ArrowUpRight,
  Check,
  Pencil,
  Trash2,
  Copy,
  FolderOpen,
  LockKeyhole,
} from "lucide-react";
import {
  DndContext,
  MouseSensor,
  TouchSensor,
  useDraggable,
  useSensors,
  useSensor,
  DragOverlay,
  type DragMoveEvent,
} from "@dnd-kit/core";
import { motion, MotionConfig } from "motion/react";
import { api, boot, commit, enter, sync, useDesk, usePicture } from "./store";
import { Clock, Face, Glyph, Modal } from "./common";
import { Settings, GroupEditor, LinkEditor, engines, address } from "./dialogs";
import {
  apply,
  type Action,
  type Item,
  type Group,
  type Link,
} from "../shared/desk";
import {
  chromeStore,
  searchDefault,
  extension,
  nasOrigin,
  disconnect,
} from "./connection";
import "./style.css";

// 初次绑定仅在一次性凭证通过后显示二维码。
function Login() {
  const { status } = useDesk(),
    [token, T] = useState(""),
    [code, C] = useState(""),
    [qr, Q] = useState(""),
    [msg, M] = useState(""),
    [loading, L] = useState(false),
    [recovery, R] = useState(false);
  const setup = status === "setup",
    first = setup && !qr;
  // 绑定成功后直接进入桌面，恢复码由 NAS 保存。
  async function submit() {
    L(true);
    M("");
    try {
      if (first) Q((await api("auth/setup", { token: token.trim() })).qr);
      else {
        const device =
          (/Edg/.test(navigator.userAgent)
            ? "Edge"
            : /Chrome/.test(navigator.userAgent)
              ? "Chrome"
              : "浏览器") +
          (nasOrigin ? " 插件 · " : " · ") +
          navigator.platform;
        const data = await api("auth/login", {
          code: code.trim(),
          token: token.trim(),
          device,
        });
        await enter(data.expires, data.session);
      }
    } catch (e) {
      M((e as Error).message);
    } finally {
      L(false);
    }
  }
  if (status === "loading") return null;
  if (status === "down")
    return (
      <div className="panel stack">
        <button className="retry" onClick={() => boot()}>
          无法连接 NAS，点击重试
        </button>
        {extension && (
          <button onClick={() => void disconnect()}>返回本机桌面</button>
        )}
      </div>
    );
  return (
    <form
      className="panel login stack"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="brand">
        <img src="/mark.svg" />
        Mori Tab
      </div>
      <h2>
        {first
          ? "绑定你的桌面"
          : qr
            ? "扫码绑定验证器"
            : recovery
              ? "使用恢复码"
              : "欢迎回来"}
      </h2>
      <small>
        {first
          ? "输入 NAS 首次启动时生成的一次性凭证"
          : qr
            ? "使用 Google Authenticator 扫码后输入动态码"
            : recovery
              ? "输入 NAS 的 data/recovery-codes.txt 中任意一行"
              : "输入 Google Authenticator 的 6 位动态码"}
      </small>
      {qr && <img className="qr" src={qr} alt="验证器绑定二维码" />}
      {first ? (
        <input
          autoFocus
          type="password"
          autoComplete="off"
          placeholder="首次绑定凭证"
          value={token}
          onChange={(e) => T(e.target.value)}
        />
      ) : (
        <input
          key="code"
          className={recovery ? "" : "digits"}
          autoFocus
          autoComplete="one-time-code"
          inputMode={recovery ? "text" : "numeric"}
          maxLength={recovery ? 24 : 6}
          placeholder={recovery ? "恢复码" : "000000"}
          value={code}
          onChange={(e) => C(e.target.value)}
        />
      )}
      {extension && (
        <>
          <small>{nasOrigin}</small>
          <button type="button" onClick={() => void disconnect()}>
            返回本机桌面
          </button>
        </>
      )}
      {msg && <small className="error">{msg}</small>}
      <button className="primary" disabled={loading || !(first ? token : code)}>
        <LockKeyhole size={15} />
        {loading
          ? "正在验证…"
          : first
            ? "下一步"
            : setup
              ? "完成绑定"
              : "进入桌面"}
      </button>
      {!setup && (
        <button
          type="button"
          onClick={() => {
            R(!recovery);
            C("");
            M("");
          }}
        >
          {recovery ? "改用动态码" : "使用恢复码"}
        </button>
      )}
    </form>
  );
}
// 点击快捷方式和搜索结果遵循同一打开偏好。
function visit(url: string, newTab: boolean) {
  if (newTab) window.open(url, "_blank", "noopener,noreferrer");
  else location.assign(url);
}
// 引擎选择与本地站点匹配都在浏览器内完成。
function SearchBox({ settings }: { settings: () => void }) {
  const {
      desk: { prefs: p, items },
    } = useDesk(),
    [q, Q] = useState(""),
    [list, L] = useState(false),
    [focus, F] = useState(false);
  // 切换 Chrome 的临时搜索选项不写入同步桌面，下一页仍跟随浏览器。
  const [choice, setChoice] = useState("浏览器");
  const engine = chromeStore ? choice : p.engine;
  const choices = chromeStore
    ? ["浏览器", ...Object.keys(engines)]
    : Object.keys(engines);
  const matches = items
    .filter(
      (i): i is Link =>
        "url" in i &&
        (i.name + i.url).toLowerCase().includes(q.trim().toLowerCase()),
    )
    .slice(0, 7);
  // 本站模式不向外部搜索引擎发送关键词。
  function search() {
    if (!q.trim()) return;
    if (engine === "本站") {
      if (matches[0]) visit(matches[0].url, p.newTab);
      return;
    }
    if (engine === "浏览器") {
      const url = address(q);
      if (url) visit(url, p.newTab);
      else searchDefault(q.trim(), p.newTab);
      return;
    }
    if (engine === "自定义" && !p.custom) return settings();
    visit(
      address(q) ||
        (engine === "自定义" ? p.custom : engines[engine]).replace(
          "%s",
          encodeURIComponent(q.trim()),
        ),
      p.newTab,
    );
  }
  return (
    <div
      className="searchwrap"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) {
          L(false);
          F(false);
        }
      }}
    >
      <form
        className="search"
        onSubmit={(e) => {
          e.preventDefault();
          search();
        }}
      >
        <button
          title="选择搜索引擎"
          type="button"
          onClick={() => {
            L(!list);
            F(false);
          }}
        >
          <b>{engine}</b>
          <ChevronDown size={12} />
        </button>
        <input
          id="search"
          aria-label="搜索"
          autoComplete="off"
          value={q}
          placeholder={engine === "本站" ? "搜索桌面网站" : "输入搜索内容"}
          onChange={(e) => Q(e.target.value)}
          onFocus={() => {
            L(false);
            F(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") e.currentTarget.blur();
          }}
        />
        <button title="搜索">
          <Search size={21} />
        </button>
      </form>
      {list && (
        <div className="menu engine">
          {choices.map((k) => (
            <button
              key={k}
              onClick={() => {
                L(false);
                if (k === "自定义" && !p.custom) return settings();
                if (chromeStore) return setChoice(k);
                commit({
                  type: "prefs",
                  values: { engine: k as typeof p.engine },
                });
              }}
            >
              {k}
              {engine === k && <Check size={15} />}
            </button>
          ))}
        </div>
      )}
      {focus && q.trim() && (matches.length > 0 || engine === "本站") && (
        <div className="menu results">
          {matches.map((i) => (
            <button key={i.id} onClick={() => visit(i.url, p.newTab)}>
              {i.name}
              <small>{new URL(i.url).hostname}</small>
              <ArrowUpRight size={14} />
            </button>
          ))}
          {!matches.length && <small>没有匹配的网站</small>}
        </div>
      )}
    </div>
  );
}
type Menu = { id: string; x: number; y: number };
type TileProps = {
  item: Item;
  items: Item[];
  open: () => void;
  menu: (p: Menu) => void;
  target: boolean;
  arrived: boolean;
  disabled: boolean;
};
// 单击、右键和触屏长按共享同一图标。
function Tile({
  item,
  items,
  open,
  menu,
  target,
  arrived,
  disabled,
}: TileProps) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: item.id,
    disabled,
  });
  const timer = useRef(0),
    held = useRef(false);
  return (
    <motion.div
      layout="position"
      transition={{ duration: 0.15 }}
      className={arrived ? "slot arrived" : "slot"}
      data-item={item.id}
    >
      <button
        ref={setNodeRef}
        {...attributes}
        {...listeners}
        className={
          "tile " + (target ? "target " : "") + (isDragging ? "lift" : "")
        }
        title={item.name}
        onClick={() => {
          if (!held.current) open();
          held.current = false;
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          menu({ id: item.id, x: e.clientX, y: e.clientY });
        }}
        onTouchStart={(e) => {
          listeners?.onTouchStart?.(e);
          held.current = false;

          timer.current = window.setTimeout(() => {
            held.current = true;
          }, 550);
        }}
        onTouchMove={() => {
          clearTimeout(timer.current);
          held.current = false;
        }}
        onTouchEnd={(e) => {
          clearTimeout(timer.current);
          // 让拖动传感器先释放，再打开菜单，避免合成点击立即关闭菜单。
          if (held.current) {
            const { clientX: x, clientY: y } = e.changedTouches[0];
            window.setTimeout(() => {
              menu({ id: item.id, x, y });
              held.current = false;
            }, 70);
          }
        }}
        onTouchCancel={() => clearTimeout(timer.current)}
      >
        <Face item={item} items={items} />
        <span className="caption">{item.name}</span>
      </button>
    </motion.div>
  );
}
type Dialog =
  | { kind: "link"; link?: Link }
  | { kind: "group"; group?: Group }
  | { kind: "settings"; page: number }
  | { kind: "rename"; item: Item }
  | { kind: "move"; item: Item };
type Drag = {
  id: string;
  source: string;
  x: number;
  y: number;
  hover: string;
  op?: Action;
  timer?: number;
};
// 编辑和移动都通过稳定标识定位，不依赖当前数组下标。
function Desktop() {
  const { desk: d, offline, warning, queue } = useDesk(),
    p = d.prefs;
  const [selected, choose] = useState(d.groups[0].id),
    group = d.groups.find((g) => g.id === selected) || d.groups[0];
  const [arrival, setArrival] = useState("");
  const [folder, setFolder] = useState(""),
    [dialog, D] = useState<Dialog>(),
    [menu, M] = useState<Menu>(),
    [notice, N] = useState(""),
    [undo, U] = useState<Action[]>([]);
  const [active, A] = useState(""),
    [target, T] = useState(""),
    [preview, P] = useState<Action>(),
    drag = useRef<Drag | null>(null),
    noticeTimer = useRef(0),
    origin = useRef("center");
  const avatar = usePicture(p.avatar),
    modal = d.items.find((i) => i.id === folder && "folder" in i),
    context = d.items.find((i) => i.id === menu?.id);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 240, tolerance: 7 },
    }),
  );
  const visible = preview ? apply(d, preview) : d;
  const get = (id: string) => d.items.find((i) => i.id === id);
  // 保存目标可以是分组或文件夹。先切换所属分组，再显示目标文件夹。
  function reveal(link: Link) {
    const container = get(link.parent);
    const destination = container?.parent ?? link.parent;
    if (destination !== group.id) window.scrollTo(0, 0);
    choose(destination);
    origin.current = "center";
    setFolder(container?.id ?? "");
    setArrival(link.id);
  }
  // 网格挂载后再滚动。使用唯一 ID 定位，同名图标不会一起高亮。
  useEffect(() => {
    if (!arrival) return;
    const tile = document.querySelector<HTMLElement>(".slot.arrived");
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    tile?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
      behavior: reduced ? "instant" : "smooth",
    });
    document
      .querySelector("nav button.current")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
    const timer = window.setTimeout(() => setArrival(""), 1550);
    return () => window.clearTimeout(timer);
  }, [arrival]);
  // 消息过期后清除撤销动作。
  function toast(msg: string, ops: Action[] = []) {
    N(msg);
    U(ops);
    clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => N(""), 5500);
  }
  // 删除在本地先展示，撤销时只提交该对象的逆操作。
  function remove(id: string) {
    const i = get(id),
      g = d.groups.find((g) => g.id === id);
    const restore: Action[] = [];
    if (g) {
      restore.push(
        { type: "group", group: g },
        { type: "sort", id, before: d.groups[d.groups.indexOf(g) + 1]?.id },
      );
      d.items
        .filter((x) => x.parent === id)
        .forEach((x) => restore.push({ type: "move", id: x.id, parent: id }));
    } else if (i) {
      const list = d.items.filter((x) => x.parent === i.parent),
        before = list[list.indexOf(i) + 1]?.id;
      const parent = get(i.parent);
      if (parent && list.length === 2) {
        const sibling = list.find((x) => x !== i)!;
        restore.push(
          { type: "add", item: { ...i, parent: parent.parent } },
          {
            type: "merge",
            id: before ? sibling.id : id,
            target: before ? id : sibling.id,
            folder: parent.id,
          },
          { type: "edit", item: parent },
        );
      } else if ("folder" in i) {
        const kids = d.items.filter((x) => x.parent === id);
        if (kids.length >= 2)
          restore.push(
            { type: "merge", id: kids[1].id, target: kids[0].id, folder: id },
            { type: "edit", item: i },
            ...kids
              .slice(2)
              .map((x) => ({ type: "move" as const, id: x.id, parent: id })),
            { type: "move", id, parent: i.parent, before },
          );
      } else restore.push({ type: "add", item: i, before });
    }
    commit({ type: "delete", id });
    M(undefined);
    toast(i && "folder" in i ? "已解散文件夹" : "已删除", restore);
  }
  useEffect(() => {
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !drag.current) {
        if (menu) M(undefined);
        else if (dialog) D(undefined);
        else setFolder("");
      }
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [menu, dialog]);
  // 鼠标位置决定边缘插入或中心合并，避免按重叠面积误判。
  function move(e: DragMoveEvent) {
    const s = drag.current;
    if (!s) return;
    const x = s.x + e.delta.x,
      y = s.y + e.delta.y,
      el = document.elementFromPoint(x, y);
    const i = get(s.id);
    if (!i) return;
    const g = el?.closest<HTMLElement>("[data-group]")?.dataset.group;
    const tile = el?.closest<HTMLElement>("[data-item]"),
      t = get(tile?.dataset.item || "");
    const parent = modal?.id || group.id;
    // 切换悬停目标时清理上一个计时器和预览。
    function aim(key: string, op?: Action) {
      if (!s || key === s.hover) return false;
      clearTimeout(s.timer);
      s.hover = key;
      s.op = op;
      T("");
      P(op?.type === "move" && op.parent === parent ? op : undefined);
      return true;
    }
    if (g) {
      aim("g" + g, { type: "move", id: i.id, parent: g });
      T(g);
      return;
    }
    if (modal && !el?.closest(".folderBox")) {
      aim("out", { type: "move", id: i.id, parent: group.id });
      setFolder("");
      return;
    }
    if (t && tile && t.id !== i.id) {
      const b = tile.getBoundingClientRect(),
        dx = (x - b.left) / b.width,
        dy = (y - b.top) / b.height;
      if (
        "url" in i &&
        !modal &&
        dx > 0.24 &&
        dx < 0.76 &&
        dy > 0.08 &&
        dy < 0.68
      ) {
        const op: Action =
          "folder" in t
            ? { type: "move", id: i.id, parent: t.id }
            : {
                type: "merge",
                id: i.id,
                target: t.id,
                folder: crypto.randomUUID(),
              };
        if (aim("c" + t.id, "folder" in t ? op : undefined)) {
          s.timer = window.setTimeout(() => {
            s.op = op;
            T(t.id);
            if ("folder" in t)
              s.timer = window.setTimeout(() => {
                origin.current = "center";
                setFolder(t.id);
                T("");
              }, 350);
          }, 450);
        }
        return;
      }
      const list = d.items.filter((a) => a.parent === parent && a.id !== i.id);
      const before = dx < 0.5 ? t.id : list[list.indexOf(t) + 1]?.id;
      aim("m" + t.id + before, { type: "move", id: i.id, parent, before });
      return;
    }
    if (t?.id === i.id && s.op?.type === "move" && s.op.parent === parent)
      return;
    if (modal && s.source !== parent && !t) {
      aim("folder" + parent, { type: "move", id: i.id, parent });
      return;
    }
    if (el?.closest(".add") || (!t && s.source !== parent))
      aim("end" + parent, { type: "move", id: i.id, parent });
    else aim("none");
  }
  // 释放后只提交最后一次操作，取消不写数据库。
  function finish(save: boolean) {
    const s = drag.current;
    clearTimeout(s?.timer);
    if (save && s?.op) {
      const op = s.op;
      commit(op);
      if (op.type === "move" && d.groups.some((g) => g.id === op.parent)) {
        choose(op.parent);
        setFolder("");
      }
    }
    drag.current = null;
    A("");
    P(undefined);
    T("");
  }
  // 把文件夹弹窗的缩放原点对齐桌面图标。
  function open(i: Item) {
    if ("url" in i) return visit(i.url, p.newTab);
    const b = document
      .querySelector('[data-item="' + i.id + '"]')
      ?.getBoundingClientRect();
    if (b)
      origin.current =
        "calc(50% + " +
        (b.x + b.width / 2 - innerWidth / 2) +
        "px) calc(50% + " +
        (b.y + b.height / 2 - innerHeight / 2) +
        "px)";
    setFolder(i.id);
  }
  // 透明占位维持网格位置；拖出文件夹时保持原目录挂载直到松手。
  function grid(parent: string) {
    return (
      <div className="grid">
        {visible.items
          .filter((i) => i.parent === parent)
          .map((i) => (
            <Tile
              key={i.id}
              item={i}
              items={visible.items}
              target={target === i.id}
              arrived={arrival === i.id}
              disabled={!!modal && parent !== modal.id && !active}
              open={() => open(i)}
              menu={(v) => {
                if (!drag.current || !drag.current.op) M(v);
              }}
            />
          ))}
        {parent === group.id && (
          <div className="slot add">
            <button
              className="tile"
              title="添加图标"
              onClick={() => D({ kind: "link" })}
            >
              <span className="addFace">
                <Plus size={32} strokeWidth={1.8} />
              </span>
              <span className="caption">添加图标</span>
            </button>
          </div>
        )}
      </div>
    );
  }
  const close = () => D(undefined);
  const style = {
    "--size": p.size + "px",
    "--gap": p.gap + "px",
    "--radius": p.radius + "px",
    "--labels": p.labels ? "block" : "none",
  } as CSSProperties;
  return (
    <div className="desktop" style={style}>
      <DndContext
        sensors={sensors}
        onDragStart={(e) => {
          const id = String(e.active.id),
            a = e.activatorEvent as globalThis.MouseEvent | TouchEvent,
            point = "touches" in a ? a.touches[0] : a;
          drag.current = {
            id,
            source: get(id)!.parent,
            x: point.clientX,
            y: point.clientY,
            hover: "",
          };
          A(id);
          M(undefined);
        }}
        onDragMove={move}
        onDragEnd={() => finish(true)}
        onDragCancel={() => finish(false)}
      >
        <aside
          className={(p.autoHide ? "auto " : "") + (active ? "moving" : "")}
        >
          <button
            className="avatar"
            title="设备与备份"
            onClick={() => D({ kind: "settings", page: 4 })}
          >
            <img src={avatar || "/mark.svg"} />
          </button>
          <nav>
            {d.groups.map((g) => (
              <button
                key={g.id}
                title={g.name}
                data-group={g.id}
                className={
                  (group.id === g.id ? "current " : "") +
                  (target === g.id ? "target" : "")
                }
                onContextMenu={(e) => {
                  e.preventDefault();
                  D({ kind: "group", group: g });
                }}
                onDoubleClick={() => D({ kind: "group", group: g })}
                onClick={() => {
                  if (
                    g.id === group.id &&
                    matchMedia("(pointer:coarse)").matches
                  )
                    D({ kind: "group", group: g });
                  choose(g.id);
                  setFolder("");
                  window.scrollTo(0, 0);
                }}
              >
                <Glyph icon={g.icon} />
                <span>{g.name}</span>
              </button>
            ))}
            <button title="添加分组" onClick={() => D({ kind: "group" })}>
              <Plus size={20} />
            </button>
          </nav>
          <div className="bottom">
            {offline && (
              <button
                title={warning || "离线，点击重试"}
                onClick={() => sync()}
              >
                <CloudOff size={18} />
              </button>
            )}
            <button
              title="设置"
              onClick={() => D({ kind: "settings", page: 0 })}
            >
              <Settings2 size={20} />
            </button>
          </div>
        </aside>
        <button
          className="leaf"
          title="壁纸"
          onClick={() => D({ kind: "settings", page: 1 })}
        >
          <Leaf size={22} />
        </button>
        <main>
          <Clock {...p} />
          <SearchBox settings={() => D({ kind: "settings", page: 2 })} />
          {grid(group.id)}
        </main>
        {modal && (
          <div
            className="back folderBack"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setFolder("");
            }}
          >
            <motion.div
              className="folderBox"
              style={{ transformOrigin: origin.current }}
              initial={{ scale: 0.35, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ type: "spring", damping: 27, stiffness: 380 }}
            >
              <button
                className="folderName"
                onClick={() => D({ kind: "rename", item: modal })}
              >
                {modal.name} <Pencil size={15} />
              </button>
              {grid(modal.id)}
            </motion.div>
          </div>
        )}
        <DragOverlay
          style={{ pointerEvents: "none" }}
          dropAnimation={null}
          zIndex={100}
        >
          {active && get(active) && (
            <div className="floating">
              <Face item={get(active)!} items={d.items} />
            </div>
          )}
        </DragOverlay>
      </DndContext>
      {context && menu && (
        <div
          className="dismiss"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) M(undefined);
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            M(undefined);
          }}
        >
          <div
            className="menu context"
            style={{
              top: Math.min(menu.y, innerHeight - 205),
              left: Math.min(menu.x, innerWidth - 165),
            }}
            onClick={() => M(undefined)}
          >
            <button
              onClick={() =>
                D(
                  "url" in context
                    ? { kind: "link", link: context }
                    : { kind: "rename", item: context },
                )
              }
            >
              <Pencil size={15} />
              编辑
            </button>
            <button onClick={() => D({ kind: "move", item: context })}>
              <FolderOpen size={15} />
              移动到
            </button>
            {"url" in context && (
              <button
                onClick={() =>
                  navigator.clipboard
                    .writeText(context.url)
                    .then(() => toast("已复制网址"))
                    .catch(() => toast("无法访问剪贴板"))
                }
              >
                <Copy size={15} />
                复制网址
              </button>
            )}
            <button className="danger" onClick={() => remove(context.id)}>
              <Trash2 size={15} />
              {"folder" in context ? "解散文件夹" : "删除"}
            </button>
          </div>
        </div>
      )}
      {dialog?.kind === "settings" && (
        <Settings page={dialog.page} close={close} />
      )}
      {dialog?.kind === "link" && (
        <LinkEditor
          original={dialog.link}
          reveal={reveal}
          parent={dialog.link?.parent || group.id}
          close={close}
        />
      )}
      {dialog?.kind === "group" && (
        <GroupEditor group={dialog.group} close={close} remove={remove} />
      )}
      {dialog?.kind === "rename" && (
        <Modal title="编辑文件夹" close={close}>
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              const name = String(
                new FormData(e.currentTarget).get("name"),
              ).trim();
              if (name) {
                commit({ type: "edit", item: { ...dialog.item, name } });
                close();
              }
            }}
          >
            <input
              autoFocus
              name="name"
              maxLength={32}
              defaultValue={dialog.item.name}
            />
            <button className="primary">保存</button>
          </form>
        </Modal>
      )}
      {dialog?.kind === "move" && (
        <Modal title="移动到" close={close}>
          <div className="stack">
            {[
              ...d.groups,
              ...d.items.filter((i) => "folder" in i && "url" in dialog.item),
            ]
              .filter((i) => i.id !== dialog.item.parent)
              .map((i) => (
                <button
                  key={i.id}
                  className="soft"
                  onClick={() => {
                    commit({ type: "move", id: dialog.item.id, parent: i.id });
                    close();
                    setFolder("");
                  }}
                >
                  {"folder" in i ? "文件夹 · " : ""}
                  {i.name}
                </button>
              ))}
          </div>
        </Modal>
      )}
      {notice && (
        <div className="toast">
          {notice}
          {undo.length > 0 && (
            <button
              onClick={() => {
                commit(...undo);
                N("");
              }}
            >
              撤销
            </button>
          )}
        </div>
      )}
      {!notice && offline && (
        <button className="toast" onClick={() => sync()}>
          {warning || "当前离线"} · {queue.length} 项待同步
        </button>
      )}
    </div>
  );
}
// 登录前使用内置壁纸，验证通过后再加载个人资源。
function App() {
  const {
      status,
      desk: { prefs: p },
    } = useDesk(),
    wall = usePicture(p.wall);
  return (
    <MotionConfig reducedMotion="user">
      <img
        className="wall"
        src={wall || "/forest.webp"}
        alt=""
        fetchPriority="high"
        draggable={false}
        style={{
          filter: "blur(" + p.blur + "px) brightness(" + p.brightness + "%)",
          transform: "scale(" + (1 + p.blur / 350) + ")",
        }}
      />
      <div className="shade" style={{ opacity: p.shade / 100 }} />
      {status === "ready" ? (
        <Desktop />
      ) : (
        <div className="welcome">
          <Clock time date lunar />
          <Login />
        </div>
      )}
    </MotionConfig>
  );
}
// 清除旧版本遗留在当前标签内的一次性展示副本。
sessionStorage.removeItem("codes");
createRoot(document.getElementById("root")!).render(<App />);
void boot();
// 扩展资源随插件安装，只有网页版需要注册离线缓存。
if (import.meta.env.PROD && !extension && "serviceWorker" in navigator)
  navigator.serviceWorker
    .register("/sw.js")
    .catch(() => console.warn("离线启动需要受信任的 HTTPS 证书"));
