import type { Card } from "@/shared/cards";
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

export interface HandRecord {
  start: number;
  end: number;
  hero: [Card, Card] | null;
  board: Card[];
  streets: StreetEvent[];
  pots: AmountEvent[];
  stacks: AmountEvent[];
  /** Lecturas incompatibles dentro de la mano: conviene revisarla. */
  conflicts: number;
  /** Asientos y acciones. Se reconstruyen al terminar el video; null si no se pudo. */
  table?: TableHand | null;
}

export interface Snapshot {
  time: number;
  /** Las 7 zonas en el orden de SLOTS. */
  cards: readonly (Card | null)[];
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

  push({ time, cards, pot, stack }: Snapshot) {
    const [h1, h2, ...common] = cards;
    const hero: [Card, Card] | null = h1 !== null && h2 !== null ? [h1, h2] : null;
    let count = 0;
    while (count < 5 && common[count] !== null) count++;
    const board = (count >= 3 ? common.slice(0, count) : []) as Card[];

    const previousHand = this.open;
    if (this.open) {
      const h = this.open;
      const otherHero = hero && h.hero && (hero[0] !== h.hero[0] || hero[1] !== h.hero[1]);
      const spectatedEnded = !h.hero && (hero !== null || (!board.length && h1 === null));
      const cleared = h.hero && !hero && h1 === null && h2 === null && !board.length;
      if (otherHero || spectatedEnded || cleared) this.open = null;
    }
    if (!this.open && (hero || board.length)) {
      this.open = this.resumable(hero, board, time) ?? this.create(hero, time);
    }
    const h = this.open;
    // Los candidatos solo pueden confirmarse dentro de la misma mano sin interrupción.
    if (previousHand !== h || !h) {
      this.lastPot = null;
      this.lastStack = null;
    }
    if (h) {
      h.end = time;
      board.forEach((card, i) => {
        if (h.board[i] === undefined) h.board[i] = card;
        else if (h.board[i] !== card) h.conflicts++;
      });
      const seen = h.streets[h.streets.length - 1]?.cards ?? 0;
      if (board.length > seen) h.streets.push({ cards: board.length, time });
    }
    this.lastPot = this.amount(h?.pots, this.lastPot, pot, time);
    this.lastStack = this.amount(h?.stacks, this.lastStack, stack, time);
  }

  private create(hero: HandRecord["hero"], time: number): HandRecord {
    const hand: HandRecord = { start: time, end: time, hero, board: [], streets: [], pots: [], stacks: [], conflicts: 0 };
    this.hands.push(hand);
    return hand;
  }

  private resumable(hero: HandRecord["hero"], board: Card[], time: number): HandRecord | null {
    const last = this.hands[this.hands.length - 1];
    if (!last || !hero || !last.hero || time - last.end > RESUME_SECONDS) return null;
    const same = hero[0] === last.hero[0] && hero[1] === last.hero[1];
    return same && board.every((c, i) => last.board[i] === undefined || last.board[i] === c) ? last : null;
  }

  /** Un importe cuenta cuando se lee dos veces seguidas; los contadores animados se ignoran. */
  private amount(list: AmountEvent[] | undefined, last: AmountEvent | null, value: number | null, time: number) {
    if (value === null || !list) return null;
    if (last?.value === value && list[list.length - 1]?.value !== value) list.push({ time: last.time, value });
    return last?.value === value ? last : { time, value };
  }
}
