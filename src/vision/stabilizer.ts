import type { Card } from "@/shared/cards";
import type { CardReading } from "./card-reader";

export const HOLD_MS = 250;

interface SlotState {
  value: Card | null;
  candidate: Card | null;
  since: number;
}

/** Publica una carta (o su ausencia) solo cuando se mantiene igual durante `holdMs`. */
export class Stabilizer {
  private readonly slots: SlotState[];

  constructor(
    size: number,
    private readonly holdMs = HOLD_MS,
  ) {
    this.slots = Array.from({ length: size }, () => ({ value: null, candidate: null, since: 0 }));
  }

  push(readings: readonly CardReading[], timeMs: number): (Card | null)[] {
    const cards = readings.map((r) => r.card);
    return readings.map((r, i) => {
      const s = this.slots[i];
      // Una carta presente pero ilegible, o repetida en otra zona, no aporta información.
      const duplicated = r.card !== null && cards.indexOf(r.card) !== cards.lastIndexOf(r.card);
      if ((r.present && r.card === null) || duplicated) {
        // Conserva lo confirmado, pero corta cualquier racha aún dudosa.
        s.candidate = s.value;
        s.since = timeMs;
        return s.value;
      }
      if (r.card !== s.candidate) {
        s.candidate = r.card;
        s.since = timeMs;
      }
      if (s.candidate !== s.value && timeMs - s.since >= this.holdMs) s.value = s.candidate;
      return s.value;
    });
  }
}
