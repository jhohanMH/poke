import type { Card } from "@/shared/cards";

export interface EquityRequest {
  type: "equity";
  /** Creciente: la UI descarta toda respuesta con un id anterior al último enviado. */
  id: number;
  hero: [Card, Card];
  board: Card[];
  opponents: number;
  pot: number;
  toCall: number;
  effectiveStack: number;
}

export interface EquityResult {
  type: "equity";
  id: number;
  win: number;
  tie: number;
  equity: number;
  /** Error estándar de la equity; 0 si el cálculo fue exacto. */
  stdError: number;
  method: "exact" | "monte-carlo";
  samples: number;
  potOdds: number;
  spr: number;
  evCall: number;
  elapsedMs: number;
}

export type EngineRequest = EquityRequest;
export type EngineResponse = { type: "ready" } | EquityResult;
