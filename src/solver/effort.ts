import type { Card } from "@/shared/cards";
import type { Move } from "@/strategy/betting";
import { MENUS, menusFrom } from "./menus";
import type { Situation } from "./situation";

/**
 * Con cuánto detalle se resuelve una calle: `figure`, para poder dar cifras; `rough`, para saber en poco más
 * de un segundo qué jugada es mejor; `past`, para releer una calle ya jugada, que solo pide frecuencias.
 */
export type Pace = "figure" | "rough" | "past";

export interface Effort {
  iterations: number;
  /** Resolver dos veces, para ver qué cifras no aguantan. */
  stress: boolean;
  /** La solución vale para elegir, no para dar cifras. */
  rough: boolean;
  /**
   * Agrupar las manos que se juegan igual. En el river no: ahí ya no quedan cartas que promediar, decide lo que
   * bloquea cada mano, y con todas sigue sobrando tiempo.
   */
  group: boolean;
}

/** Vueltas por calle. Las de `figure` y `rough` son las que mide `scripts/validate-ev.mts`. */
const TIMES: Readonly<Record<Pace, Readonly<Record<3 | 4 | 5, number>>>> = {
  figure: { 3: 400, 4: 600, 5: 1600 },
  rough: { 3: 60, 4: 60, 5: 300 },
  past: { 3: 60, 4: 80, 5: 100 },
};
/**
 * En un flop: rivers que se recorren por cada turn, como mucho, y grupos de manos en el river. Trece bastan para
 * todos los que no completan color; el resto se reparte entre los que sí. Con 128 grupos, un proyecto de color
 * salía siempre un 2 % del bote por encima de lo que vale; más vueltas o más rivers no lo arreglaban.
 */
const FLOP: Readonly<Record<Pace, { rivers: number; buckets: number }>> = {
  figure: { rivers: 20, buckets: 256 },
  rough: { rivers: 2, buckets: 16 },
  past: { rivers: 8, buckets: 64 },
};

/**
 * El esfuerzo con el que se han medido los errores que admite `verdict.ts`. En el river, donde no quedan
 * cartas que promediar, es donde una misma mano puede valer distinto en dos soluciones igual de buenas.
 */
export function effortFor({ board }: Situation, pace: Pace = "figure"): Effort {
  const street = board.length as 3 | 4 | 5;
  return { iterations: TIMES[pace][street], stress: pace === "figure" && street === 5, rough: pace === "rough", group: pace === "rough" && street < 5 };
}

export interface Ask {
  board: readonly Card[];
  ranges: readonly [ArrayLike<number>, ArrayLike<number>];
  pot: number;
  stack: number;
  /** Lo ya jugado en la calle. Si termina cuando me toca, mi decisión se estudia con más tamaños. */
  observed: readonly Move[];
  /** Quien apostó por última vez en la calle anterior, o antes del flop. */
  initiative: 0 | 1 | null;
  pace?: Pace;
  /** Una calle ya jugada no necesita más tamaños. */
  past?: boolean;
}

/** Una pregunta de la app, con los tamaños y el esfuerzo con los que se ha medido su error. */
export function situationFor({ board, ranges, pot, stack, observed, initiative, pace = "figure", past = pace === "past" }: Ask): Situation {
  const street = board.length as 3 | 4 | 5;
  return {
    board, ranges, pot, stack, observed, initiative, menus: menusFrom(street),
    focus: past ? undefined : MENUS[street].focus,
    ...(street === 3 ? FLOP[pace] : {}),
  };
}
