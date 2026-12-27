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

/** La barra deja pasar los toques. Toda corrección se hace al volver a ApexPoker. */
export function barMessage(s: BarState) {
  if (!s.read || (!s.configured && !s.read.blinds && s.cards < 2 && s.read.amounts.pot === undefined)) {
    return "Buscando mesa…";
  }
  if (s.cards === 0 && s.doubt === null) return s.read.blinds ? "Esperando cartas…" : "Buscando mesa…";
  const inApp = (message: string) => "ApexPoker → " + message;
  if (s.editing) return inApp("Termina de corregir");
  if (!s.read.turn) return "Esperando tu turno";
  if (s.read.transition) return "Leyendo cartas…";
  if (s.read.setupStack === 0) return "Sin fichas para apostar";
  if (!s.configured) {
    if (s.read.control === "check") return "Puedes pasar gratis";
    if (s.loading || (!s.manual && s.read.depth)) return "Cargando tabla…";
    return inApp(s.blind ? "Indica tus fichas" : "Indica la ciega grande");
  }
  if (s.doubt !== null) return inApp("Corrige carta " + (s.doubt + 1));
  if (s.cards < 2) return "Leyendo tus cartas…";
  const text = s.prompt ? inApp(s.prompt) : s.decision ?? "Calculando…";
  const withPot = text + " · Bote " + s.pot;
  return s.pot !== undefined && withPot.length <= 46 ? withPot : text;
}

/** No conservar el último consejo mientras se comprueba una corrección.
 * El reloj avanza con los lotes del servicio, incluso sin repintado del WebView. */
export class BarUpdates {
  private last = "";
  private prompt = "";
  private since = 0;

  next(text: string, ms: number) {
    const prompt = text.startsWith("ApexPoker →") ? text.split(" · Bote ")[0] : "";
    if (this.prompt !== prompt) {
      this.prompt = prompt;
      this.since = ms;
    }
    const message = prompt && ms - this.since < 500 ? "Comprobando datos…" : text;
    if (message === this.last) return;
    this.last = message;
    return message;
  }
}
