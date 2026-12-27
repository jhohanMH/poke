import { short, type Detail, type SpotKind } from "@/leaks/record";
import type { MoveKind } from "@/strategy/betting";
import type { RangeSpec } from "@/strategy/ranges";
import { HERO, type TableHand } from "@/vision/table-line";
import { handClass } from "./hand-index";
import { nearest, type PreflopId } from "./preflop-data";
import type { PreflopAsk } from "./preflop-solver";
import { bestMove, rangeAfter, seatName, spotKey, trusted, type PreflopAct, type PreflopKind, type PreflopTable } from "./preflop-tables";

/** Cuánto pueden diferir el stack y los tamaños de los de la tabla para que la comparación valga. */
const NEAR = { stack: 1.35, size: 1.3 } as const;
const close = (a: number, b: number, top: number) => Math.max(a / b, b / a) <= top;

/** Puesto en las tablas de 8, contando desde el botón hacia atrás: en una de nueve, el primero es el -1. Entre dos no hay tabla. */
export function tableSeat({ players }: TableHand, seat: number): number | null {
  const p = players.find((x) => x.seat === seat);
  if (!p || players.length < 3) return null;
  return positionAt(p.place, players.length);
}

export function positionAt(place: number, count: number) {
  return place < 3 ? 5 + place : 5 - (count - place);
}

/** Una decisión mía antes del flop: lo que ya había pasado y lo que hice. Los puestos, como en las tablas de 8. */
export interface PreflopPlayed {
  seat: number;
  line: PreflopAct[];
  /** Lo que lleva puesto cada uno de la línea, en ciegas. */
  sizes: number[];
  did: PreflopKind;
  to: number;
}

const kindOf = (kind: MoveKind, allIn: boolean): PreflopKind => (kind === "check" || kind === "call" ? "call" : kind === "fold" ? "fold" : allIn ? "allin" : "raise");

/** Mis decisiones preflop, con la línea escrita como en las tablas. */
export function preflopPlayed(t: TableHand): PreflopPlayed[] {
  const { line, sizes } = lineOf(t);
  const out: PreflopPlayed[] = [];
  let seen = 0;
  for (const a of t.actions) {
    if (a.street !== 0) break;
    const seat = tableSeat(t, a.seat);
    if (seat === null) return [];
    const kind = kindOf(a.kind, a.allIn);
    if (a.seat === HERO) out.push({ seat, line: line.slice(0, seen), sizes: sizes.slice(0, seen), did: kind, to: a.to / t.blind });
    // La ciega grande que pasa tras un pago no añade nada a la línea.
    if (kind !== "fold" && a.kind !== "check") seen++;
  }
  return out;
}

/** Mesas de las tablas: contando desde las ciegas, el primero en hablar de una de seis es el tercero de una de ocho. */
const shift = (table: PreflopTable, line: readonly PreflopAct[]): PreflopAct[] => line.map((a) => ({ ...a, player: a.player - 8 + table.players }));
/** ¿Recoge la tabla esa línea, con esos importes? */
function covers(table: PreflopTable, line: readonly PreflopAct[], sizes: readonly number[]): boolean {
  const here = shift(table, line);
  return here.every((a, i) => {
    const move = table.spots.get(spotKey(a.player, here.slice(0, i)))?.moves.find((m) => m.kind === a.kind);
    return move !== undefined && close(move.to, sizes[i], NEAR.size);
  });
}

const posted = (place: number) => (place === 1 ? 0.5 : place === 2 ? 1 : 0);

/** Lo que ha pasado antes del flop, sin los que se retiran. */
function lineOf(t: TableHand): { line: PreflopAct[]; sizes: number[] } {
  const line: PreflopAct[] = [];
  const sizes: number[] = [];
  // Para mí, un all-in más grande que mi stack son mis fichas. Las de la ciega ya puesta también cuentan.
  const mine = t.players.find((p) => p.seat === HERO);
  const top = mine?.stack ? mine.stack / t.blind + posted(mine.place) : Infinity;
  for (const a of t.actions) {
    if (a.street !== 0) break;
    const player = tableSeat(t, a.seat);
    if (player === null || a.kind === "fold" || a.kind === "check") continue;
    line.push({ player, kind: kindOf(a.kind, a.allIn) as PreflopAct["kind"] });
    sizes.push(Math.min(top, a.to / t.blind));
  }
  return { line, sizes };
}

/** La mesa de verdad, para resolverla a medida cuando ninguna tabla se parece. null si el juego no la recoge. */
export function askFor(t: TableHand): PreflopAsk | null {
  const { line, sizes } = lineOf(t);
  const first = line.findIndex((a) => a.kind === "raise");
  // Nadie más que la ciega pequeña entra pagando en ese juego.
  if (t.players.length < 3 || t.players.length > 9 || first !== 0 || !(sizes[0] >= 2 && sizes[0] <= 6)) return null;
  const order = [...t.players].sort((a, b) => ((a.place + t.players.length - 3) % t.players.length) - ((b.place + t.players.length - 3) % t.players.length));
  const ante = t.ante / t.blind;
  // Las fichas se leen ya repartidas las cartas: faltan el ante y la ciega de cada uno.
  const stacks = order.map((p) => (p.stack === null ? 0 : p.stack / t.blind + ante + posted(p.place)));
  return stacks.every((s) => s > ante + 1) ? { stacks, ante, open: sizes[0] } : null;
}

/** La tabla que toca por formato y stack efectivo, o null si ninguna se parece. */
export function tableFor(t: TableHand): PreflopId | null {
  const mine = t.players.find((p) => p.seat === HERO)?.stack;
  const others = t.players.flatMap((p) => (p.seat !== HERO && p.stack !== null ? [p.stack] : []));
  if (!mine || !others.length || !(t.blind > 0)) return null;
  const stack = (Math.min(mine, Math.max(...others)) + t.ante) / t.blind;
  const best = nearest(t.ante > 0 ? "torneo" : "cash", stack);
  // Con pocos jugadores el ante suma mucho menos que en las tablas.
  const antes = (t.ante * t.players.length) / t.blind;
  return close(best.stack, stack, NEAR.stack) && (t.ante === 0 || antes >= 0.6) ? best.id : null;
}

export function kindOfSpot({ seat, line }: Pick<PreflopPlayed, "seat" | "line">): SpotKind {
  if (!line.length) return "pre-open";
  if (line.some((a) => a.player === seat)) return "pre-3bet";
  if (line.length > 1) return "pre-squeeze";
  return seat >= 6 ? "pre-blinds" : "pre-cold";
}

export interface PreflopVerdict {
  spot: SpotKind;
  /** Ciegas que cuesta frente a lo mejor; null si la tabla no recoge esa situación o casi nadie hace eso en ella. */
  lost: number | null;
  did: MoveKind;
  best: MoveKind | null;
  /** Las opciones de la tabla con lo que vale cada una; falta si la tabla no recoge lo que pasó. */
  detail?: Omit<Detail, "story">;
}
const asMove = (kind: PreflopKind, check: boolean): MoveKind => (kind === "allin" ? "raise" : kind === "call" && check ? "check" : kind);

/** Compara lo que hice con lo que dice la tabla. */
export function judgePreflop(table: PreflopTable, played: PreflopPlayed, hand: readonly [number, number], margin: number): PreflopVerdict {
  const { seat, line, sizes, did, to } = played;
  const check = line.length === 1 && line[0].kind === "call";
  const base = { spot: kindOfSpot(played), did: asMove(did, check) };
  const [me, here] = [seat - 8 + table.players, shift(table, line)];
  const spot = table.spots.get(spotKey(me, here));
  const same = covers(table, line, sizes);
  const c = handClass(hand[0], hand[1]);
  // Un all-in que la tabla no tiene, con pocas ciegas, es su subida; y al revés.
  const k = spot?.moves.findIndex((m) => m.kind === did || ((did === "raise" || did === "allin") && (m.kind === "raise" || m.kind === "allin") && close(m.to, to, NEAR.size))) ?? -1;
  if (!spot || !same || k < 0 || (did === "raise" && !close(spot.moves[k].to, to, 1.6))) return { ...base, lost: null, best: null };
  const sure = trusted(table, me, here);
  const best = bestMove(spot, sure, c);
  const cost = spot.ev[best][c] - spot.ev[k][c];
  // Lo que cada uno lleva puesto: las ciegas y, encima, lo de la línea.
  const put = new Map([[6, 0.5], [7, 1]]);
  line.forEach((a, i) => put.set(a.player, sizes[i]));
  const chips = [...put.values()];
  const move = (kind: PreflopKind, size: number) => ({ kind: asMove(kind, check), to: short(size), allIn: kind === "allin" });
  const detail: Omit<Detail, "story"> = {
    pot: short(table.ante * table.players + chips.reduce((s, x) => s + x, 0)), toCall: short(Math.max(...chips) - (put.get(seat) ?? 0)), margin, best, did: k, played: move(did, to),
    options: spot.moves.map((m, i) => ({ move: move(m.kind, m.to), ev: sure[i] ? short(spot.ev[i][c]) : null })),
  };
  return { ...base, best: asMove(spot.moves[best].kind, check), lost: !sure[k] ? null : cost > margin ? cost : 0, detail };
}

/** Con qué rangos llegan dos asientos al flop según la tabla, si recoge esa línea. */
export function tableRanges(table: PreflopTable, t: TableHand, seats: readonly [number, number]): readonly [RangeSpec, RangeSpec] | null {
  const { line, sizes } = lineOf(t);
  if (!covers(table, line, sizes)) return null;
  const here = shift(table, line);
  const big = table.players - 1;
  const specs = seats.map((seat): RangeSpec | null => {
    const eight = tableSeat(t, seat);
    if (eight === null) return null;
    const p = eight - 8 + table.players;
    const limped = here.length === 1 && here[0].kind === "call" && p === big;
    const spot = limped ? table.spots.get(spotKey(big, here)) : undefined;
    const weights = limped ? spot?.play[spot.moves.findIndex((m) => m.kind === "call")] : rangeAfter(table, p, here);
    const from = table.id === "mesa" ? "mesa resuelta a medida" : `tabla de ${table.format} a ${table.stack}`;
    return weights && weights.some((x) => x > 0.02) ? { kind: "table", weights, name: `${seatName(p, table.players)}, ${from}` } : null;
  });
  return specs[0] && specs[1] ? [specs[0], specs[1]] : null;
}

/** Una mesa preflop con la que juzgar una mano, y si hubo que resolverla a medida. */
export interface HandTable {
  table: PreflopTable;
  custom: boolean;
}

/**
 * La tabla guardada si recoge lo que pasó. Si no, por una subida de cinco ciegas o un stack intermedio, se
 * resuelve esa misma mesa; y si el juego no la recoge, por ejemplo porque alguien entró pagando, ninguna.
 */
export async function tableOf(t: TableHand, load: (id: PreflopId) => Promise<PreflopTable>, solve: (ask: PreflopAsk) => Promise<PreflopTable>): Promise<HandTable | null> {
  const { line, sizes } = lineOf(t);
  const id = tableFor(t);
  const saved = id && (await load(id));
  if (saved && covers(saved, line, sizes)) return { table: saved, custom: false };
  const ask = askFor(t);
  if (ask) return { table: await solve(ask), custom: true };
  // Puede que la tabla recoja al menos mis primeras decisiones.
  return saved ? { table: saved, custom: false } : null;
}
