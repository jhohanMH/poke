import type { Card } from "@/shared/cards";
import type { Decision } from "@/gto/decision";
import type { Category } from "./evaluator";
import type { EquityOutput } from "./equity";

/** Cómo se modela a cada rival. Los pesos son por las 169 manos. */
export type VillainModel =
  | { kind: "random" }
  | { kind: "top"; fraction: number }
  | { kind: "range"; text: string };

export interface EquityRequest {
  type: "equity";
  /** Creciente: la UI descarta toda respuesta con un id anterior al último enviado. */
  id: number;
  hero: [Card, Card];
  board: Card[];
  villains: VillainModel[];
  pot: number;
  toCall: number;
  effectiveStack: number;
}

export interface EquityResult extends EquityOutput {
  type: "equity";
  id: number;
  hand: Category;
  spr: number;
  decision: Decision;
  elapsedMs: number;
}

export type EngineRequest = EquityRequest;
export type EngineResponse = { type: "ready" } | EquityResult | { type: "error"; id: number; message: string };
