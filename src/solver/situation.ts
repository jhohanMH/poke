import type { Thin } from "./thin";
import type { Card } from "@/shared/cards";
import type { Move, MoveKind, StreetMenu } from "@/strategy/betting";

/** Una calle mano a mano que hay que resolver, desde que se reparte hasta el final de la mano. */
export interface Situation {
  /** 3 a 5 cartas comunes. */
  board: readonly Card[];
  /** Peso de cada combinación para [quien actúa primero, quien actúa después]. */
  ranges: readonly [ArrayLike<number>, ArrayLike<number>];
  pot: number;
  /** Stack efectivo al empezar la calle. */
  stack: number;
  /** Tamaños de esta calle y de las siguientes, por jugador. */
  menus: readonly (readonly [Menu, Menu])[];
  /** Lo ya jugado en la calle: sus importes exactos entran en el árbol. */
  observed?: readonly Move[];
  /** Tamaños de la decisión que sigue a lo ya jugado. */
  focus?: Menu;
  /** Quien apostó por última vez en la calle anterior. */
  initiative?: 0 | 1 | null;
  /** En un flop, rivers que se recorren por cada turn (0, todos) y grupos de manos en el river (0, ninguno). */
  rivers?: number;
  buckets?: number;
  /** Cambia qué rivers entran en la muestra. */
  seed?: number;
  /** Sin el temblor inicial que elige entre equilibrios igual de buenos: con varios, lleva a otro. */
  calm?: boolean;
}

export interface Menu extends StreetMenu {
  /** Apuestas de quien actúa primero contra quien llevaba la iniciativa. Sin esto usa `bets`. */
  donks?: readonly number[];
}

/** Una decisión resuelta, con una columna por mano y una tabla por movimiento. */
export interface Decision {
  player: 0 | 1;
  moves: readonly Move[];
  /** Nodo al que lleva cada movimiento; solo los que son otra decisión aparecen en la solución. */
  next: readonly number[];
  /** Combinación 0..1325 de cada mano. */
  id: Uint16Array;
  /** Peso con el que llega cada mano de quien decide, y peso rival compatible con ella. */
  reach: Float32Array;
  against: Float32Array;
  /** Frecuencia de cada movimiento. */
  play: readonly Float32Array[];
  /** Fichas que espera ganar con cada movimiento, contando desde el principio de la calle. */
  ev: readonly Float32Array[];
  /** Fichas que ese EV aún puede bailar, según lo que cambia al final del cálculo y entre dos formas de medirlo. */
  doubt: readonly Float32Array[];
  /** Fichas que cambia en una segunda resolución con los rangos algo movidos. Cero si no se ha hecho. */
  sway: readonly Float32Array[];
}

export interface Solution {
  situation: Situation;
  decisions: ReadonlyMap<number, Decision>;
  /** Lo que ganaría de media, en fracción del bote, quien conociera la estrategia del otro. */
  error: number;
  iterations: number;
  /** Una primera respuesta: vale para elegir la jugada, no para dar cifras. */
  rough: boolean;
  /** Si se agruparon manos (`thin.ts`): para quién se hizo y qué mano representa a cada una. */
  thin: { hero: number; reps: Thin["reps"] } | null;
  /** No dio tiempo a todas las vueltas previstas: no hay cifras. */
  cut: boolean;
  /** Se ha resuelto dos veces para ver qué cifras aguantan. */
  stress: boolean;
  ms: number;
}

const KINDS: readonly MoveKind[] = ["fold", "check", "call", "bet", "raise"];

const list = (x: readonly number[]) => [x.length, ...x];
const menu = (m: Menu) => [...list(m.bets), ...(m.donks ? [1, ...list(m.donks)] : [0]), ...list(m.raises), m.maxRaises, m.shove];

/** La situación como la espera `Reader` en engine/src/wasm.rs. */
export function encode(s: Situation): Float64Array {
  const { observed = [], focus, rivers = 0, buckets = 0, seed = 0, calm = false } = s;
  const head = [
    ...list(s.board), s.pot, s.stack, s.initiative ?? -1, 0, 0, rivers, buckets, seed, Number(calm),
    ...s.menus.slice(0, 6 - s.board.length).flatMap(([a, b]) => [...menu(a), ...menu(b)]),
    observed.length, ...observed.flatMap((m) => [KINDS.indexOf(m.kind), m.to]),
    ...(focus ? [1, ...menu(focus)] : [0]),
  ];
  const out = new Float64Array(head.length + 2 * 1326);
  out.set(head);
  for (const p of [0, 1] as const) for (let i = 0; i < 1326; i++) out[head.length + 1326 * p + i] = s.ranges[p][i];
  return out;
}

/** Las decisiones tal como las escribe `report` en engine/src/wasm.rs. */
export function decode(a: Float32Array): Map<number, Decision> {
  const out = new Map<number, Decision>();
  for (let at = 0; at < a.length; ) {
    const [node, player, k, n] = a.subarray(at, at + 4);
    at += 4;
    const moves: Move[] = [];
    const next: number[] = [];
    for (let m = 0; m < k; m++, at += 4) {
      moves.push({ kind: KINDS[a[at]], to: a[at + 1], allIn: a[at + 2] > 0 });
      next.push(a[at + 3]);
    }
    const column = () => new Float32Array(n);
    const table = () => moves.map(column);
    const d = { player: player as 0 | 1, moves, next, id: new Uint16Array(n), reach: column(), against: column(), play: table(), ev: table(), doubt: table(), sway: table() };
    for (let i = 0; i < n; i++) {
      d.id[i] = a[at++];
      d.reach[i] = a[at++];
      d.against[i] = a[at++];
      for (let m = 0; m < k; m++) {
        d.play[m][i] = a[at++];
        d.ev[m][i] = a[at++];
      }
    }
    out.set(node, d);
  }
  return out;
}
