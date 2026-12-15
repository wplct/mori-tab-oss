// 只传可公开展示的执行状态，避免将模型输出、请求参数和图片写进进度事件。
export type Progress =
  | { stage: "start" | "identify" }
  | { stage: "page" | "manifest"; host: string }
  | { stage: "icons"; host: string; done: number; total: number; found: number }
  | { stage: "rank" | "done"; host: string; titles: number; icons: number };
export type Lookup = { signal: AbortSignal; report: (step: Progress) => void };
