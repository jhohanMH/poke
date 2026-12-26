import type { Card } from "@/shared/cards";
import { icm } from "./icm";
import type { Move } from "./betting";
import type { Pair } from "./matchup";
import type { Beliefs } from "./tendencies";

/** Una decisión mano a mano después del flop, con todo lo que se sabe de cómo se llegó a ella. */
export interface SpotInput {
  hero: readonly [Card, Card];
  /** 0 si actúo primero en cada calle, 1 si actúo después. */
  seat: 0 | 1;
  /** 3 a 5 cartas comunes. */
  board: readonly Card[];
  /** Cartas comunes que había cuando valían los rangos, el bote y el stack de partida. */
  from: number;
  /** Peso de cada combinación para [quien actúa primero, quien actúa después]. */
  ranges: Pair<ArrayLike<number>>;
  pot: number;
  /** Stack efectivo al empezar esa calle. */
  stack: number;
  /** Quien apostó o subió por última vez antes de esa calle, si alguien lo hizo. */
  initiative?: 0 | 1 | null;
  /** Acciones por calle desde `from`. La última lista termina cuando me toca. */
  line: readonly (readonly Move[])[];
  beliefs: Beliefs;
  tournament?: Tournament;
}

export interface Tournament {
  /** Fichas que quedan detrás al empezar la calle de partida: yo, el rival y los demás. */
  stacks: readonly number[];
  /** Premios por repartir, del primero al último. */
  prizes: readonly number[];
}

/** Valor de ganar o perder unas fichas. */
export type Utility = (net: number) => number;
export const CHIPS: Utility = (net) => net;

/** Valor para mí, en premio esperado, de ganar o perder fichas desde ese punto. */
export function prizeUtility({ stacks, prizes }: Tournament, pot: number): Utility {
  const [me, villain, ...others] = stacks;
  const known = new Map<number, number>();
  return (net) => {
    const key = Math.round(net * 1000);
    let v = known.get(key);
    if (v === undefined) known.set(key, (v = icm([Math.max(0, me + net), Math.max(0, villain + pot - net), ...others], prizes)[0]));
    return v;
  };
}
