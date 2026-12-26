import { parseCards, type Card } from "@/shared/cards";
import type { Thinker } from "@/solver/thinker";
import { analyseSpot } from "./analyse-spot";
import type { Move } from "./betting";
import { rangeWeights } from "./ranges";
import type { SpotInput } from "./spot";
import { stranger } from "./tendencies";

export interface StrategyBenchmark {
  /** Tiempo de un análisis completo, desde la pregunta, y distancia al equilibrio en fracción del bote. */
  river: { ms: number; exploitability: number | null };
  turn: { ms: number; exploitability: number | null; iterations: number };
}

/** Una decisión inventada de river y otra de turn, con la precisión que usa la app. */
export async function runStrategyBenchmark(thinker: Thinker): Promise<StrategyBenchmark> {
  const move = (kind: Move["kind"], to = 0): Move => ({ kind, to, allIn: false });
  const base: Omit<SpotInput, "hero" | "board" | "from" | "line"> = {
    seat: 1, pot: 12, stack: 94, beliefs: stranger(),
    ranges: [rangeWeights({ kind: "band", from: 0.06, to: 0.4 }), rangeWeights({ kind: "band", from: 0, to: 0.35 })],
  };
  const measure = async (hero: string, board: string, from: number, line: Move[][]) => {
    const start = performance.now();
    const { analysis } = await analyseSpot({ ...base, hero: parseCards(hero) as [Card, Card], board: parseCards(board), from, line }, thinker);
    const last = analysis.stats[analysis.stats.length - 1];
    return { ms: Math.round(performance.now() - start), exploitability: last.error, iterations: last.iterations };
  };
  // La primera pregunta paga el arranque de los workers: no se cuenta en ninguna de las dos.
  await measure("Kd 10s", "Kh 9d 4s 7c 3d", 5, [[move("bet", 8)]]);
  const river = await measure("Kd 10s", "Kh 9d 4s 7c 2h", 5, [[move("bet", 8)]]);
  return { river: { ms: river.ms, exploitability: river.exploitability }, turn: await measure("Ah Qh", "Kh 9h 4s 7c", 4, [[move("check")]]) };
}
