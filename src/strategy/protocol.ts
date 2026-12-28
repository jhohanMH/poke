import type { FieldAsk, fieldDecision } from "./field";
import type { Card } from "@/shared/cards";
import type { PreflopAsk } from "@/gto/preflop-solver";
import type { PreflopTable } from "@/gto/preflop-tables";
import type { TableInput, TableSolution } from "@/gto/table-push-fold";
import type { StrategyBenchmark } from "./benchmark";
import type { Move } from "./betting";
import type { Pair } from "./matchup";
import type { Closing, PlanStep } from "./plan";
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

/** Una decisión en vivo con importes en ciegas grandes. */
export interface LiveAsk {
  hero: [Card, Card];
  board: Card[];
  seat: 0 | 1;
  /** Rangos, bote y stack al llegar al flop. */
  ranges: Pair<RangeSpec>;
  pot: number;
  stack: number;
  initiative: 0 | 1 | null;
  /** Acciones observadas antes de mi decisión actual. */
  current: Move[];
  /** Cómo se cerró cada calle anterior, desde el flop. */
  line: Move[][];
}

export interface LiveAnswer {
  plan: PlanStep[];
  /** Formas de cerrar esta calle, para seguir en la siguiente. */
  closings: Closing[];
  /** Con qué frecuencia hace el equilibrio lo más raro de la línea hasta aquí. */
  rarest: number;
}

/** Lo que puede tardar una jugada en llegar a la pantalla, en ms. */
export const BUDGET = 1500;
/** De ese tiempo, el que se le da al cálculo: el resto es ir y volver del worker y pintar. */
export const QUICK = 1000;

export type StrategyRequest =
  | { type: "field"; id: number; ask: FieldAsk }
  /** Con `quick`, contesta antes de esos milisegundos, contados desde que llega, qué jugada es mejor; después, con las cifras. */
  | { type: "spot"; id: number; spot: SpotQuery; quick?: number }
  | { type: "live"; id: number; ask: LiveAsk; quick: number }
  /** Deja lo que esté calculando, sin perder lo ya resuelto. */
  | { type: "abort" }
  /** Enciende el motor antes de que haga falta. */
  | { type: "warm" }
  | { type: "table"; id: number; table: TableInput }
  | { type: "preflop"; id: number; table: PreflopAsk }
  | { type: "benchmark" }
  | { type: "start"; seed: number }
  | { type: "deal" }
  | { type: "play"; choice: number };

export type StrategyStep = Parameters<Progress>[0] | { label: "mesa"; done: number };

export type StrategyResponse =
  | { type: "field"; id: number; result: ReturnType<typeof fieldDecision> }
  | { type: "ready" }
  | { type: "progress"; step: StrategyStep }
  /**
   * `final` es falso en la primera respuesta, que aún no lleva cifras. `failed`: la cuenta completa no cabe en este
   * dispositivo y se repite la primera.
   */
  | { type: "spot"; id: number; study: Study; beliefs: Beliefs; elapsedMs: number; final: boolean; failed?: boolean }
  | { type: "live"; id: number; answer: LiveAnswer; elapsedMs: number; final: boolean; failed?: boolean }
  | { type: "table"; id: number; solution: TableSolution; elapsedMs: number }
  | { type: "preflop"; id: number; table: PreflopTable; elapsedMs: number }
  | { type: "benchmark"; result: StrategyBenchmark }
  /** La mesa tal como queda; `truth` solo al terminar una mano. */
  | { type: "round"; round: Round; beliefs: Beliefs; truth: Tilt | null }
  /** Estudio de la decisión que está en pantalla. */
  | { type: "study"; study: Study; elapsedMs: number }
  | { type: "error"; id: number | null; message: string };
