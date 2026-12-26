import { solveTable } from "@/gto/table-push-fold";
import { analyseSpot } from "./analyse-spot";
import { runStrategyBenchmark } from "./benchmark";
import type { SpotQuery, StrategyRequest, StrategyResponse } from "./protocol";
import { rangeWeights } from "./ranges";
import { EFFORT, type Memory, type Progress } from "./read-line";
import { Session, type Study } from "./session";
import { observeCount, stranger, type Beliefs } from "./tendencies";
import { explain } from "./voice";

const post = (message: StrategyResponse) => self.postMessage(message);

// Un aviso por cada paso saturaría el hilo principal sin que se notara en pantalla.
let last = 0;
const progress: Progress = (step) => {
  const now = performance.now();
  if (now - last < 80 && step.done < 1) return;
  last = now;
  post({ type: "progress", step });
};

const memory: Memory = new Map();
let session: Session | null = null;

function studySpot({ notes, ranges, unit, ...spot }: SpotQuery): { study: Study; beliefs: Beliefs } {
  const beliefs = notes.reduce((b, n) => observeCount(b, n.key, n.chances, n.times, n.reference), stranger());
  const { analysis } = analyseSpot({ ...spot, beliefs, ranges: [rangeWeights(ranges[0]), rangeWeights(ranges[1])] }, EFFORT, { progress, memory });
  const purse = spot.tournament?.prizes.reduce((s, x) => s + x, 0);
  return { study: { analysis, explanation: explain(analysis, { hero: spot.hero, board: spot.board, beliefs, unit, purse }) }, beliefs };
}

/** Enseña la mesa y, si me toca, estudia la decisión mientras se piensa. */
function show(s: Session, round: ReturnType<Session["deal"]>) {
  post({ type: "round", round, beliefs: s.beliefs, truth: round.end ? s.truth : null });
  if (!round.options.length) return;
  const began = performance.now();
  const study = s.study(progress);
  post({ type: "study", study, elapsedMs: performance.now() - began });
}

self.onmessage = ({ data }: MessageEvent<StrategyRequest>) => {
  const began = performance.now();
  try {
    switch (data.type) {
      case "spot": {
        const done = studySpot(data.spot);
        post({ type: "spot", id: data.id, ...done, elapsedMs: performance.now() - began });
        return;
      }
      case "table":
        post({ type: "table", id: data.id, solution: solveTable(data.table), elapsedMs: performance.now() - began });
        return;
      case "benchmark":
        post({ type: "benchmark", result: runStrategyBenchmark() });
        return;
      case "start":
        session = new Session(data.seed);
        show(session, session.deal());
        return;
      case "deal":
        if (session) show(session, session.deal());
        return;
      case "play":
        if (session) show(session, session.play(data.choice));
        return;
    }
  } catch (error) {
    post({ type: "error", id: "id" in data ? data.id : null, message: error instanceof Error ? error.message : String(error) });
  }
};

post({ type: "ready" });
