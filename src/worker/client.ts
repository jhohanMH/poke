import type { EngineBenchmark, EngineResponse } from "./protocol";

/** Único lugar que instancia el worker; el bundler exige la URL literal aquí. */
export const createEngineWorker = () =>
  new Worker(new URL("./engine.worker.ts", import.meta.url), { type: "module" });

/** Mide el motor en un worker propio para no mezclarse con la calculadora. */
export function benchmarkEngine(): Promise<EngineBenchmark> {
  const worker = createEngineWorker();
  return new Promise<EngineBenchmark>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<EngineResponse>) => {
      if (data.type === "benchmark") resolve(data.result);
    };
    worker.onerror = (e) => reject(new Error(e.message || "El motor se detuvo"));
    worker.postMessage({ type: "benchmark", id: 1 });
  }).finally(() => worker.terminate());
}
