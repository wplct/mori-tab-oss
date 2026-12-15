import test from "node:test";
import assert from "node:assert/strict";
import {
  apply,
  initial,
  schema,
  validate,
  type Desk,
  type Link,
} from "../shared/desk.ts";
import { publicAddress, suggest } from "../server/sites.ts";
import { createServer } from "node:http";
import { once } from "node:events";
// 各场景独立构造桌面。
function sample() {
  let d: Desk = initial;
  for (const id of ["a", "b", "c"]) {
    const item: Link = {
      id,
      name: id,
      url: "https://example.com",
      parent: "g0",
      color: "#234567",
      text: "",
      image: "",
    };
    d = apply(d, { type: "add", item });
  }
  return d;
}
test("合并、文件夹内部排序、拖出与自动解散", () => {
  let d = apply(sample(), { type: "merge", id: "a", target: "b", folder: "f" });
  d = apply(d, { type: "move", id: "c", parent: "f", before: "a" });
  assert.deepEqual(
    d.items.filter((i) => i.parent === "f").map((i) => i.id),
    ["c", "a", "b"],
  );
  d = apply(d, { type: "move", id: "a", parent: "g1" });
  d = apply(d, { type: "move", id: "c", parent: "g0" });
  assert.deepEqual(
    d.items.filter((i) => i.parent === "g0").map((i) => i.id),
    ["b", "c"],
  );
  assert.equal(d.items.length, 3);
  assert.equal(initial.items.length, 0);
});
test("已删除目标不能被并发编辑复活，分组删除保留网站", () => {
  let d = apply(sample(), { type: "delete", id: "a" });
  d = apply(d, { type: "edit", item: sample().items[0] });
  d = apply(d, { type: "delete", id: "g0" });
  assert.deepEqual(
    d.items.map((i) => i.parent),
    ["g1", "g1"],
  );
  assert.throws(() => validate({ ...d, items: [...d.items, d.items[0]] }));
});
test("备份拒绝脚本网址和非法图片键", () => {
  const d = sample();
  assert.throws(() =>
    schema.parse({
      ...d,
      items: [{ ...d.items[0], url: "javascript:alert()" }],
    }),
  );
  assert.throws(() =>
    schema.parse({ ...d, prefs: { ...d.prefs, wall: "session" } }),
  );
});
test("内网、环回和保留地址不交给网站抓取或 AI", async () => {
  for (const host of [
    "127.0.0.1",
    "192.168.0.9",
    "10.0.1.10",
    "[::1]",
    "nas",
    "nas.local",
    "100.64.0.1",
  ]) {
    await assert.rejects(publicAddress(new URL("https://" + host)));
  }
});
test("兼容模型收到站名、公开域名，不接收路径和查询字符串", async () => {
  let question = "";
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const part of req) body += part;
    assert.equal(req.url, "/v1/chat/completions");
    assert.equal(req.headers.authorization, "Bearer temporary");
    question = JSON.parse(body).messages[1].content;
    const answer = {
      name: "测试",
      url: "https://1.1.1.1/path",
      group: "编程",
      color: "#123456",
    };
    res.end(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify(answer) } }],
      }),
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address();
  assert(addr && typeof addr !== "string");
  const m = {
    base: "http://127.0.0.1:" + addr.port + "/v1",
    key: "temporary",
    name: "mock",
    enabled: true,
  };
  try {
    const first = await suggest(m, "帮我添加一个 DeepSeek，放到编程分组");
    assert("url" in first && first.url === "https://1.1.1.1/");
    assert.equal(question, "帮我添加一个 DeepSeek，放到编程分组");
    await suggest(m, "https://1.1.1.1/path?secret=hidden");
    assert.equal(question, "1.1.1.1");
    await assert.rejects(suggest(m, "https://192.168.1.2/a"));
    await assert.rejects(suggest({ ...m, enabled: false }, "百度"));
  } finally {
    server.close();
  }
});
