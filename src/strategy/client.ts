import type { StrategyBenchmark } from "./benchmark";
import type { StrategyRequest, StrategyResponse } from "./protocol";

/** Único lugar que instancia el worker; el bundler exige la URL literal aquí. */
export const createStrategyWorker = () =>
  new Worker(new URL("./strategy.worker.ts", import.meta.url), { type: "module" });

/** Mide el motor de estrategia en un worker propio. */
export function benchmarkStrategy(): Promise<StrategyBenchmark> {
  const worker = createStrategyWorker();
  return new Promise<StrategyBenchmark>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<StrategyResponse>) => {
      if (data.type === "benchmark") resolve(data.result);
      else if (data.type === "error") reject(new Error(data.message));
    };
    worker.onerror = (e) => reject(new Error(e.message || "El motor de estrategia se detuvo"));
    worker.postMessage({ type: "benchmark" } satisfies StrategyRequest);
  }).finally(() => worker.terminate());
}
