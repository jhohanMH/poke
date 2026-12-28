import type { LiveTable, Rival } from "./live-table";
import type { Blinds } from "./blinds";

// Antes de la primera decisión de un jugador fuera de las ciegas,
// los puestos 6 y 7 aún no han podido responder a una apertura.
function candidate(s: LiveTable, count: number) {
  const {blinds, ring, bets, amounts:{call}} = s;
  if (count !== 2 || !s.turn || s.repeat || s.transition || s.pendingLevel ||
      s.visibleLevel || blinds?.format !== "torneo" || !ring || !bets ||
      !s.setupStack || !call || !Number.isSafeInteger(call) || call > s.setupStack ||
      s.control || ring.me < 0 || ring.me >= 7 ||
      s.rejected.some(r => r.startsWith("apuesta"))) return;
  const seats = Object.keys(ring.positions) as Rival[];
  const bb = seats.find(r => ring.positions[r] === 7);
  const sb = seats.find(r => ring.positions[r] === 6);
  const big = bb && bets[bb];
  if (!big || !s.holding.includes(bb) || !Number.isSafeInteger(big) ||
      big <= blinds.big || big > 1e9 || big % 2) return;
  const small = big / 2;
  if (ring.me === 6) {
    // Solo ciega contra ciega. Con subida o un jugador pendiente, abstenerse.
    if (sb || call !== small || s.holding.length !== 1 || Object.keys(bets).length !== 1) return;
  } else {
    if (!sb || bets[sb] !== small || !s.holding.includes(sb)) return;
    if (call !== Math.max(...Object.values(bets))) return;
    for (const r of Object.keys(bets) as Rival[]) {
      const pos = ring.positions[r];
      if (r === sb || r === bb) continue;
      if (pos === undefined || pos >= ring.me || !s.holding.includes(r) || bets[r]! < big) return;
    }
    if (s.holding.some(r => ring.positions[r] === undefined ||
        (ring.positions[r]! < ring.me && !bets[r]))) return;
  }
  return {small,big};
}

export class PostedLevel {
  private previous = "";

  observe(s: LiveTable, count: number): Blinds | undefined {
    const pair = candidate(s,count);
    const key = pair ? JSON.stringify([pair,s.ring,s.bets,s.holding,s.amounts.call,s.setupStack]) : "";
    const repeated = key === this.previous;
    this.previous = key;
    if (!pair) return;
    if (!repeated) {
      s.pendingLevel = true;
      return;
    }
    // El ante no se ve en las apuestas. No usar este nivel para cálculos que lo exijan.
    return {...pair, format:"torneo", ante:0, inferred:true};
  }
}
