import type { Analysis } from "@/coach/solve";
import type { Card } from "@/shared/cards";
import type { Percentiles } from "@/shared/stats";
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

export interface EngineBenchmark {
  /** Preparación de las tablas al arrancar el worker. */
  tablesMs: number;
  mc10k: Percentiles;
  mc10k8Rivals: Percentiles;
  exactFlop: Percentiles;
  exactRiver: Percentiles;
}

export type EngineRequest = EquityRequest | { type: "lesson"; id: number } | { type: "benchmark"; id: number };
export type EngineResponse = { type: "ready" } | { type: "lesson"; id: number; result: Analysis } | EquityResult | { type: "benchmark"; id: number; result: EngineBenchmark } | { type: "error"; id: number; message: string };
