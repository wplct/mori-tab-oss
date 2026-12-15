import { z } from "zod";
// 避免浏览器在严格内容安全策略下探测动态代码执行。
z.config({ jitless: true });
const id = z.string().regex(/^[\w-]{1,80}$/);
const asset = z.union([z.uuid(), z.literal("")]);
const name = z.string().trim().min(1).max(100);
const url = z
  .url({ protocol: /^https?$/ })
  .max(4096)
  .refine((s) => {
    if (!URL.canParse(s)) return false;
    const u = new URL(s);
    return !u.username && !u.password;
  });
const group = z.object({ id, name, icon: z.string().max(32) });
const base = z.object({ id, name, parent: id });
const link = base.extend({
  url,
  image: asset,
  color: z.string().regex(/^#[a-f0-9]{6}$/i),
  // 旧图标按图像亮度自动衬底，用户主动选过颜色的图标保留手选色。
  manualColor: z.boolean().optional(),
  text: z.string().max(16),
});
const item = z.union([link, base.extend({ folder: z.literal(true) })]);
export const defaults = {
  time: true,
  date: true,
  lunar: true,
  newTab: false,
  labels: true,
  autoHide: false,
  wall: "",
  avatar: "",
  blur: 0,
  brightness: 100,
  shade: 4,
  size: 76,
  gap: 30,
  radius: 18,
  engine: "Google",
  custom: "",
};
const options = z.object({
  time: z.boolean(),
  date: z.boolean(),
  lunar: z.boolean(),
  newTab: z.boolean(),
  labels: z.boolean(),
  autoHide: z.boolean(),
  wall: z.union([asset, z.literal("forest")]),
  avatar: asset,
  blur: z.number().min(0).max(30),
  brightness: z.number().min(20).max(150),
  shade: z.number().min(0).max(90),
  size: z.number().min(40).max(104),
  gap: z.number().min(12).max(54),
  radius: z.number().min(0).max(56),
  engine: z.enum(["Google", "Bing", "百度", "自定义", "本站"]),
  custom: z.union([url, z.literal("")]),
});
export const schema = z.object({
  groups: z.array(group).min(1).max(100),
  items: z.array(item).max(5000),
  prefs: options,
});
export type Desk = z.infer<typeof schema>;
export type Item = z.infer<typeof item>;
export type Group = z.infer<typeof group>;
export type Link = z.infer<typeof link>;
export const initial: Desk = {
  groups: ["主页", "办公", "编程", "记录"].map((name, i) => ({
    id: "g" + i,
    name,
    icon: ["Home", "Briefcase", "Code", "Book"][i],
  })),
  items: [],
  prefs: { ...defaults, engine: "Google" },
};
export const action = z.discriminatedUnion("type", [
  z.object({ type: z.literal("add"), item, before: id.optional() }),
  z.object({ type: z.literal("edit"), item }),
  z.object({ type: z.literal("group"), group }),
  z.object({ type: z.literal("sort"), id, before: id.optional() }),
  z.object({ type: z.literal("delete"), id }),
  z.object({ type: z.literal("move"), id, parent: id, before: id.optional() }),
  z.object({ type: z.literal("merge"), id, target: id, folder: id }),
  z.object({ type: z.literal("prefs"), values: options.partial() }),
]);
export type Action = z.infer<typeof action>;
// 备份和同步共用约束，避免孤立链接、嵌套目录和重复标识。
export function validate(d: Desk) {
  const groups = new Set(d.groups.map((g) => g.id)),
    folders = new Set(d.items.filter((i) => "folder" in i).map((i) => i.id));
  if (
    new Set([...d.groups, ...d.items].map((i) => i.id)).size !==
    d.groups.length + d.items.length
  )
    throw Error("标识重复");
  for (const i of d.items)
    if (!groups.has(i.parent) && ("folder" in i || !folders.has(i.parent)))
      throw Error("分组或文件夹不存在");
  return d;
}
// 只保存内容引用，图片不随每次排序重复传输。
export function assets(d: Desk) {
  return [
    ...new Set(
      [
        d.prefs.wall,
        d.prefs.avatar,
        ...d.items.map((i) => ("image" in i ? i.image : "")),
      ].filter((x) => x && x !== "forest"),
    ),
  ];
}
// 将目标标识作为插入锚点，别的设备改动索引时仍能保持顺序。
function insert<T extends { id: string }>(
  list: T[],
  value: T,
  before?: string,
) {
  const i = list.findIndex((x) => x.id === before);
  list.splice(i < 0 ? list.length : i, 0, value);
}
// 按操作重放最新桌面，已被其他设备删除的目标不重新创建。
export function apply(source: Desk, a: Action): Desk {
  const d = structuredClone(source);
  const get = (id: string) => d.items.find((i) => i.id === id);
  const parent = (id: string) =>
    d.groups.some((g) => g.id === id) || (!!get(id) && "folder" in get(id)!);
  switch (a.type) {
    case "prefs":
      Object.assign(d.prefs, a.values);
      break;
    case "group": {
      const g = d.groups.find((g) => g.id === a.group.id);
      if (g) Object.assign(g, a.group);
      else d.groups.push(a.group);
      break;
    }
    case "sort": {
      const g = d.groups.find((g) => g.id === a.id);
      if (g && a.before !== a.id) {
        d.groups = d.groups.filter((x) => x !== g);
        insert(d.groups, g, a.before);
      }
      break;
    }
    case "add":
      if (!get(a.item.id) && parent(a.item.parent))
        insert(d.items, { ...a.item }, a.before);
      break;
    case "edit": {
      const i = get(a.item.id);
      if (i && "url" in i === "url" in a.item)
        Object.assign(i, a.item, { parent: i.parent });
      break;
    }
    case "delete": {
      if (d.groups.some((g) => g.id === a.id)) {
        if (d.groups.length === 1) break;
        d.groups = d.groups.filter((g) => g.id !== a.id);
        for (const i of d.items)
          if (i.parent === a.id) i.parent = d.groups[0].id;
      } else {
        const i = get(a.id);
        if (i) {
          for (const child of d.items)
            if (child.parent === i.id) child.parent = i.parent;
          d.items = d.items.filter((x) => x !== i);
        }
      }
      break;
    }
    case "move": {
      const i = get(a.id);
      if (
        i &&
        a.id !== a.before &&
        parent(a.parent) &&
        !("folder" in i && get(a.parent))
      ) {
        d.items = d.items.filter((x) => x !== i);
        i.parent = a.parent;
        insert(d.items, i, a.before);
      }
      break;
    }
    case "merge": {
      const i = get(a.id),
        t = get(a.target);
      if (
        i &&
        t &&
        i !== t &&
        "url" in i &&
        "url" in t &&
        !get(t.parent) &&
        !get(a.folder)
      ) {
        insert(
          d.items,
          { id: a.folder, parent: t.parent, folder: true, name: "新文件夹" },
          t.id,
        );
        t.parent = i.parent = a.folder;
      }
      break;
    }
  }
  // 最后一个子项继承文件夹的位置。
  for (const f of d.items.filter((i) => "folder" in i)) {
    const kids = d.items.filter((x) => x.parent === f.id);
    if (kids.length > 1) continue;
    d.items = d.items.filter((x) => x !== kids[0]);
    if (kids.length) {
      kids[0].parent = f.parent;
      d.items[d.items.indexOf(f)] = kids[0];
    } else d.items = d.items.filter((x) => x !== f);
  }
  return validate(d);
}
