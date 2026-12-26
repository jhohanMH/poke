import { parseCombos } from "@/gto/range-parser";
import { parseCards } from "@/shared/cards";
import { COMBO_A, COMBO_B, computeEquity } from "@/worker/equity";
import { evCall, potOdds } from "@/worker/odds";
import type { Spot } from "./spots";

export interface Line {
  label: string;
  ev: number;
  foldRate?: number;
  whenCalled?: number;
}

export function solve(s: Spot) {
  const [a, b] = parseCards(s.hero);
  const hero: [number, number] = [a, b];
  const board = parseCards(s.board);
  const { model, pot } = s;
  if (parseCards(s.hero).length !== 2 || board.length < 3 || !(pot > 0)) throw new Error("Ejercicio incompleto");
  const known = new Set([...hero, ...board]);
  const range = parseCombos(model.range);
  let mass = 0, removed = 0;
  for (let i = 0; i < range.length; i++) {
    if (known.has(COMBO_A[i]) || known.has(COMBO_B[i])) {
      removed += range[i];
      range[i] = 0;
    }
    mass += range[i];
  }
  const exact = (w: Float32Array) => computeEquity({ hero, board, villains: [w] });
  const { equity, tie } = exact(range);
  const lines: Line[] = [];
  let target: number | null = null;
  if (model.kind === "defend") {
    if (!(model.bet > 0)) throw new Error("Falta el all-in");
    const facing = { pot: pot + model.bet, toCall: model.bet, effectiveStack: model.bet };
    target = potOdds(facing);
    lines.push({ label: "Retirarme", ev: 0 }, { label: "Pagar " + model.bet, ev: evCall(equity, facing) });
  } else {
    if (board.length !== 5) throw new Error("Solo se permite pasar detrás en el river");
    lines.push({ label: "Pasar", ev: equity * pot });
    for (const [amount, response] of [[pot / 3, model.small], [pot, model.large]] as const) {
      const call = parseCombos(response);
      let calling = 0;
      for (let i = 0; i < call.length; i++) {
        call[i] *= range[i];
        calling += call[i];
      }
      const foldRate = 1 - calling / mass;
      const whenCalled = calling ? exact(call).equity : 0;
      const ev = foldRate * pot + (1 - foldRate) * (whenCalled * (pot + 2 * amount) - amount);
      lines.push({ label: "Apostar " + amount, ev, foldRate, whenCalled: calling ? whenCalled : undefined });
    }
  }
  const best = Math.max(...lines.map((line) => line.ev));
  return { lines, best, equity, tie, target, mass, removed };
}
export type Analysis = ReturnType<typeof solve>;
