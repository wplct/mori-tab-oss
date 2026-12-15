import test from "node:test";
import assert from "node:assert/strict";
import { pageNames } from "../server/sites.ts";
import { piSuggest } from "../server/pi.ts";

// 页面声明、短标题和完整标题均保留给用户选择。
test("网页多标题来源", () => {
  const { names } = pageNames(
    '<meta property="og:site_name" content="代码站"><meta name="application-name" content="Code"><title>代码 | 开发之家</title><h1>发现项目</h1>',
  );
  assert.deepEqual(names.filter(Boolean), [
    "代码站",
    "Code",
    "代码",
    "代码 | 开发之家",
    "发现项目",
  ]);
});

// 只替换模型传输，真实运行 Pi 的工具选择、调用和结果回传。
test("Pi 仅能读取指定首页，模型看不到图标内容", async (t) => {
  let calls = 0;
  const payloads: any[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: string, opts: RequestInit) => {
      payloads.push(JSON.parse(String(opts.body)));
      const first = payloads.length === 1;
      const delta = first
        ? {
            role: "assistant",
            tool_calls: [
              {
                index: 0,
                id: "read-1",
                type: "function",
                function: {
                  name: "read_site",
                  arguments: JSON.stringify({
                    url: "https://elsewhere.example/",
                  }),
                },
              },
            ],
          }
        : {
            role: "assistant",
            content: JSON.stringify({
              titles: ["示例", "Example"],
              group: "编程",
              color: "#987abc",
            }),
          };
      const data = {
        id: "local",
        object: "chat.completion.chunk",
        choices: [
          { index: 0, delta, finish_reason: first ? "tool_calls" : "stop" },
        ],
      };
      return new Response(
        "data: " + JSON.stringify(data) + "\n\ndata: [DONE]\n\n",
        { headers: { "Content-Type": "text/event-stream" } },
      );
    },
  );
  const steps: string[] = [];
  const result = await piSuggest(
    {
      name: "deepseek-flash",
      base: "https://api.deepseek.com",
      enabled: true,
      key: "test",
    },
    "example.org",
    new URL("https://example.org/"),
    async (url) => {
      calls++;
      assert.equal(url, "https://example.org/");
      return {
        title: "Example",
        titles: ["Example", "页面全称"],
        icons: ["privateIcon1", "privateIcon2"],
      };
    },
    false,
    {
      signal: new AbortController().signal,
      report: (step) => steps.push(step.stage),
    },
  );
  assert.deepEqual(steps, ["identify", "rank"]);
  assert.equal(calls, 1);
  assert.equal(payloads.length, 2);
  assert.deepEqual(
    payloads[0].tools.map((i: any) => i.function.name),
    ["read_site"],
  );
  assert.match(JSON.stringify(payloads[1].messages), /页面全称/);
  assert(!JSON.stringify(payloads).includes("privateIcon"));
  assert.deepEqual(result.titles, ["示例", "Example", "页面全称"]);
  assert.deepEqual(result.icons, ["privateIcon1", "privateIcon2"]);
});

// 模型等待期间模拟用户关闭弹窗，确认取消信号已经到达模型请求层。
test("停止 Pi 会中断模型传输", { timeout: 5000 }, async (t) => {
  const controller = new AbortController();
  let ended = false;
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: string, opts: RequestInit) => {
      const request = opts.signal!;
      setImmediate(() => controller.abort());
      return new Promise((_resolve, reject) =>
        request.addEventListener(
          "abort",
          () => {
            ended = true;
            reject(request.reason);
          },
          { once: true },
        ),
      );
    },
  );
  await assert.rejects(
    piSuggest(
      {
        name: "deepseek-flash",
        base: "https://api.deepseek.com",
        enabled: true,
        key: "test",
      },
      "示例",
      undefined,
      async () => {
        throw Error("不应进入工具");
      },
      false,
      { signal: controller.signal, report: () => {} },
    ),
  );
  assert(ended);
});
