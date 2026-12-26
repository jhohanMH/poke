import { parseCards, type Card } from "@/shared/cards";
import type { Thinker } from "@/solver/thinker";
import { analyseSpot } from "./analyse-spot";
import type { Move } from "./betting";
import { QUICK } from "./protocol";
import { rangeWeights } from "./ranges";
import type { SpotInput } from "./spot";
import { stranger } from "./tendencies";

/** Desde la pregunta hasta la respuesta, y las vueltas que dio tiempo a dar. */
export interface Timed {
  ms: number;
  iterations: number;
}
export interface StrategyBenchmark {
  /** Lo que tarda en saberse qué jugada es mejor, sin cifra. */
  quick: Record<"flop" | "turn" | "river", Timed>;
  /** La cuenta con cifra de ese mismo turn, y su distancia al equilibrio en fracción del bote. */
  turn: Timed & { error: number };
  /** Velocidad de cada worker frente al más rápido: en un móvil no todos los núcleos son iguales. */
  speeds: number[];
}

/** Botón contra ciega grande con 40 ciegas y rangos tan anchos como los de las tablas: el cruce que más pide. */
export async function runStrategyBenchmark(thinker: Thinker, speeds: () => number[]): Promise<StrategyBenchmark> {
  const check: Move = { kind: "check", to: 0, allIn: false };
  const base: Omit<SpotInput, "hero" | "board" | "from" | "line"> = {
    seat: 1, pot: 5.7, stack: 37.8, initiative: 1, beliefs: stranger(),
    ranges: [rangeWeights({ kind: "band", from: 0.05, to: 0.8 }), rangeWeights({ kind: "band", from: 0, to: 0.5 })],
  };
  const measure = async (board: string, pace: "rough" | "figure"): Promise<Timed & { error: number }> => {
    const cards = parseCards(board);
    const start = performance.now();
    const { analysis } = await analyseSpot({ ...base, hero: parseCards("As Kh") as [Card, Card], board: cards, from: cards.length, line: [[check]] }, thinker, pace === "rough" ? { pace, budget: QUICK } : { pace });
    const { iterations, error } = analysis.stats[analysis.stats.length - 1];
    return { ms: Math.round(performance.now() - start), iterations, error };
  };
  const quick = async (board: string): Promise<Timed> => {
    const { ms, iterations } = await measure(board, "rough");
    return { ms, iterations };
  };
  // La primera pregunta paga el arranque de los workers y aprende lo rápido que va cada uno: no se cuenta.
  await quick("Qd 7c 2s");
  const [flop, turn, river] = [await quick("Kd 8c 3s"), await quick("Kd 8c 3s 2h"), await quick("Kd 8c 3s 2h Jd")];
  return { quick: { flop, turn, river }, turn: await measure("Kd 8c 3s 2h", "figure"), speeds: speeds().map((x) => Math.round(100 * x) / 100) };
}
