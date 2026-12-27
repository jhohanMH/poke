import type { HandRecord } from "./hand-tracker";
import type { VisionRequest, VisionResponse, VisionStats } from "./protocol";

export interface AnalysisProgress {
  time: number;
  duration: number;
  hands: HandRecord[];
  speed: number;
  frameMs: number;
}

export interface AnalysisJob {
  result: Promise<{ hands: HandRecord[]; stats: VisionStats }>;
  cancel: () => void;
}

export class AnalysisCancelled extends Error {}

/** Un worker por análisis: al cancelar o terminar se libera también el decodificador. */
export function analyseVideo(file: Blob, onProgress: (p: AnalysisProgress) => void): AnalysisJob {
  const worker = new Worker(new URL("./vision.worker.ts", import.meta.url), { type: "module" });
  let cancel = () => {};
  const result = new Promise<{ hands: HandRecord[]; stats: VisionStats }>((resolve, reject) => {
    cancel = () => reject(new AnalysisCancelled("Análisis detenido"));
    worker.onmessage = ({ data }: MessageEvent<VisionResponse>) => {
      if (data.type === "progress") onProgress(data);
      else if (data.type === "done") resolve(data);
      else if (data.type === "error") reject(new Error(data.message));
    };
    worker.onerror = (e) => reject(new Error(e.message || "El lector de video se detuvo"));
    worker.postMessage({ type: "analyse", id: 1, file } satisfies VisionRequest);
  }).finally(() => worker.terminate());
  return { result, cancel: () => cancel() };
}
