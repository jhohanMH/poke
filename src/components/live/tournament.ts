import { blindConflict } from "@/strategy/field";
import type { PreflopAsk } from "@/gto/preflop-solver";
import { chipsText } from "./messages";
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

/** Primer turno, por orden de palabra. Un pago positivo también puede
 * completar la ciega obligatoria. Verificar el total antes de asumir subida. */
export function liveLine(read: LiveTable, me: number, table: PreflopTable): PreflopAct[] | null {
  const { ring, blinds, bets, holding, control } = read;
  if (!ring || me !== ring.me || me < 0 || !blinds || !bets || read.repeat || read.short?.length || blindConflict(read) ||
      !holding.length || holding.some(r => ring.positions[r] === undefined)) return null;
  const {big,small} = blinds;
  const paid = me === 6 ? small : me === 7 ? big : 0;
  const call = read.amounts.call;
  // Una apuesta visible de un jugador anterior impide dar por
  // cerrado su asiento aunque el dorso se haya tapado.
  const entrants = (Object.keys(ring.positions) as LiveTable["holding"])
    .filter(r => ring.positions[r]! < me && (holding.includes(r) || (bets[r] ?? 0) >= big))
    .sort((a,b) => ring.positions[a]! - ring.positions[b]!);
  let high = big;
  const line: PreflopAct[] = [];
  for (const r of entrants) {
    const player = ring.positions[r]!;
    const to = bets[r];
    if (!to || to < high) return null;
    if (to > high) {
      if (control === "allin") {
        if (entrants.length !== 1) return null;
        line.push({player,kind:"allin"});
      } else {
        // Misma tolerancia de tamaño que el análisis de vídeo.
        const ratio = to / (big * table.open);
        if (high > big || ratio < 1/1.3 || ratio > 1.3) return null;
        line.push({player,kind:"raise"});
      }
      high = to;
    } else line.push({player,kind:"call"});
  }
  if (control === "allin") {
    if (!read.setupStack || high - paid < read.setupStack - 1e-6) return null;
    return line.some(a => a.kind === "allin") ? line : null;
  }
  if (!call || Math.abs(call + paid - high) > 1e-6) return null;
  if (Object.values(bets).some(to => to > high)) return null;
  return line;
}

/** Resolver una apertura fuera de los tamaños tabulados solo si se
 * conocen los stacks iniciales. El motor usa índices contiguos desde cero. */
export function customOpen(read: LiveTable, table: PreflopTable): PreflopAsk | null {
  const {ring,blinds,bets,setupStack,amounts:{call}} = read;
  if (!ring || !blinds || blinds.inferred || !bets || !setupStack || !call || !read.turn ||
      read.repeat || read.transition || read.pendingLevel || read.control) return null;
  const {big,small,ante} = blinds;
  const posted = (p:number) => p === 7 ? big : p === 6 ? small : 0;
  const open = (call + posted(ring.me))/big;
  if (open <= table.open*1.3 || open > 6) return null;
  const actions = liveLine(read,ring.me,{...table,open});
  if (!actions || actions[0]?.kind !== "raise") return null;
  const entries = Object.entries(ring.positions);
  const stacks = Array<number>(entries.length+1).fill(0);
  const index = (p:number) => p + stacks.length - 8;
  stacks[index(ring.me)] = (setupStack + posted(ring.me) + ante)/big;
  for (const [key,p] of entries) {
    const r = key as LiveTable["holding"][number];
    const left = read.amounts[r];
    if (left === undefined || left <= 0) return null;
    stacks[index(p)] = (left + (bets[r] ?? posted(p)) + ante)/big;
  }
  return stacks.every(s => s > 1+ante/big) ? {stacks,ante:ante/big,open} : null;
}

/** Un solo sorteo por mano. Solo mezclar alternativas con frecuencia positiva
 * y a una centésima de BB o menos del máximo. */
export function mixedIndex(spot: import("@/gto/preflop-tables").PreflopSpot, c:number, draw?:number) {
  const usual = spot.play.reduce((best,p,i) => p[c] > spot.play[best][c] ? i : best,0);
  if (draw === undefined) return usual;
  const max = Math.max(...spot.ev.map(v=>v[c]));
  const weights = spot.play.map((p,i)=> max-spot.ev[i][c] <= .010001 ? p[c] : 0);
  let ticket = draw * weights.reduce((a,b)=>a+b,0);
  for (const [i,w] of weights.entries()) {
    ticket -= w;
    if (ticket < 0) return i;
  }
  return usual;
}

export function preflopAdvice(table: PreflopTable, me: number, line: readonly PreflopAct[], hero: readonly [Card, Card], read?: LiveTable | null, draw?: number): Advice | null {
  if (!read) {
    const first = line.findIndex(a => a.player === me);
    return advice(table, me, first < 0 ? line : line.slice(0, first), hero);
  }
  if (!read.turn || read.pendingLevel || read.transition) return null;
  const note = (text: string) => ({ when:"", text, mixed:false });
  if (read.control === "check") return note("Pasar");
  const before = liveLine(read,me,table);
  if (!before || !read.blinds) return null;
  const offset = table.players - 8;
  const spot = table.spots.get(spotKey(me+offset,before.map(a => ({...a,player:a.player+offset}))));
  if (!spot) return null;
  const c = handClass(...hero);
  const k = mixedIndex(spot,c,draw);
  const {kind,to} = spot.moves[k];
  if (kind === "fold") return note("Retirarse");
  if (read.control === "allin") return note("Igualar all-in");
  if (kind === "call") return note("Igualar " + chipsText(read.amounts.call!));
  if (kind === "allin") return note("All-in");
  const target = to * read.blinds.big;
  if (read.setupStack !== undefined && target > read.setupStack +
      (me === 6 ? read.blinds.small : me === 7 ? read.blinds.big : 0)) return null;
  return note("Subir a " + chipsText(read.blinds.format === "torneo" ? Math.round(target) : target));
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
