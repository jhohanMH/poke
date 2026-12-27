import { handClass } from "@/gto/hand-index";
import { spotKey, type PreflopAct, type PreflopTable } from "@/gto/preflop-tables";
import type { Card } from "@/shared/cards";
import { num } from "@/strategy/voice";
import type { LiveTable } from "@/vision/live-table";
import { describe } from "@/worker/evaluator";
import { HAND_NAMES } from "../DecisionPanel";
import type { resolveTable } from "./money";

export const SEATS = ["UTG", "+1", "LJ", "HJ", "CO", "BTN", "SB", "BB"] as const;

type Advice = { when: string; text: string; mixed: boolean };

function advice(table: PreflopTable, me: number, before: readonly PreflopAct[], hero: readonly [Card, Card]): Advice | null {
  const spot = table.spots.get(spotKey(me, before));
  if (!spot) return null;
  const c = handClass(hero[0], hero[1]);
  const k = spot.play.reduce((best, p, i) => (p[c] > spot.play[best][c] ? i : best), 0);
  const { kind, to } = spot.moves[k];
  const limped = kind === "call" && before.length === 1 && before[0].kind === "call";
  const first = before[0];
  const when = !first ? "Si nadie ha entrado" : first.kind === "allin" ? "Si solo va all-in " + SEATS[first.player]
    : "Si " + (first.kind === "call" ? "completa " : "sube ") + SEATS[first.player];
  return {
    when,
    text: limped ? "Pasar" : { fold:"Retirarse", call:first?.kind === "allin" ? "Igualar all-in" : "Igualar",
      raise:"Subir a " + num(to) + " BB", allin:"All-in" }[kind],
    mixed: spot.play[k][c] < 0.85,
  };
}

/** No recomendar abrir el bote ante una resubida o un botón de pago all-in. */
export function preflopAdvice(table: PreflopTable, me: number, line: readonly PreflopAct[], hero: readonly [Card, Card], read?: LiveTable | null): Advice | null {
  const note = (text: string) => ({ when:"", text, mixed:false });
  if (read?.control === "check") return note("Puedes pasar gratis");
  if (read?.repeat) return note(read.control === "allin" ? "Resubida · Igualar es all-in" : "Subida tras tu acción · Sin veredicto");
  const previous = read?.holding.map(r => read.ring?.positions[r]).filter((p): p is number => p !== undefined && p < me) ?? [];
  if (read?.control === "allin") {
    const facing = previous.length === 1 && read.ring?.me === me
      ? advice(table, me, [{player:previous[0],kind:"allin"}], hero) : null;
    return facing ?? note("Igualar es all-in · Sin veredicto");
  }
  if (read?.turn && read.ring?.me === me && previous.length > 0) {
    if (previous.length === 1) {
      const facing = advice(table, me, [{player:previous[0],kind:"raise"}], hero);
      if (facing) return { ...facing, when:"Si " + SEATS[previous[0]] + " abrió a " + num(table.open) + " BB" };
    }
    return note("Varios ya entraron · Sin veredicto");
  }
  const first = line.findIndex(a => a.player === me);
  return advice(table, me, first < 0 ? line : line.slice(0, first), hero);
}

/** Información observable para botes con varios rivales. No aplicar el árbol de dos jugadores. */
export function groupInfo(cards: Card[], data: ReturnType<typeof resolveTable>, holding: LiveTable["holding"]) {
  const { pot, call, stack } = data.amounts;
  if (cards.length < 5 || !pot || call === undefined || call < 0 || !holding.length) return null;
  const hand = HAND_NAMES[describe(cards)];
  const players = holding.length === 1 ? "1 rival" : holding.length + " rivales";
  if (!call) return hand + " · " + players + " · Pasar gratis";
  if (stack === undefined || call > stack || pot <= call) return null;
  return hand + " · " + players + " · Pago " + call;
}
