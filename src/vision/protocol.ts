import type { HandRecord } from "./hand-tracker";

export type VisionRequest = { type: "analyse"; id: number; file: File } | { type: "cancel" };

export type VisionResponse =
  | { type: "ready" }
  | { type: "progress"; id: number; time: number; duration: number; hands: HandRecord[] }
  | { type: "done"; id: number; hands: HandRecord[]; elapsedMs: number; frames: number }
  | { type: "error"; id: number; message: string };
