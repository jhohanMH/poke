import { percentiles } from "@/shared/stats";
import { computeEquity } from "./equity";
import { TABLES_MS } from "./evaluator";
import type { EngineBenchmark } from "./protocol";

/** Las mismas tareas de docs/engine.md, para comparar el móvil con el servidor. */
export function runBenchmark(): EngineBenchmark {
  const hero = [51, 46] as const;
  const flop = [0, 21, 34];
  const measure = (times: number, run: () => unknown) => {
    for (let i = 0; i < 3; i++) run();
    const samples = Array.from({ length: times }, () => {
      const start = performance.now();
      run();
      return performance.now() - start;
    });
    return percentiles(samples)!;
  };
  const sampled = (rivals: number) => () =>
    computeEquity({ hero, board: [], villains: Array<null>(rivals).fill(null), minSamples: 10_000, maxSamples: 10_000 });
  return {
    tablesMs: Math.round(TABLES_MS * 10) / 10,
    mc10k: measure(60, sampled(1)),
    mc10k8Rivals: measure(30, sampled(8)),
    exactFlop: measure(15, () => computeEquity({ hero, board: flop, villains: [null] })),
    exactRiver: measure(60, () => computeEquity({ hero, board: [...flop, 9, 14], villains: [null] })),
  };
}
