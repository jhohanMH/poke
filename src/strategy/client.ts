import type { PreflopAsk } from "@/gto/preflop-solver";
import type { PreflopTable } from "@/gto/preflop-tables";
import type { StrategyBenchmark } from "./benchmark";
import type { StrategyRequest, StrategyResponse } from "./protocol";

/** Único lugar que instancia el worker; el bundler exige la URL literal aquí. */
export const createStrategyWorker = () =>
  new Worker(new URL("./strategy.worker.ts", import.meta.url), { type: "module" });

/** Una sola pregunta en un worker propio, que se apaga al contestar. */
function once<T>(request: StrategyRequest, pick: (m: StrategyResponse) => T | undefined): Promise<T> {
  const worker = createStrategyWorker();
  return new Promise<T>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<StrategyResponse>) => {
      const found = pick(data);
      if (found !== undefined) resolve(found);
      else if (data.type === "error") reject(new Error(data.message));
    };
    worker.onerror = (e) => reject(new Error(e.message || "El motor de estrategia se detuvo"));
    worker.postMessage(request);
  }).finally(() => worker.terminate());
}

/** Mide el motor de estrategia. */
export const benchmarkStrategy = (): Promise<StrategyBenchmark> => once({ type: "benchmark" }, (m) => (m.type === "benchmark" ? m.result : undefined));

const tables = new Map<string, Promise<PreflopTable>>();
/** Resuelve una mesa preflop a medida. Se recuerda: en una mano se pregunta varias veces por la misma. */
export function solveTableOnce(table: PreflopAsk): Promise<PreflopTable> {
  const key = JSON.stringify(table);
  let found = tables.get(key);
  if (!found) {
    found = once({ type: "preflop", id: 0, table }, (m) => (m.type === "preflop" ? m.table : undefined));
    found.catch(() => tables.delete(key));
    tables.set(key, found);
  }
  return found;
}
