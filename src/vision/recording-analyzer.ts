import { SLOTS, type Card } from "@/shared/cards";
import { AmountReader } from "./amount-reader";
import { TILES, type Pixels } from "./atlas";
import { CardReader, type CardReading } from "./card-reader";
import { HandTracker, type HandRecord } from "./hand-tracker";
import { BCPOKER_MOBILE } from "./profiles/bcpoker-mobile";
import { Stabilizer } from "./stabilizer";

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

  push(atlas: Pixels, time: number): FrameResult {
    const readings = SLOTS.map((s) => this.cards.read(atlas, TILES[s]));
    const stable = this.stabilizer.push(readings, time * 1000);
    const pot = this.amounts.read(atlas, TILES.pot, "yellow");
    const stack = this.amounts.read(atlas, TILES.stack, "white");
    this.tracker.push({ time, cards: stable, pot, stack });
    return { readings, stable, pot, stack };
  }

  get hands(): readonly HandRecord[] {
    return this.tracker.hands;
  }
}
