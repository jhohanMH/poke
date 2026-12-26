import { CLASS_COMBOS } from "./hand-index";

/**
 * Tablas preflop de 8 jugadores calculadas aquí por `scripts/make-preflop.mts`: un juego preflop completo
 * resuelto con CFR, en el que cada bote que llega al flop vale lo que miden mil quinientas soluciones
 * postflop del propio motor. No salen de ninguna tabla ajena. Supuestos y error, en docs/preflop.md.
 */
export type PreflopFormat = "torneo" | "cash";
export type PreflopKind = "fold" | "call" | "raise" | "allin";
export interface PreflopMove {
  kind: PreflopKind;
  /** Total puesto en ciegas; cero al retirarse. */
  to: number;
}

/** Una decisión: qué hacer con cada una de las 169 clases. */
export interface PreflopSpot {
  player: number;
  moves: readonly PreflopMove[];
  /** Frecuencia 0..1 de cada movimiento: [movimiento][clase]. */
  play: readonly Float32Array[];
  /** Ciegas que gana de más cada movimiento respecto al primero, que es retirarse si se puede. */
  ev: readonly Float32Array[];
}

export interface PreflopTable {
  id: string;
  format: PreflopFormat;
  players: number;
  stack: number;
  ante: number;
  open: number;
  /** Ciegas por mano que más ganaría alguien cambiando solo él, dentro de este juego. */
  gain: number;
  spots: ReadonlyMap<string, PreflopSpot>;
  /** Parte de su equity que cobra cada clase en cada cruce de puestos, para resolver otras mesas. */
  shares: ReadonlyMap<string, Uint8Array>;
}

/** Con más ciegas que estas los botes grandes llegan al flop con mucho detrás, y ahí la muestra de flops pesa más. */
const DEEP = 45;
/**
 * Ciegas de diferencia por debajo de las que dos jugadas cuentan como igual de buenas: lo que se mueven las
 * tablas al recalcularlas con otros flops (docs/preflop.md). Una mesa resuelta a medida toma prestado de la
 * tabla más parecida lo que cobra cada mano después del flop, así que se le pide el doble.
 */
export const marginOf = ({ id, stack }: Pick<PreflopTable, "id" | "stack">) => (stack > DEEP ? 0.3 : 0.15) * (id === "mesa" ? 2 : 1);

/** Lo que ya ha pasado, sin contar a los que se retiran. */
export interface PreflopAct {
  player: number;
  kind: Exclude<PreflopKind, "fold">;
}
const LETTER = { call: "c", raise: "r", allin: "a" } as const;
export const spotKey = (player: number, line: readonly PreflopAct[]) => `${player}|${line.map((a) => a.player + LETTER[a.kind]).join(",")}`;

export interface RawTable extends Omit<PreflopTable, "spots" | "shares" | "format"> {
  format: string;
  shares: Record<string, string>;
  spots: Record<string, { moves: string[]; data: string }>;
}
const bytes = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

export function unpack(raw: RawTable): PreflopTable {
  const spots = new Map<string, PreflopSpot>();
  for (const [key, { moves, data }] of Object.entries(raw.spots)) {
    const all = bytes(data);
    const size = moves.length * 169;
    const ev = new Int16Array(all.buffer, 0, size);
    const often = all.subarray(2 * size);
    const list = moves.map((m): PreflopMove => {
      const [kind, to] = m.split(":");
      return { kind: kind as PreflopKind, to: Number(to ?? 0) };
    });
    // Los restos de la exploración del cálculo no son una recomendación.
    const play = list.map((_, m) => Float32Array.from(often.subarray(m * 169, (m + 1) * 169), (x) => (x < 4 ? 0 : x)));
    for (let c = 0; c < 169; c++) {
      const sum = play.reduce((s, p) => s + p[c], 0) || 1;
      for (const p of play) p[c] /= sum;
    }
    spots.set(key, { player: Number(key.split("|")[0]), moves: list, play, ev: list.map((_, m) => Float32Array.from(ev.subarray(m * 169, (m + 1) * 169), (x) => x / 100)) });
  }
  return { ...raw, format: raw.format as PreflopFormat, spots, shares: new Map(Object.entries(raw.shares).map(([k, v]) => [k, bytes(v)])) };
}

/** Parte de las manos con las que llega a la decisión que hace cada movimiento. `weights`, si no llega con todas. */
export function shareOf(play: Float32Array, weights?: ArrayLike<number>): number {
  let [sum, all] = [0, 0];
  for (let c = 0; c < 169; c++) {
    const w = CLASS_COMBOS[c] * (weights ? weights[c] : 1);
    sum += w * play[c];
    all += w;
  }
  return all > 0 ? sum / all : 0;
}

/** Peso de cada clase en el rango de `player` tras una línea: el producto de lo que hizo en cada decisión. */
export function rangeAfter(table: PreflopTable, player: number, line: readonly PreflopAct[]): Float32Array | null {
  const out = new Float32Array(169).fill(1);
  let acted = false;
  for (const [i, act] of line.entries()) {
    if (act.player !== player) continue;
    const spot = table.spots.get(spotKey(player, line.slice(0, i)));
    const m = spot?.moves.findIndex((x) => x.kind === act.kind) ?? -1;
    if (!spot || m < 0) return null;
    for (let c = 0; c < 169; c++) out[c] *= spot.play[m][c];
    acted = true;
  }
  return acted ? out : null;
}

/** Parte de las manos que llegan a una decisión por debajo de la que una jugada va sin cifra. */
const USED = 0.01;
/**
 * De qué movimientos se puede dar el EV. Si casi nadie hace algo en ese puesto, tampoco está definido cómo
 * contestan los demás, y el número que sale del cálculo no significa nada. Retirarse, o pasar, vale cero siempre.
 * Ante una cuarta apuesta con mucho detrás no hay ninguna cifra: al repetir el cálculo se mueven 0,7 ciegas.
 */
export function trusted(table: PreflopTable, seat: number, line: readonly PreflopAct[]): boolean[] {
  const spot = table.spots.get(spotKey(seat, line));
  const from = rangeAfter(table, seat, line) ?? undefined;
  const loose = table.stack > DEEP && line.length > 2;
  return spot ? spot.moves.map((_, m) => !loose && (m === 0 || shareOf(spot.play[m], from) >= USED)) : [];
}
/** El movimiento que más gana con una mano, entre los que tienen cifra; si no la tiene ninguno, el que más se usa. */
export function bestMove(spot: PreflopSpot, sure: readonly boolean[], c: number): number {
  const firm = sure.includes(true);
  const rows = firm ? spot.ev : spot.play;
  return rows.reduce((b, row, m) => ((!firm || sure[m]) && row[c] > rows[b][c] ? m : b), 0);
}

/** Cómo llegan dos jugadores al flop después de una línea que termina pagando. */
export interface Arrival {
  /** Quien actúa primero después del flop y quien actúa después. */
  seats: readonly [number, number];
  ranges: readonly [Float32Array, Float32Array];
  pot: number;
  /** Stack efectivo que queda detrás. */
  stack: number;
  /** Lugar que ocupa quien subió por última vez; null si nadie subió. */
  initiative: 0 | 1 | null;
}

/** Orden de actuación después del flop: primero las ciegas y al final el botón. Entre dos, el botón es la ciega pequeña. */
export const postflopOrder = (p: number, n: number) => (n === 2 ? 1 - p : (p + 2) % n);

/** null si la línea no acaba con dos en el flop y fichas detrás, o si la tabla no la recoge. */
export function arrive(table: PreflopTable, line: readonly PreflopAct[]): Arrival | null {
  const n = table.players;
  const put = new Map<number, number>([[n - 2, 0.5], [n - 1, 1]]);
  const into = new Set<number>();
  for (const [i, act] of line.entries()) {
    const move = table.spots.get(spotKey(act.player, line.slice(0, i)))?.moves.find((m) => m.kind === act.kind);
    if (!move) return null;
    put.set(act.player, move.to);
    into.add(act.player);
  }
  // En un bote sin subir, la ciega grande pasa: eso no se escribe como una acción.
  const last = line[line.length - 1];
  if (line.length === 1 && last.kind === "call") into.add(n - 1);
  else if (last?.kind !== "call") return null;
  if (into.size !== 2) return null;
  const seats = [...into].sort((a, b) => postflopOrder(a, n) - postflopOrder(b, n)) as [number, number];
  const top = Math.max(...seats.map((p) => put.get(p)!));
  const stack = table.stack - table.ante - top;
  if (!(stack > 0.01)) return null;
  const raiser = line.findLast((a) => a.kind !== "call")?.player;
  const range = (p: number) => {
    if (line.some((a) => a.player === p)) return rangeAfter(table, p, line);
    // La ciega grande que pasa tras el pago de la pequeña.
    const spot = table.spots.get(spotKey(p, line));
    return spot ? Float32Array.from(spot.play[spot.moves.findIndex((m) => m.kind === "call")]) : null;
  };
  const ranges = seats.map(range);
  if (!ranges[0] || !ranges[1]) return null;
  return {
    seats, ranges: [ranges[0], ranges[1]], stack, pot: table.ante * n + [...put].reduce((s, [p, x]) => s + (seats.includes(p) ? top : x), 0),
    initiative: raiser === undefined ? null : raiser === seats[0] ? 0 : 1,
  };
}

const SEATS = ["UTG", "UTG+1", "LJ", "HJ", "CO", "Botón", "Ciega pequeña", "Ciega grande"] as const;
/** Nombre del puesto `p` de `n`, contando desde las ciegas hacia atrás. */
export const seatName = (p: number, n = 8): string => (n === 9 && p < 1 ? "UTG" : n === 9 && p === 1 ? "UTG+1" : n === 9 && p === 2 ? "UTG+2" : SEATS[8 - n + p]);
