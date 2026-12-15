import { PassThrough } from "node:stream";
import type { FastifyReply } from "fastify";
import type { Lookup } from "../shared/progress.ts";

// 接入原有鉴权的 POST 请求，复用 Fastify 的安全响应头与连接生命周期。
export function eventStream(
  res: FastifyReply,
  run: (flow: Lookup) => Promise<unknown>,
  errorText: (error: unknown) => string,
) {
  const body = new PassThrough();
  const controller = new AbortController();
  const signal = AbortSignal.any([
    controller.signal,
    AbortSignal.timeout(45000),
  ]);
  // JSON 将字段中的换行转义，保证每个事件只有一行数据。
  function send(event: string, data: unknown) {
    if (!body.destroyed && !body.writableEnded)
      body.write(
        "event: " + event + "\ndata: " + JSON.stringify(data) + "\n\n",
      );
  }
  const report: Lookup["report"] = (step) => {
    if (!signal.aborted) send("progress", step);
  };
  const heartbeat = setInterval(() => {
    if (!body.destroyed) body.write(": keep-alive\n\n");
  }, 10000);
  // 关闭标签页或点击停止时，断开所有在途下载和 Pi 会话。
  res.raw.once("close", () => {
    clearInterval(heartbeat);
    controller.abort();
  });
  res
    .header("X-Accel-Buffering", "no")
    .header("Cache-Control", "private, no-store, no-transform")
    .type("text/event-stream; charset=utf-8");
  report({ stage: "start" });
  void run({ signal, report })
    .then(
      (result) => send("result", result),
      (error) =>
        send("error", {
          error: signal.aborted ? "识别超时，请重试" : errorText(error),
        }),
    )
    .finally(() => {
      clearInterval(heartbeat);
      body.end();
    });
  return res.send(body);
}
