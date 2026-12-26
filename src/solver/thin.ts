import { rankOf, suitOf } from "@/shared/cards";
import { COMBO_A, COMBO_B } from "@/worker/equity";
import type { Situation } from "./situation";

/**
 * Para una primera respuesta no hace falta cada mano: con un 9 y un as de distinto palo, en una mesa sin
 * color a la vista, las doce combinaciones se juegan igual. Se queda una por grupo, con el peso de todas.
 *
 * El trabajo crece con el cuadrado de las manos, así que un rango ancho pasa de tardar varios segundos a
 * caber en uno. Lo que se pierde son los bloqueadores de las demás manos; los de la mía se conservan, porque
 * antes de agrupar se quitan las del rival que mis cartas hacen imposibles.
 */
export interface Thin {
  ranges: [Float32Array, Float32Array];
  /** Por jugador, la mano que representa a cada combinación; -1 si no está en el rango. */
  reps: [Int16Array, Int16Array];
}

/** Dos manos del mismo grupo tienen los mismos valores y las mismas opciones de color. */
function group(c: number, suits: readonly number[], left: number): number {
  const [a, b] = [COMBO_A[c], COMBO_B[c]];
  const [hi, lo] = rankOf(a) >= rankOf(b) ? [a, b] : [b, a];
  const ranks = (rankOf(hi) * 13 + rankOf(lo)) * 64;
  if (suitOf(a) === suitOf(b)) {
    // Dos cartas del palo cuentan si aún pueden llegar a cinco.
    const n = suits[suitOf(a)] + 2;
    return ranks + (n + left >= 5 ? n : 0);
  }
  // Una sola, si ya hay cuatro: antes de eso harían falta dos cartas seguidas del mismo palo.
  const four = [hi, lo].map((x) => (suits[suitOf(x)] >= 3 ? suits[suitOf(x)] : 0));
  if (rankOf(a) === rankOf(b)) four.sort((x, y) => y - x);
  return ranks + 8 + 6 * four[0] + four[1];
}

export function thin({ board, ranges }: Pick<Situation, "board" | "ranges">, seat: 0 | 1, hero: number): Thin {
  const suits = [0, 0, 0, 0];
  for (const c of board) suits[suitOf(c)]++;
  const [h1, h2] = [COMBO_A[hero], COMBO_B[hero]];
  const out: Thin = { ranges: [new Float32Array(1326), new Float32Array(1326)], reps: [new Int16Array(1326).fill(-1), new Int16Array(1326).fill(-1)] };
  for (const p of [0, 1] as const) {
    const groups = new Map<number, number[]>();
    for (let c = 0; c < 1326; c++) {
      const [a, b] = [COMBO_A[c], COMBO_B[c]];
      if (!(ranges[p][c] > 0) || board.includes(a) || board.includes(b)) continue;
      if (p !== seat && (a === h1 || a === h2 || b === h1 || b === h2)) continue;
      const key = p === seat && c === hero ? -1 : group(c, suits, 5 - board.length);
      const list = groups.get(key);
      if (list) list.push(c);
      else groups.set(key, [c]);
    }
    for (const [key, list] of groups) {
      // Una cualquiera, pero no siempre la primera: así no se repiten las mismas cartas en todos los grupos.
      const rep = list[(((key + 1) * 2654435761) >>> 16) % list.length];
      let sum = 0;
      for (const c of list) {
        sum += ranges[p][c];
        out.reps[p][c] = rep;
      }
      out.ranges[p][rep] = sum;
    }
  }
  return out;
}
