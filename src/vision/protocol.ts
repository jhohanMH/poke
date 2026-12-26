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
  /** Diferencia media de color entre las dos vías, de 255. Si es grande se lee por CPU aunque sea más lenta. */
  pathDrift: number;
  waitMs: Percentiles | null;
  readMs: Percentiles | null;
  analyseMs: Percentiles | null;
  /** Una muestra por fotograma. Excluye espera del decodificador y tiempo de video. */
  readAndAnalyseMs: Percentiles | null;
  /** Espera, copia y análisis del mismo fotograma, sin render ni votación temporal. */
  processMs: Percentiles | null;
  sampleFps: number;
  holdMs: number;
  /** Huecos con carta visible: identificados y descartados por dudosos. */
  cardsRead: number;
  cardsRejected: number;
}

export type VisionResponse =
  | { type: "progress"; id: number; time: number; duration: number; hands: HandRecord[]; speed: number; frameMs: number }
  | { type: "done"; id: number; hands: HandRecord[]; stats: VisionStats }
  | { type: "error"; id: number; message: string };
