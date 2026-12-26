import type { Card } from "@/shared/cards";
import type { Decision } from "@/solver/situation";
import { COMBO_A, COMBO_B } from "@/worker/equity";
import { ASSUMPTIONS } from "./assumptions";
import { Runouts, toHands, type Pair } from "./matchup";
import { calibrate, type NodePolicy } from "./policy";

/** Parte del rango rival que sigue ante una apuesta de dos tercios si quien apuesta no regala nada. */
const CONTINUES = 0.6;

/**
 * Cómo juega una decisión alguien que sigue la solución, en la forma que entienden las tendencias:
 * sirve de referencia para saber si un rival hace algo más o menos de lo normal, y para que el rival de
 * práctica juegue. `weights` son los rangos al llegar, por combinación.
 */
export function policyOf(d: Decision, board: readonly Card[], weights: Pair<ArrayLike<number>>): NodePolicy & { reach: Float64Array } {
  const n = d.id.length;
  const k = d.moves.length;
  const reach = Float64Array.from(d.id, (id) => weights[d.player][id]);
  const total = reach.reduce((s, x) => s + x, 0);
  const odds = new Float64Array(k * n);
  for (let m = 0; m < k; m++) {
    const share = total > 0 ? reach.reduce((s, x, i) => s + x * d.play[m][i], 0) / total : 1 / k;
    for (let i = 0; i < n; i++) odds[m * n + i] = (1 - ASSUMPTIONS.slip) * d.play[m][i] + ASSUMPTIONS.slip * Math.max(share, 1e-4);
  }
  const strong = d.moves.some((m) => m.kind === "bet") ? strongHands(d, board, weights) : new Uint8Array(n);
  const policy: NodePolicy = { moves: d.moves, odds, n, strong };
  if (total > 0) policy.shift = calibrate(policy, reach);
  return { ...policy, reach };
}

/** Manos que ganan a más de la mitad de lo que las pagaría: apostarlas es apostar por valor. */
function strongHands(d: Decision, board: readonly Card[], weights: Pair<ArrayLike<number>>): Uint8Array {
  const { player: who } = d;
  const other = (1 - who) as 0 | 1;
  const hands = [toHands(weights[0], board), toHands(weights[1], board)] as const;
  const runouts = new Runouts(board, hands, board.length === 3 ? 12 : 1);
  const his = runouts.equity(other, hands[who].w);
  const top = new Float64Array(his.length);
  let left = CONTINUES * hands[other].w.reduce((s, x) => s + x, 0);
  for (const i of Uint16Array.from(his, (_, i) => i).sort((x, y) => his[y] - his[x])) {
    if (left <= 0) break;
    top[i] = Math.min(hands[other].w[i], left);
    left -= top[i];
  }
  const equity = new Map(Array.from(runouts.equity(who, top), (e, i) => [hands[who].id[i], e]));
  return Uint8Array.from(d.id, (id) => ((equity.get(id) ?? 0) >= 0.5 ? 1 : 0));
}

/** Peso de cada combinación sin las que usan unas cartas. */
export const without = (weights: ArrayLike<number>, cards: readonly Card[]) =>
  Float64Array.from({ length: 1326 }, (_, i) => (cards.includes(COMBO_A[i]) || cards.includes(COMBO_B[i]) ? 0 : weights[i]));
