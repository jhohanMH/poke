import { SLOTS, type Card } from "@/shared/cards";
import type { CardReading } from "./card-reader";
import type { TableHand } from "./table-line";

export interface StreetEvent {
  /** Cartas comunes visibles a partir de este momento: 3, 4 o 5. */
  cards: number;
  time: number;
}

export interface AmountEvent {
  time: number;
  value: number;
}

/** Lo que respalda la carta de una zona a lo largo de la mano. */
export interface CardEvidence {
  /** null si hubo una carta y no se pudo leer. */
  card: Card | null;
  /** Fotogramas con una carta ahí desde que se dio por buena, y en cuántos se leyó esta. */
  seen: number;
  agree: number;
  /** La ha puesto o confirmado el usuario. */
  fixed?: boolean;
}

export interface HandRecord {
  start: number;
  end: number;
  /** Mis cartas, si se conocen las dos, y las de la mesa hasta la primera que falte. Salen de `evidence`. */
  hero: [Card, Card] | null;
  board: Card[];
  /** Por zona, en el orden de SLOTS; null donde no hubo carta. */
  evidence: (CardEvidence | null)[];
  streets: StreetEvent[];
  pots: AmountEvent[];
  stacks: AmountEvent[];
  /** Lecturas incompatibles dentro de la mano: conviene revisarla. */
  conflicts: number;
  /** Asientos y acciones. Se reconstruyen al terminar el video; null si no se pudo. */
  table?: TableHand | null;
}

/**
 * Confianza en una carta: la regla de sucesión de Laplace, con cuántas de sus lecturas coinciden. Sube con
 * los fotogramas que la respaldan y baja con los que dicen otra cosa o no se dejan leer.
 */
export const confidenceOf = ({ card, seen, agree, fixed }: CardEvidence) => (fixed ? 1 : card === null ? 0 : (agree + 1) / (seen + 2));
/** Por debajo se marca como dudosa: menos de un segundo de lecturas, o una de cada diez en contra. */
export const SURE = 0.9;
export const doubtful = (e: CardEvidence | null) => e !== null && confidenceOf(e) < SURE;
/** Zonas dudosas entre mis cartas y las `count` primeras de la mesa. */
export const doubtsOf = ({ evidence }: HandRecord, count = 5): number[] => SLOTS.flatMap((_, i) => (i < 2 + count && doubtful(evidence[i]) ? [i] : []));
/** Tenía cartas propias, aunque alguna no se haya leído. */
export const playing = ({ evidence }: HandRecord) => evidence[0] !== null;

/** La mano con una carta escrita o confirmada por el usuario, que manda sobre lo leído. */
export function fixCard(hand: HandRecord, slot: number, card: Card): HandRecord {
  const old = hand.evidence[slot];
  const evidence = hand.evidence.with(slot, { seen: old?.seen ?? 0, agree: old?.agree ?? 0, card, fixed: true });
  return { ...hand, evidence, ...cardsOf(evidence) };
}

function cardsOf(evidence: HandRecord["evidence"]): Pick<HandRecord, "hero" | "board"> {
  const [a, b, ...common] = evidence.map((e) => e?.card ?? null);
  const gap = common.indexOf(null);
  const board = gap < 0 ? common : common.slice(0, gap);
  return { hero: a !== null && b !== null ? [a, b] : null, board: board.length >= 3 ? (board as Card[]) : [] };
}

export interface Snapshot {
  time: number;
  /** Las 7 zonas en el orden de SLOTS. */
  cards: readonly (Card | null)[];
  /** Zonas con una carta que no se consigue leer. */
  unread?: readonly boolean[];
  /** Lo leído en este fotograma, antes de votar: respalda o contradice lo publicado. */
  readings?: readonly Pick<CardReading, "card" | "present">[];
  pot: number | null;
  stack: number | null;
}

/** Interrupción máxima (cortina de avisos, ventana superpuesta) tras la que se retoma la mano. */
const RESUME_SECONDS = 20;

/** Convierte lecturas estables en manos. Los tiempos están en segundos del video. */
export class HandTracker {
  readonly hands: HandRecord[] = [];
  private open: HandRecord | null = null;
  private lastPot: AmountEvent | null = null;
  private lastStack: AmountEvent | null = null;
  /** Fotogramas a favor de cada carta que se llegó a publicar, por zona. */
  private readonly votes = new WeakMap<HandRecord, Map<Card, number>[]>();

  push({ time, cards, unread, readings, pot, stack }: Snapshot) {
    const filled = cards.map((c, i) => c !== null || (unread?.[i] ?? false));
    const mine = filled[0] && filled[1];
    let count = 0;
    while (count < 5 && filled[2 + count]) count++;
    if (count < 3) count = 0;

    const previousHand = this.open;
    if (this.open) {
      const h = this.open;
      const otherHero = mine && playing(h) && [0, 1].some((i) => cards[i] !== null && h.evidence[i]!.card !== null && cards[i] !== h.evidence[i]!.card);
      const spectatedEnded = !playing(h) && (mine || (!count && !filled[0]));
      const cleared = playing(h) && !filled[0] && !filled[1] && !count;
      if (otherHero || spectatedEnded || cleared) this.open = null;
    }
    // Algo que no se lee no basta para empezar una mano: podría no ser una carta.
    if (!this.open && cards.some((c, i) => c !== null && (i < 2 ? mine : i < 2 + count))) this.open = this.resumable(cards, mine, time) ?? this.create(time);
    const h = this.open;
    // Los candidatos solo pueden confirmarse dentro de la misma mano sin interrupción.
    if (previousHand !== h || !h) {
      this.lastPot = null;
      this.lastStack = null;
    }
    if (h) {
      h.end = time;
      cards.forEach((card, i) => {
        if (filled[i] && (i < 2 ? mine : i < 2 + count)) this.weigh(h, i, card, readings?.[i] ?? { card, present: true });
      });
      Object.assign(h, cardsOf(h.evidence));
      const seen = h.streets[h.streets.length - 1]?.cards ?? 0;
      if (count > seen) h.streets.push({ cards: count, time });
    }
    this.lastPot = this.amount(h?.pots, this.lastPot, pot, time);
    this.lastStack = this.amount(h?.stacks, this.lastStack, stack, time);
  }

  /** Suma lo leído en un fotograma y se queda con la carta publicada que más lecturas tenga. */
  private weigh(h: HandRecord, slot: number, published: Card | null, reading: Pick<CardReading, "card" | "present">) {
    const votes = this.votes.get(h)![slot];
    const e = (h.evidence[slot] ??= { card: null, seen: 0, agree: 0 });
    if (published !== null) {
      if (e.card !== null && published !== e.card) h.conflicts++;
      if (!votes.has(published)) votes.set(published, 0);
    }
    if (reading.present) {
      e.seen++;
      const n = reading.card === null ? undefined : votes.get(reading.card);
      if (n !== undefined) votes.set(reading.card!, n + 1);
    }
    for (const [card, n] of votes) if (e.card === null || n > votes.get(e.card)!) e.card = card;
    e.agree = e.card === null ? 0 : votes.get(e.card)!;
  }

  private create(time: number): HandRecord {
    const hand: HandRecord = { start: time, end: time, hero: null, board: [], evidence: SLOTS.map(() => null), streets: [], pots: [], stacks: [], conflicts: 0 };
    this.hands.push(hand);
    this.votes.set(hand, SLOTS.map(() => new Map()));
    return hand;
  }

  private resumable(cards: Snapshot["cards"], mine: boolean, time: number): HandRecord | null {
    const last = this.hands[this.hands.length - 1];
    if (!last || !mine || !playing(last) || time - last.end > RESUME_SECONDS) return null;
    const was = last.evidence.map((e) => e?.card ?? null);
    const clash = cards.some((c, i) => c !== null && was[i] !== null && c !== was[i]);
    return !clash && [0, 1].some((i) => cards[i] !== null && cards[i] === was[i]) ? last : null;
  }

  /** Un importe cuenta cuando se lee dos veces seguidas; los contadores animados se ignoran. */
  private amount(list: AmountEvent[] | undefined, last: AmountEvent | null, value: number | null, time: number) {
    if (value === null || !list) return null;
    if (last?.value === value && list[list.length - 1]?.value !== value) list.push({ time: last.time, value });
    return last?.value === value ? last : { time, value };
  }
}
