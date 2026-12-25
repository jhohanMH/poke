import type { Percentiles } from "@/shared/stats";
import type { HandRecord } from "./hand-tracker";
import type { ReadPath, RecordingInfo } from "./recording";

export type VisionRequest = { type: "analyse"; id: number; file: Blob };

export interface VisionStats {
  video: RecordingInfo;
  frames: number;
  elapsedMs: number;
  /** Segundos de video analizados por segundo real. */
  speed: number;
  path: ReadPath;
  /** Mediana de lectura por cada vía durante la calibración. */
  pathMs: Record<ReadPath, number | null>;
  waitMs: Percentiles | null;
  readMs: Percentiles | null;
  analyseMs: Percentiles | null;
  /** Huecos con carta visible: identificados y descartados por dudosos. */
  cardsRead: number;
  cardsRejected: number;
}

export type VisionResponse =
  | { type: "progress"; id: number; time: number; duration: number; hands: HandRecord[]; speed: number; frameMs: number }
  | { type: "done"; id: number; hands: HandRecord[]; stats: VisionStats }
  | { type: "error"; id: number; message: string };
