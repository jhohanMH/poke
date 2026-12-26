import type { Card } from "@/shared/cards";
import type { MoveKind } from "@/strategy/betting";
import { playing, type HandRecord } from "./hand-tracker";
import type { SeatReading } from "./seats";

/** Asientos en el sentido de las agujas del reloj: 0 soy yo y los demás siguen el orden del perfil. */
export const HERO = 0;
/** Yo y los puestos posibles del perfil. */
const SEATS = 10;

type Change =
  | { time: number; seat: number; kind: "stack"; value: number }
  | { time: number; seat: number; kind: "holding" | "dealer"; value: boolean }
  | { time: number; seat: number; kind: "label"; value: "green" | "red" }
  | { time: number; seat: number; kind: "shown"; value: [Card, Card] };

/** Anota solo los cambios que se leen igual en dos muestras seguidas. */
export class TableRecorder {
  readonly changes: Change[] = [];
  private readonly known = new Map<string, { text: string; candidate: string; since: number }>();

  push(time: number, seats: readonly SeatReading[]) {
    seats.forEach((s, seat) => {
      if (s.stack !== null) this.note({ time, seat, kind: "stack", value: s.stack });
      this.note({ time, seat, kind: "holding", value: s.holding });
      this.note({ time, seat, kind: "dealer", value: s.dealer });
      if (s.shown) this.note({ time, seat, kind: "shown", value: s.shown });
      // Cada etiqueta nueva cuenta, aunque sea del mismo color que la anterior.
      if (s.label) this.note({ time, seat, kind: "label", value: s.label });
      else this.known.set(`${seat}label`, { text: "", candidate: "", since: time });
    });
  }

  private note(c: Change) {
    const key = `${c.seat}${c.kind}`;
    const text = String(c.value);
    const k = this.known.get(key);
    if (!k) {
      // Unas cartas que ya estaban al empezar el video no son un reparto.
      this.known.set(key, { text: c.value === false || c.kind === "holding" ? text : "", candidate: text, since: c.time });
      return;
    }
    if (text !== k.candidate) {
      k.candidate = text;
      k.since = c.time;
    } else if (text !== k.text) {
      k.text = text;
      this.changes.push({ ...c, time: k.since });
    }
  }
}

export interface TableAction {
  /** Cartas comunes a la vista: 0, 3, 4 o 5. */
  street: number;
  seat: number;
  kind: MoveKind;
  /** Total puesto por ese asiento en la calle. */
  to: number;
  allIn: boolean;
  time: number;
  /** Deducida por el orden de turnos, no vista. */
  inferred: boolean;
}

export interface Player {
  seat: number;
  /** Puesto respecto al botón: 0 es el botón, 1 la ciega pequeña, 2 la grande… */
  place: number;
  /** Fichas al recibir las cartas, después de ciegas y antes; null si no se leyó. */
  stack: number | null;
}

/** Principio de una calle con apuestas. */
export interface StreetStart {
  street: number;
  pot: number | null;
  /** Quiénes siguen, por orden de actuación, y lo que tienen detrás. */
  players: { seat: number; stack: number | null }[];
}

export interface TableHand {
  dealer: number;
  ante: number;
  /** Ciega grande, la mayor apuesta obligada. */
  blind: number;
  players: Player[];
  actions: TableAction[];
  streets: StreetStart[];
  shown: { seat: number; cards: [Card, Card] }[];
  winners: { seat: number; amount: number }[];
  /** Lo que no encaja. Con algún problema, la línea se enseña pero no se da por buena. */
  problems: string[];
}

/** Lo que oculta el redondeo de un importe como 12.34K. */
const grain = (v: number) => (v >= 1e5 ? 100 : v >= 1e4 ? 10 : 0);
/** Margen entre que se pagan las ciegas y se ven las cartas. */
const POSTING_SECONDS = 6;
const PRIZE_SECONDS = 4;
/** Los importes de cash llevan céntimos y las restas dejan restos de coma flotante. */
const cents = (x: number) => Math.round(x * 100) / 100;

interface Chips {
  time: number;
  seat: number;
  put: number;
  left: number;
  slack: number;
}

/**
 * Reconstruye una mano a partir de los cambios de cada asiento. Las apuestas salen de lo que baja
 * cada montón, así que no dependen de leer las etiquetas. Los «pasar» se deducen del orden: si habla
 * alguien que va después, los de antes han pasado.
 */
export function reconstruct(hand: HandRecord, changes: readonly Change[], previousEnd = -Infinity, nextStart = Infinity): TableHand | null {
  const first = changes.find((c) => c.kind === "holding" && c.value === true && c.time > Math.max(previousEnd, hand.start - 4) && c.time < hand.start + 2);
  const deal = first?.time ?? hand.start;
  const from = Math.max(previousEnd, deal - POSTING_SECONDS);
  // El premio puede llegar un momento después de que desaparezcan mis cartas.
  const until = Math.min(hand.end + PRIZE_SECONDS, nextStart);
  const inside = changes.filter((c) => c.time > from && c.time <= until);

  // Quién tiene cartas y dónde está el botón.
  const holding = new Set<number>(playing(hand) ? [HERO] : []);
  for (const c of inside) if (c.kind === "holding" && c.value && c.time < deal + 6) holding.add(c.seat);
  let dealer = -1;
  for (const c of changes) {
    if (c.time > Math.min(until, deal + 12)) break;
    if (c.kind === "dealer") dealer = c.value ? c.seat : dealer === c.seat ? -1 : dealer;
  }
  if (holding.size < 2 || dealer < 0) return null;

  // Fichas de cada uno al repartir y todo lo que mueven después.
  const stacks = new Map<number, number>();
  for (const c of changes) if (c.kind === "stack" && c.time <= from) stacks.set(c.seat, c.value);
  const forced = new Map<number, number>();
  const chips: Chips[] = [];
  const winners = new Map<number, number>();
  const prize = hand.pots.reduce((m, p) => Math.max(m, p.value), 0);
  let given = 0;
  let over = Infinity;
  for (const c of inside) {
    if (c.kind !== "stack") continue;
    const before = stacks.get(c.seat);
    stacks.set(c.seat, c.value);
    if (before === undefined || !holding.has(c.seat)) continue;
    const put = cents(before - c.value);
    if (c.time < deal - 0.05) {
      if (put > 0) forced.set(c.seat, (forced.get(c.seat) ?? 0) + put);
    } else if (put > 0 && c.time < over && c.time <= hand.end + 0.3) chips.push({ time: c.time, seat: c.seat, put, left: c.value, slack: grain(before) + grain(c.value) });
    else if (put < 0) {
      // En cuanto alguien recibe fichas ya no quedan apuestas: es un premio o lo que nadie le pagó.
      over = Math.min(over, c.time);
      // Repartido el bote, lo que suba después es una recompra o alguien que se sienta.
      if (!prize || given < 0.98 * prize) winners.set(c.seat, (winners.get(c.seat) ?? 0) - put);
      given -= put;
    }
  }
  const all = [...holding];
  const paid = all.map((s) => forced.get(s) ?? 0);
  // Entre dos, los dos ponen ciega: el ante sale de que la pequeña es la mitad de la grande.
  const [less, more] = [Math.min(...paid), Math.max(...paid)];
  const ante = all.length > 2 ? less : cents(Math.max(0, 2 * less - more));
  const blinds = new Map(all.map((s, i) => [s, cents(paid[i] - ante)]));
  const blind = Math.max(...blinds.values());

  // Orden de actuación: en el sentido de las agujas del reloj desde el que sigue al botón.
  const afterDealer = (seat: number) => (seat - dealer + SEATS - 1) % SEATS;
  const order = all.sort((a, b) => afterDealer(a) - afterDealer(b));
  const big = order.findIndex((s) => blinds.get(s) === blind);

  const problems: string[] = [];
  if (!first) problems.push("La grabación no enseña el reparto");
  else if (blind <= 0) problems.push("No se vieron las ciegas");
  const atDeal = new Map<number, number>();
  for (const c of changes) if (c.kind === "stack" && c.time < deal + 0.5) atDeal.set(c.seat, c.value);

  // Algo que cruza la pantalla puede tapar unas cartas un instante: solo cuenta la última vez que desaparecen.
  const gone = new Map<number, number>();
  for (const c of inside) {
    if (c.kind !== "holding" || c.time < deal || c.time >= over || !holding.has(c.seat)) continue;
    if (c.value) gone.delete(c.seat);
    else gone.set(c.seat, c.time);
  }
  const folds = [...gone].map(([seat, time]) => ({ time, seat }));
  const shown = new Map<number, [Card, Card]>();
  for (const c of inside) if (c.kind === "shown") shown.set(c.seat, c.value);
  const cut = hand.streets.map((s) => ({ street: s.cards, time: s.time }));
  const rounds = [...(first ? [{ street: 0, from: deal, to: cut[0]?.time ?? Infinity }] : []), ...cut.map((s, i) => ({ street: s.street, from: s.time, to: cut[i + 1]?.time ?? Infinity }))];

  const left = new Map(atDeal);
  let alive = order.slice();
  const actions: TableAction[] = [];
  const streets: StreetStart[] = [];
  /** Bote según lo que ha puesto cada uno; null si no se vio el reparto. */
  let bank = first ? ante * all.length : null;
  for (const [r, round] of rounds.entries()) {
    // Con uno solo, o con todos menos uno sin fichas, ya no se apuesta.
    if (alive.length < 2 || (r > 0 && alive.filter((s) => left.get(s) !== 0).length < 2)) break;
    const preflop = round.street === 0;
    const turn = preflop && alive.length > 2 ? [...alive.slice(big + 1), ...alive.slice(0, big + 1)] : preflop ? [...alive].reverse() : alive.slice();
    const pot = potAt(hand, round, bank, chips.find((c) => c.time >= round.from)?.time ?? Infinity);
    if (!preflop) streets.push({ street: round.street, pot, players: alive.map((seat) => ({ seat, stack: left.get(seat) ?? null })) });
    const invested = new Map(turn.map((s) => [s, preflop ? blinds.get(s)! : 0]));
    let high = preflop ? blind : 0;
    const acted = new Set<number>();
    const closed = () => turn.every((s) => !alive.includes(s) || left.get(s) === 0 || (acted.has(s) && invested.get(s) === high));
    let next = 0;
    const add = (seat: number, kind: MoveKind, to: number, time: number, inferred: boolean) => {
      actions.push({ street: round.street, seat, kind, to, allIn: (kind === "bet" || kind === "raise" || kind === "call") && left.get(seat) === 0, time, inferred });
      acted.add(seat);
      if (kind === "fold") alive = alive.filter((s) => s !== seat);
      if (kind === "bet" || kind === "raise") high = to;
      invested.set(seat, kind === "fold" ? invested.get(seat)! : to);
      next = (turn.indexOf(seat) + 1) % turn.length;
    };
    /** Avanza el turno hasta `seat` dando por hecho lo que tuvo que pasar en medio. */
    const reach = (seat: number | null, time: number) => {
      for (let guard = 0; guard < turn.length && !(seat === null && closed()); guard++) {
        const q = turn[next];
        if (q === seat) return;
        next = (next + 1) % turn.length;
        if (!alive.includes(q) || left.get(q) === 0) continue;
        if (invested.get(q) === high) {
          if (!acted.has(q)) {
            const seen = inside.find((c) => c.kind === "label" && c.value === "green" && c.seat === q && c.time >= round.from && c.time < round.to);
            add(q, "check", high, seen?.time ?? time, !seen);
          }
          continue;
        }
        const later = events.some((e) => e.seat === q && e.time >= time) || rounds.slice(r + 1).length > 0 && (chips.some((c) => c.seat === q && c.time > round.to) || shown.has(q));
        if (later) {
          problems.push(`Falta una acción en ${NAMES[round.street]}`);
          add(q, "call", high, time, true);
        } else add(q, "fold", invested.get(q)!, time, true);
      }
    };
    const events: ({ time: number; seat: number } & Partial<Chips>)[] = [...chips.filter((c) => c.time >= round.from && c.time < round.to), ...folds.filter((f) => f.time >= round.from && f.time < round.to)]
      .sort((a, b) => a.time - b.time || ("put" in a ? -1 : 1));
    for (const e of events) {
      if (!alive.includes(e.seat)) continue;
      // Una subida reabre el turno; con la ronda cerrada, lo que llegue pertenece a otra cosa.
      if (e.put === undefined) {
        // Sin apuesta que pagar nadie se retira: esas cartas desaparecen porque la mano ha terminado.
        if (alive.length < 2 || closed() || invested.get(e.seat) === high) continue;
        reach(e.seat, e.time);
        if (alive.length > 1 && alive.includes(e.seat)) add(e.seat, "fold", invested.get(e.seat)!, e.time, false);
        continue;
      }
      reach(e.seat, e.time);
      left.set(e.seat, e.left!);
      const put = exact(hand, e as Chips);
      const to = cents(invested.get(e.seat)! + put);
      const tolerance = e.slack! + 0.004 * high + 0.006;
      if (Math.abs(to - high) <= tolerance && high > 0) add(e.seat, "call", high, e.time, false);
      else if (to > high) add(e.seat, high === 0 ? "bet" : "raise", to, e.time, false);
      else {
        if (e.left !== 0) problems.push(`Un importe no cuadra en ${NAMES[round.street]}`);
        add(e.seat, "call", to, e.time, false);
      }
    }
    // Si siguen varios, la ronda se completó: los que faltaban por hablar han pasado.
    if (alive.length > 1) reach(null, rounds[r + 1]?.from ?? hand.end);
    if (alive.length > 1 && !closed()) problems.push(`La ronda no se cierra en ${NAMES[round.street]}`);
    if (bank !== null) bank = cents([...invested.values()].reduce((sum, x) => sum + x, bank));
  }
  return {
    dealer, ante, blind,
    players: order.map((seat) => ({ seat, place: place(seat, dealer, order), stack: atDeal.get(seat) ?? null })),
    actions, streets,
    shown: [...shown].map(([seat, cards]) => ({ seat, cards })),
    winners: [...winners].map(([seat, amount]) => ({ seat, amount: cents(amount) })),
    problems: [...new Set(problems)],
  };
}

const NAMES: Record<number, string> = { 0: "preflop", 3: "el flop", 4: "el turn", 5: "el river" };

function place(seat: number, dealer: number, order: readonly number[]): number {
  return seat === dealer ? 0 : order.filter((s) => s !== dealer).indexOf(seat) + 1;
}

/**
 * Bote al empezar una calle. Si alguien apuesta enseguida, la lectura siguiente ya no sirve: se
 * prefiere la que cuadra con lo que ha puesto cada uno y, si no hay ninguna, la última anterior.
 */
function potAt(hand: HandRecord, { from }: { from: number }, bank: number | null, firstBet: number): number | null {
  const near = hand.pots.filter((p) => p.time <= from + 1);
  const match = bank === null ? undefined : near.findLast((p) => Math.abs(p.value - bank) <= 0.01 * bank);
  return (match ?? near.findLast((p) => p.time < firstBet - 0.3))?.value ?? bank;
}

/** El bote suele tener más precisión que un montón grande: si ambos concuerdan, manda el bote. */
function exact(hand: HandRecord, { time, put, slack }: Chips): number {
  if (!slack) return put;
  const i = hand.pots.findIndex((p) => p.time > time - 0.5 && p.time < time + 1.5);
  if (i < 1 || grain(hand.pots[i].value)) return put;
  const diff = hand.pots[i].value - hand.pots[i - 1].value;
  return Math.abs(diff - put) <= slack ? diff : put;
}
