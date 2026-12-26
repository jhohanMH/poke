import type { Card } from "@/shared/cards";
import { icm } from "./icm";
import type { Move, StreetMenu } from "./betting";
import type { Pair } from "./matchup";
import type { Beliefs } from "./tendencies";
import type { Utility } from "./play-tree";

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

/** Tamaños que se estudian. Los del rival son pocos a propósito: cada uno multiplica el árbol. */
export const MENUS = {
  /** En la calle que se juega: [rival y pasado, mi decisión]. */
  3: { base: { bets: [0.5], raises: [0.75], maxRaises: 1, shove: 1 }, focus: { bets: [0.33, 0.75], raises: [0.75], maxRaises: 1, shove: 1.2 } },
  4: { base: { bets: [0.66], raises: [0.75], maxRaises: 1, shove: 1 }, focus: { bets: [0.33, 0.66, 1], raises: [0.75], maxRaises: 1, shove: 1.5 } },
  5: { base: { bets: [0.33, 0.75], raises: [0.75], maxRaises: 1, shove: 2 }, focus: { bets: [0.33, 0.5, 0.75, 1, 1.5], raises: [0.5, 1], maxRaises: 1, shove: 2.5 } },
} as const satisfies Record<number, { base: StreetMenu; focus: StreetMenu }>;

/** Calles futuras dentro de un árbol: un tamaño y sin subidas. */
export const LATER: StreetMenu = { bets: [0.66], raises: [], maxRaises: 0, shove: 1 };
