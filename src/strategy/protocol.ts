import type { Card } from "@/shared/cards";
import type { TableInput, TableSolution } from "@/gto/table-push-fold";
import type { StrategyBenchmark } from "./benchmark";
import type { Move } from "./betting";
import type { Pair } from "./matchup";
import type { Progress } from "./read-line";
import type { RangeSpec } from "./ranges";
import type { Round, Study } from "./session";
import type { Tournament } from "./spot";
import type { Beliefs, TrendKey } from "./tendencies";
import type { Tilt } from "./policy";

/** Lo que se le ha contado a un rival: `times` de `chances`, cuando lo normal sería `reference`. */
export interface Note {
  key: TrendKey;
  chances: number;
  times: number;
  reference: number;
}

/** Una mano propia para analizar, desde la calle en la que valen los rangos y el bote. */
export interface SpotQuery {
  hero: [Card, Card];
  board: Card[];
  seat: 0 | 1;
  from: number;
  ranges: Pair<RangeSpec>;
  pot: number;
  stack: number;
  line: Move[][];
  /** Quien apostó o subió por última vez antes de esa calle, si se sabe. */
  initiative: 0 | 1 | null;
  notes: Note[];
  tournament?: Tournament;
  unit: string;
}

export type StrategyRequest =
  | { type: "spot"; id: number; spot: SpotQuery }
  | { type: "table"; id: number; table: TableInput }
  | { type: "benchmark" }
  | { type: "start"; seed: number }
  | { type: "deal" }
  | { type: "play"; choice: number };

export type StrategyStep = Parameters<Progress>[0];

export type StrategyResponse =
  | { type: "ready" }
  | { type: "progress"; step: StrategyStep }
  | { type: "spot"; id: number; study: Study; beliefs: Beliefs; elapsedMs: number }
  | { type: "table"; id: number; solution: TableSolution; elapsedMs: number }
  | { type: "benchmark"; result: StrategyBenchmark }
  /** La mesa tal como queda; `truth` solo al terminar una mano. */
  | { type: "round"; round: Round; beliefs: Beliefs; truth: Tilt | null }
  /** Estudio de la decisión que está en pantalla. */
  | { type: "study"; study: Study; elapsedMs: number }
  | { type: "error"; id: number | null; message: string };
