import { evCall, potOdds, type Spot } from "@/worker/odds";

export type Verdict = "call" | "fold" | "close" | "free";

export interface Decision {
  verdict: Verdict;
  requiredEquity: number;
  evCall: number;
  /** Mitad del intervalo del 95 % del EV, solo por error de muestreo. */
  evMargin: number;
}

/**
 * Compara pagar con retirarse contra el rango supuesto y sin apuestas futuras.
 * Es aritmética de EV, no una estrategia GTO.
 */
export function decide(equity: number, stdError: number, spot: Spot): Decision {
  const ev = evCall(equity, spot);
  const evMargin = 1.96 * stdError * (spot.pot + spot.toCall);
  const verdict = spot.toCall <= 0 ? "free" : Math.abs(ev) <= evMargin ? "close" : ev > 0 ? "call" : "fold";
  return { verdict, requiredEquity: potOdds(spot), evCall: ev, evMargin };
}
