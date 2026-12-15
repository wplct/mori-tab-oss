import { ink, sampleIcon } from "./iconColor";
import { useState, useEffect, type ReactNode } from "react";
import {
  X,
  Home,
  Briefcase,
  CodeXml,
  BookOpen,
  Heart,
  Star,
  Music,
  Film,
  Gamepad2,
  Globe,
  ShoppingBag,
  Cloud,
  GraduationCap,
  MessageCircle,
  Terminal,
  LayoutGrid,
} from "lucide-react";
import { motion } from "motion/react";
import { usePicture } from "./store";
import type { Item, Link } from "../shared/desk";
export const glyphs = {
  Home,
  Briefcase,
  Code: CodeXml,
  Book: BookOpen,
  Heart,
  Star,
  Music,
  Film,
  Gamepad2,
  Globe,
  ShoppingBag,
  Cloud,
  GraduationCap,
  MessageCircle,
  Terminal,
  LayoutGrid,
};
// 分组可用内置线性图标或任意短字符。
export function Glyph({ icon }: { icon: string }) {
  const Icon =
    Object.hasOwn(glyphs, icon) && glyphs[icon as keyof typeof glyphs];
  return Icon ? (
    <Icon size={20} strokeWidth={2.1} />
  ) : (
    <span className="emoji">{icon}</span>
  );
}
// 只在图像加载时取样。用独立色块承托透明图案，避免暗色扩展再次改写底色。
export function IconImage({
  src,
  color,
  manual = false,
  onTone,
}: {
  src: string;
  color: string;
  manual?: boolean;
  onTone?: (value: string) => void;
}) {
  const [tone, setTone] = useState("");
  const background = manual ? color : tone || color;
  return (
    <span className="icon-art">
      {tone && (
        <img
          alt=""
          draggable={false}
          src={
            "data:image/svg+xml," +
            encodeURIComponent(
              '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><rect width="1" height="1" fill="' +
                background +
                '"/></svg>',
            )
          }
        />
      )}
      <img
        alt=""
        src={src}
        draggable={false}
        className={tone ? "transparent-mark" : ""}
        onLoad={(e) => {
          const sampled = sampleIcon(e.currentTarget);
          setTone(sampled);
          onTone?.(sampled);
        }}
      />
    </span>
  );
}
// 普通图标和文件夹预览使用同一套配色与文字降级规则。
export function Badge({
  item,
  preview,
  onTone,
}: {
  item: Link;
  preview?: string;
  onTone?: (value: string) => void;
}) {
  const src = usePicture(item.image),
    image = preview || src,
    label = item.text || Array.from(item.name)[0] || "M";
  return (
    <span
      className="badge"
      style={{ backgroundColor: item.color, color: ink(item.color) }}
    >
      {image ? (
        <IconImage
          src={image}
          color={item.color}
          manual={item.manualColor}
          onTone={onTone}
        />
      ) : (
        <span
          style={{
            fontSize:
              (label.length > 3 ? 0.22 : label.length > 1 ? 0.32 : 0.52) + "em",
          }}
        >
          {label}
        </span>
      )}
    </span>
  );
}
// 文件夹预览最多展示九个图标。
export function Face({ item, items }: { item: Item; items: Item[] }) {
  return "url" in item ? (
    <Badge item={item} />
  ) : (
    <span className="mosaic">
      {items
        .filter((x) => x.parent === item.id)
        .slice(0, 9)
        .map((i) => "url" in i && <Badge item={i} key={i.id} />)}
    </span>
  );
}
// 通用弹窗只处理自身背景点击，子层交互不会关掉父层。
export function Modal({
  title,
  children,
  close,
  wide = false,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  wide?: boolean;
}) {
  return (
    <div
      className="back"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <motion.section
        role="dialog"
        aria-label={title}
        initial={{ opacity: 0, scale: 0.95, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        className={"panel " + (wide ? "wide" : "")}
      >
        <header>
          <h2>{title}</h2>
          <button type="button" title="关闭" onClick={close}>
            <X size={19} />
          </button>
        </header>
        {children}
      </motion.section>
    </div>
  );
}
// 按本机日期显示时间、星期和农历。
export function Clock({
  time,
  date,
  lunar,
}: {
  time: boolean;
  date: boolean;
  lunar: boolean;
}) {
  const [now, set] = useState(new Date());
  useEffect(() => {
    const t = setInterval(() => set(new Date()), 10000);
    return () => clearInterval(t);
  }, []);
  const parts = new Intl.DateTimeFormat("zh-CN-u-ca-chinese", {
    month: "long",
    day: "numeric",
  }).formatToParts(now);
  const day = Number(parts.find((p) => p.type === "day")?.value);
  const han = "一二三四五六七八九十";
  const text =
    (parts.find((p) => p.type === "month")?.value || "") +
    ([10, 20, 30].includes(day)
      ? ["初十", "二十", "三十"][day / 10 - 1]
      : ["初", "十", "廿"][Math.floor(day / 10)] + han[(day % 10) - 1]);
  return (
    <div className="clock">
      {time && <div>{now.toTimeString().slice(0, 5)}</div>}
      {(date || lunar) && (
        <p>
          {date && (
            <span>
              {now.toLocaleDateString("zh-CN", {
                month: "long",
                day: "numeric",
              })}
              　{"星期" + "日一二三四五六"[now.getDay()]}
            </span>
          )}
          {lunar && <span>{text}</span>}
        </p>
      )}
    </div>
  );
}
