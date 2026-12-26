import type { Card } from "@/shared/cards";
import type { Move } from "@/strategy/betting";
import { MENUS, menusFrom } from "./menus";
import type { Situation } from "./situation";

export interface Effort {
  iterations: number;
  /** Resolver dos veces, para ver qué cifras no aguantan. */
  stress: boolean;
}

/** Vueltas para poder enseñar cifras, y las que bastan para releer una calle ya jugada. */
const FIGURES = { 3: 250, 4: 400, 5: 1600 } as const;
const REREAD = { 3: 60, 4: 80, 5: 100 } as const;

/**
 * El esfuerzo con el que se han medido los errores que admite `verdict.ts`. En el river, donde no quedan
 * cartas que promediar, es donde una misma mano puede valer distinto en dos soluciones igual de buenas.
 */
export function effortFor({ board }: Situation, past = false): Effort {
  const street = board.length as 3 | 4 | 5;
  return past ? { iterations: REREAD[street], stress: false } : { iterations: FIGURES[street], stress: street === 5 };
}

/** En un flop: rivers que se recorren por cada turn y grupos de manos en el river. */
const FLOP = { rivers: 16, buckets: 128 } as const;

export interface Ask {
  board: readonly Card[];
  ranges: readonly [ArrayLike<number>, ArrayLike<number>];
  pot: number;
  stack: number;
  /** Lo ya jugado en la calle. Si termina cuando me toca, mi decisión se estudia con más tamaños. */
  observed: readonly Move[];
  /** Quien apostó por última vez en la calle anterior, o antes del flop. */
  initiative: 0 | 1 | null;
  /** Solo para releer una calle ya jugada: no hace falta estudiar más tamaños. */
  past?: boolean;
}

/** Una pregunta de la app, con los tamaños y el esfuerzo con los que se ha medido su error. */
export function situationFor({ board, ranges, pot, stack, observed, initiative, past = false }: Ask): Situation {
  const street = board.length as 3 | 4 | 5;
  return {
    board, ranges, pot, stack, observed, initiative, menus: menusFrom(street),
    focus: past ? undefined : MENUS[street].focus,
    ...(street === 3 ? FLOP : {}),
  };
}
