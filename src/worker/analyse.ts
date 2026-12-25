import { decide } from "@/gto/decision";
import { expandClasses } from "@/gto/hand-index";
import { topRange } from "@/gto/preflop-ranges";
import { parseRange } from "@/gto/range-parser";
import { computeEquity, type ComboWeights } from "./equity";
import { describe } from "./evaluator";
import { spr } from "./odds";
import type { EquityRequest, EquityResult, VillainModel } from "./protocol";

function weights(model: VillainModel): ComboWeights {
  if (model.kind === "random") return null;
  return expandClasses(model.kind === "top" ? topRange(model.fraction) : parseRange(model.text));
}

/** Resuelve una petición completa. Sin DOM: se usa igual en el worker y en las pruebas. */
export function analyse(request: EquityRequest, timeBudgetMs = 40): EquityResult {
  const start = performance.now();
  const result = computeEquity({
    hero: request.hero,
    board: request.board,
    villains: request.villains.map(weights),
    timeBudgetMs,
    seed: request.id,
  });
  return {
    ...result,
    type: "equity",
    id: request.id,
    hand: describe([...request.hero, ...request.board]),
    spr: spr(request),
    decision: decide(result.equity, result.stdError, request),
    elapsedMs: performance.now() - start,
  };
}
