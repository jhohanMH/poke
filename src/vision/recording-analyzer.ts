import { SLOTS, type Card } from "@/shared/cards";
import { AmountReader } from "./amount-reader";
import { TILES, type Pixels } from "./atlas";
import { CardReader, type CardReading } from "./card-reader";
import { HandTracker, type HandRecord } from "./hand-tracker";
import { Memo } from "./memo";
import { BCPOKER_MOBILE } from "./profiles/bcpoker-mobile";
import { SeatReader } from "./seats";
import { Stabilizer } from "./stabilizer";
import { reconstruct, TableRecorder } from "./table-line";

export interface FrameResult {
  readings: CardReading[];
  stable: (Card | null)[];
  pot: number | null;
  stack: number | null;
}

/**
 * Núcleo del análisis: recibe mosaicos en orden y acumula manos. No sabe de dónde salen los
 * píxeles, así que el worker del navegador y las pruebas con FFmpeg comparten este código.
 */
export class RecordingAnalyzer {
  private readonly cards = new CardReader(BCPOKER_MOBILE.cards);
  private readonly amounts = new AmountReader(BCPOKER_MOBILE.digits);
  private readonly stabilizer = new Stabilizer(SLOTS.length);
  private readonly tracker = new HandTracker();
  private readonly seats = new SeatReader(BCPOKER_MOBILE.strips, BCPOKER_MOBILE.frame, this.amounts, this.cards);
  private readonly table = new TableRecorder();
  private readonly memo = new Memo();

  /** `seats` es el mosaico de los asientos; con cinco por segundo basta. */
  push(atlas: Pixels, time: number, seats: Pixels | null = null): FrameResult {
    const readings = SLOTS.map((s) => this.memo.read(atlas, TILES[s], () => this.cards.read(atlas, TILES[s])));
    const stable = this.stabilizer.push(readings, time * 1000);
    const pot = this.memo.read(atlas, TILES.pot, () => this.amounts.read(atlas, TILES.pot, "yellow"));
    const stack = this.memo.read(atlas, TILES.stack, () => this.amounts.read(atlas, TILES.stack, "white"));
    this.tracker.push({ time, cards: stable, unread: this.stabilizer.unread, readings, pot, stack });
    if (seats) {
      const [a, b] = readings;
      // Mis cartas se oscurecen al retirarme. En el reparto se ven un instante antes que las suyas.
      const holding = a.present && b.present && !(a.dimmed && b.dimmed);
      this.table.push(time, [
        { stack, holding, dealer: this.seats.heroDeals(seats), label: null, shown: null },
        ...BCPOKER_MOBILE.spots.map((s) => this.memo.read(seats, this.seats.area(s), () => this.seats.read(seats, s))),
      ]);
    }
    return { readings, stable, pot, stack };
  }

  get hands(): readonly HandRecord[] {
    return this.tracker.hands;
  }

  /** Las manos con su mesa y sus acciones; `table` es null si no se pudo seguir. */
  finish(): HandRecord[] {
    const { hands } = this;
    return hands.map((h, i) => ({ ...h, table: reconstruct(h, this.table.changes, hands[i - 1]?.end, hands[i + 1]?.start) }));
  }
}
