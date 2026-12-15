import type { Progress } from "../shared/progress";

// 按空行切分服务器事件，处理 UTF-8 跨块、心跳以及多个事件粘在同一次读取中的情况。
export async function readEvents<T>(
  body: ReadableStream<Uint8Array>,
  report: (value: Progress) => void,
): Promise<T> {
  const reader = body.getReader(),
    decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) throw Error("进度连接中断，请重试");
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop()!;
      for (const frame of frames) {
        const lines = frame.split(/\r?\n/);
        const event = lines
          .find((line) => line.startsWith("event:"))
          ?.slice(6)
          .trim();
        if (!event) continue;
        const data = JSON.parse(
          lines
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5))
            .join("\n"),
        );
        if (event === "progress") report(data);
        if (event === "error") throw Error(data.error);
        if (event === "result") return data;
      }
    }
  } finally {
    await reader.cancel();
  }
}
