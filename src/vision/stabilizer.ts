import type { Card } from "@/shared/cards";
import type { CardReading } from "./card-reader";

export const HOLD_MS = 250;

interface SlotState {
  value: Card | null;
  candidate: Card | null;
  since: number;
  /** Desde cuándo hay una carta que no se consigue leer, sin ninguna confirmada antes. */
  blurred: number | null;
}

/** Publica una carta (o su ausencia) solo cuando se mantiene igual durante `holdMs`. */
export class Stabilizer {
  private readonly slots: SlotState[];
  /** Zonas con una carta quieta que lleva `holdMs` sin poder leerse. */
  readonly unread: boolean[];

  constructor(
    size: number,
    private readonly holdMs = HOLD_MS,
    private readonly absenceMs = holdMs,
  ) {
    this.slots = Array.from({ length: size }, () => ({ value: null, candidate: null, since: 0, blurred: null }));
    this.unread = Array<boolean>(size).fill(false);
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
        s.blurred = s.value !== null || duplicated ? null : (s.blurred ?? timeMs);
        this.unread[i] = s.blurred !== null && timeMs - s.blurred >= this.holdMs;
        return s.value;
      }
      // Una lectura suelta no basta para dar por leída una carta que se resiste.
      if (!r.present) s.blurred = null;
      if (r.card !== s.candidate) {
        s.candidate = r.card;
        s.since = timeMs;
      }
      if (s.candidate !== s.value && timeMs - s.since >= (s.candidate === null ? this.absenceMs : this.holdMs)) s.value = s.candidate;
      if (s.value !== null) s.blurred = null;
      this.unread[i] = s.blurred !== null && timeMs - s.blurred >= this.holdMs;
      return s.value;
    });
  }
}
