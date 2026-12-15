import test from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import { eventStream } from "../server/events.ts";
import { readEvents } from "../src/events.ts";

// 等待对端确认，不依赖固定的网络延迟。
function latch() {
  let resolve!: () => void;
  const promise = new Promise<void>((ready) => {
    resolve = ready;
  });
  return { promise, resolve };
}
// 使用真实 TCP 连接，先等浏览器收到进度再允许后端返回结果。
test("SSE 实时推送、错误脱敏与主动停止", { timeout: 7000 }, async (t) => {
  const app = Fastify();
  t.after(async () => {
    await app.close();
  });
  const received = latch();
  const stopped = latch();
  app.post("/:case", (req, res) =>
    eventStream(
      res,
      async ({ report, signal }) => {
        report({ stage: "page", host: "example.org" });
        if (req.url === "/error") throw Error("internal");
        if (req.url === "/cancel") {
          await new Promise<void>((resolve) =>
            signal.addEventListener("abort", () => resolve(), { once: true }),
          );
          stopped.resolve();
          return {};
        }
        await received.promise;
        return { titles: ["网页", "网站"] };
      },
      () => "站点不可用",
    ),
  );
  const origin = await app.listen({ host: "127.0.0.1", port: 0 });
  const response = await fetch(origin + "/ok", { method: "POST" });
  assert.match(response.headers.get("content-type")!, /^text\/event-stream/);
  const stages: string[] = [];
  const result = await readEvents(response.body!, (step) => {
    stages.push(step.stage);
    if (step.stage === "page") received.resolve();
  });
  assert.deepEqual(result, { titles: ["网页", "网站"] });
  assert.deepEqual(stages, ["start", "page"]);
  const fail = await fetch(origin + "/error", { method: "POST" });
  await assert.rejects(
    readEvents(fail.body!, () => {}),
    /站点不可用/,
  );
  const ctrl = new AbortController();
  const cancel = await fetch(origin + "/cancel", {
    method: "POST",
    signal: ctrl.signal,
  });
  await cancel.body!.getReader().read();
  ctrl.abort();
  await stopped.promise;
});

// 每个字节单独入流，包含中文多字节、心跳、不同换行及提前断连。
test("SSE 分包和不完整响应", async () => {
  const bytes = new TextEncoder().encode(
    ': keep-alive\r\n\r\nevent: result\r\ndata: {"name":"测试"}\r\n\r\n',
  );
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      for (const byte of bytes) c.enqueue(Uint8Array.of(byte));
      c.close();
    },
  });
  assert.deepEqual(await readEvents(stream, () => {}), { name: "测试" });
  await assert.rejects(
    readEvents(new Response("event: result").body!, () => {}),
    /中断/,
  );
});
