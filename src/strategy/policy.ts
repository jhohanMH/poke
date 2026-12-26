import type { Move } from "./betting";

/**
 * Tendencias del rival, en logit: 0 = juega como la referencia; positivo = lo hace más. Sumar 1
 * convierte una frecuencia del 50 % en un 73 %.
 */
export interface Tilt {
  /** Se retira ante una apuesta. */
  fold: number;
  /** Sube ante una apuesta. */
  raise: number;
  /** Apuesta sin mano. */
  bluff: number;
  /** Apuesta con mano. */
  value: number;
}
export const NEUTRAL: Tilt = { fold: 0, raise: 0, bluff: 0, value: 0 };

/** Cómo actúa un jugador en un nodo. */
export interface NodePolicy {
  moves: readonly Move[];
  /** Peso relativo de cada opción, movimiento × mano. Dentro de una mano solo importa la proporción. */
  odds: Float64Array;
  n: number;
  /** Manos que apuestan por valor: ganan a más de la mitad de lo que las pagaría. */
  strong: Uint8Array;
}

/** Lo que multiplica cada tendencia a cada movimiento, para manos sin valor y con valor. */
export function multipliers(moves: readonly Move[], tilt: Tilt): [Float64Array, Float64Array] {
  const of = (strong: boolean) =>
    Float64Array.from(moves, (m) =>
      Math.exp(m.kind === "fold" ? tilt.fold : m.kind === "raise" ? tilt.raise : m.kind === "bet" ? (strong ? tilt.value : tilt.bluff) : 0),
    );
  return [of(false), of(true)];
}

/** Probabilidad de cada movimiento por mano, inclinada por la lectura del rival. */
export function act({ moves, odds, n, strong }: NodePolicy, tilt: Tilt, out: Float64Array[]) {
  const k = moves.length;
  const times = multipliers(moves, tilt);
  for (let i = 0; i < n; i++) {
    const t = times[strong[i]];
    let sum = 0;
    for (let m = 0; m < k; m++) sum += out[m][i] = odds[m * n + i] * t[m];
    for (let m = 0; m < k; m++) out[m][i] /= sum;
  }
}

export const logistic = (x: number) => 1 / (1 + Math.exp(-x));
export const logit = (p: number) => Math.log(p / (1 - p));
