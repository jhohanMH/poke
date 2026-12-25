import { RANKS, type Card } from "@/shared/cards";
import { comboIndex, COMBO_A, COMBO_B } from "@/worker/equity";

/** Las 169 manos iniciales en una matriz 13x13 (A arriba): diagonal parejas, arriba-derecha suited. */
export const handClass = (a: Card, b: Card): number => {
  const hi = 12 - Math.max(a >> 2, b >> 2);
  const lo = 12 - Math.min(a >> 2, b >> 2);
  return (a & 3) === (b & 3) ? hi * 13 + lo : lo * 13 + hi;
};

export const className = (index: number): string => {
  const row = Math.floor(index / 13);
  const col = index % 13;
  const r = (i: number) => RANKS[12 - i];
  return row === col ? r(row) + r(row) : row < col ? `${r(row)}${r(col)}s` : `${r(col)}${r(row)}o`;
};

export const CLASS_NAMES: readonly string[] = Array.from({ length: 169 }, (_, i) => className(i));

export const CLASS_OF_COMBO = Uint8Array.from({ length: 1326 }, (_, i) => handClass(COMBO_A[i], COMBO_B[i]));

/** Combinaciones de cada clase: 6 parejas, 4 suited, 12 offsuit. */
export const CLASS_COMBOS = new Uint8Array(169);
for (const c of CLASS_OF_COMBO) CLASS_COMBOS[c]++;

export function expandClasses(weights: ArrayLike<number>): Float32Array {
  return Float32Array.from(CLASS_OF_COMBO, (c) => weights[c]);
}

/** Porcentaje (0..1) de las 1326 manos que cubre un rango por clases. */
export function coverage(weights: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < 169; i++) sum += weights[i] * CLASS_COMBOS[i];
  return sum / 1326;
}

export { comboIndex };
