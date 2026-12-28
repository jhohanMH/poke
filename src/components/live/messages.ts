import type { Move } from "@/strategy/betting";
import { num } from "@/strategy/voice";
import type { LiveTable } from "@/vision/live-table";
import type { resolveTable } from "./money";

/** Los mismos verbos que los botones de la mesa. Solo los tamaños llevan unidades. */
export function order(move: Move, toCall: number) {
  if (move.allIn && move.kind !== "call") return "All-in";
  switch (move.kind) {
    case "fold": return "Retirarse";
    case "check": return "Pasar";
    case "call": return move.allIn ? "Igualar all-in" : `Igualar ${num(toCall)} BB`;
    case "bet": return `Apostar ${num(move.to)} BB`;
    case "raise": return `Subir a ${num(move.to)} BB`;
  }
}

type Data = ReturnType<typeof resolveTable>;

/** El bloqueo del cálculo es común a bote y pago. La corrección identifica el dato ausente. */
export function correction(block: string | null, data: Data) {
  if (block === "falta bote") {
    if (data.amounts.pot === undefined) return data.amounts.call === undefined ? "Indica bote y pago" : "Indica el bote";
    return "Indica «A pagar»";
  }
  if (block === "Falta posición") return data.me === undefined ? "Indica tu posición" : "Elige rival";
  if (block === "Falta stack") return data.amounts.stack === undefined ? "Indica «Mi stack»" : "Indica «Stack rival»";
  if (block === "Falta ciega grande") return "Indica la ciega grande";
  if (block === "Revisa posición y línea") return "Revisa posiciones";
  return block;
}

interface BarState {
  read: LiveTable | null;
  configured: boolean;
  calculating?: boolean;
  loading?: boolean;
  manual?: boolean;
  blind?: number;
  pot?: number;
  cards: number;
  doubt: number | null;
  editing: boolean;
  prompt: string | null;
  decision: string | null;
}

export const checking = "Comprobando…";
export const chipsText = (n: number) => String(Math.round(n * 100) / 100).replace(".", ",");

export function chipOrder(move: Move, blind?: number, call?: number) {
  if (move.kind === "fold") return call === 0 ? "Pasar" : "Retirarse";
  if (move.kind === "check") return call === 0 ? "Pasar" : checking;
  if (move.kind === "call") return call && call > 0 ? "Igualar " + chipsText(call) : checking;
  if (move.allIn) return "All-in";
  if (!blind || !(move.to > 0)) return checking;
  const target = Math.round(move.to * blind * (blind >= 1 ? 1 : 100)) / (blind >= 1 ? 1 : 100);
  return (move.kind === "bet" ? "Apostar " : "Subir a ") + chipsText(target);
}

/** Solo se publica una acción completa. Las correcciones quedan en la app. */
export function barMessage(s: BarState) {
  if (!s.read || (s.cards === 0 && !s.read.visibleLevel && !s.read.ring)) return "Buscando mesa…";
  if (!s.cards && s.doubt === null) return "Esperando cartas…";
  if (!s.read.turn) return "Esperando tu turno";
  if (s.editing || s.read.transition || s.read.pendingLevel || s.read.setupStack === 0) return checking;
  // Una flecha solo confirma una opción. No es una respuesta del motor.
  if (s.read.control === "check" ||
      (s.cards >= 5 && s.read.amounts.call === 0 && !s.decision && !s.calculating)) return "Pasar disponible";
  if (!s.configured || s.doubt !== null || s.cards < 2 || s.prompt) return checking;
  return s.decision && /^(Retirarse|Pasar|All-in|Igualar all-in|(?:Igualar|Subir a|Apostar) \d+(?:,\d+)?)$/.test(s.decision)
    ? s.decision : checking;
}

// Solo tolerar una ausencia breve de las placas de las ciegas cuando el
// botón sigue mostrando el mismo pago y nadie anterior ha entrado.
export function foldContext(s: LiveTable | null, cards: number[]) {
  if (!s?.turn || !s.ring || !s.blinds || s.transition || s.repeat || s.control ||
      s.pendingLevel || cards.length !== 2 || !s.setupStack || s.ring.me >= 6 ||
      s.observedCall !== s.blinds.big || s.blinds.format !== "torneo") return "";
  const {positions,me} = s.ring;
  if (s.holding.some(r => (positions[r] ?? -1) < me)) return "";
  for (const [seat,amount] of Object.entries(s.bets ?? {})) {
    const p = positions[seat as LiveTable["holding"][number]];
    if (p === 6 ? amount !== s.blinds.small : p !== 7 || amount !== s.blinds.big) return "";
  }
  if (s.rejected.some(r => r.startsWith("apuesta") &&
      ![6,7].includes(positions[r[7] as LiveTable["holding"][number]] ?? -1))) return "";
  return JSON.stringify([cards,s.ring,s.blinds,s.setupStack]);
}

export class BarUpdates {
  private last = "";
  private absentSince?: number;
  private checkingSince?: number;

  private fold = "";
  private confirmedAt = 0;

  next(text: string, ms: number, context = "") {
    if (text === checking && context && context === this.fold &&
        this.last === "Retirarse" && ms - this.confirmedAt <= 425) return;
    this.fold = text === "Retirarse" ? context : "";
    if (this.fold) this.confirmedAt = ms;
    if (text === checking) {
      this.checkingSince ??= ms;
      if (ms - this.checkingSince >= 1500) text = "Sin consejo · Decide tú";
    } else this.checkingSince = undefined;
    if (text === "Buscando mesa…") {
      this.absentSince ??= ms;
      if (ms - this.absentSince <= 2000) {
        if (!this.last || this.last.startsWith("Esperando")) return;
        text = checking;
      }
    } else this.absentSince = undefined;
    if (text === this.last) return;
    this.last = text;
    return text;
  }
}

/** El archivo nativo conserva 500 líneas. Agrupar por zona sin ocultar cambios. */
export class RejectionLog {
  private pending = new Map<string, { since:number; count:number }>();

  update(details: string[], ms: number) {
    const current = new Set(details);
    const lines: string[] = [];
    for (const [detail, batch] of this.pending) {
      if (current.has(detail) && ms - batch.since < 5000) continue;
      if (batch.count) lines.push(detail + " repeticiones=" + batch.count);
      this.pending.delete(detail);
    }
    for (const detail of current) {
      const batch = this.pending.get(detail);
      if (batch) batch.count++;
      else {
        this.pending.set(detail, { since:ms, count:0 });
        lines.push(detail);
      }
    }
    return lines;
  }
}
