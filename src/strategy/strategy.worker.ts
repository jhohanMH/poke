import { solveTable } from "@/gto/table-push-fold";
import { Thinker } from "@/solver/thinker";
import { analyseSpot } from "./analyse-spot";
import { runStrategyBenchmark } from "./benchmark";
import type { SpotQuery, StrategyRequest, StrategyResponse } from "./protocol";
import { rangeWeights } from "./ranges";
import type { Progress } from "./read-line";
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

const thinker = new Thinker();
let session: Session | null = null;

async function studySpot({ notes, ranges, unit, ...spot }: SpotQuery): Promise<{ study: Study; beliefs: Beliefs }> {
  const beliefs = notes.reduce((b, n) => observeCount(b, n.key, n.chances, n.times, n.reference), stranger());
  const { analysis } = await analyseSpot({ ...spot, beliefs, ranges: [rangeWeights(ranges[0]), rangeWeights(ranges[1])] }, thinker, { progress });
  return { study: { analysis, explanation: explain(analysis, { hero: spot.hero, board: spot.board, beliefs, unit }) }, beliefs };
}

/** Enseña la mesa y, si me toca, estudia la decisión mientras se piensa. */
async function show(s: Session, next: ReturnType<Session["deal"]>) {
  const round = await next;
  post({ type: "round", round, beliefs: s.beliefs, truth: round.end ? s.truth : null });
  if (!round.options.length) return;
  const began = performance.now();
  const study = await s.study(progress);
  post({ type: "study", study, elapsedMs: performance.now() - began });
}

async function answer(data: StrategyRequest) {
  const began = performance.now();
  try {
    switch (data.type) {
      case "spot": {
        const done = await studySpot(data.spot);
        post({ type: "spot", id: data.id, ...done, elapsedMs: performance.now() - began });
        return;
      }
      case "table":
        post({ type: "table", id: data.id, solution: solveTable(data.table), elapsedMs: performance.now() - began });
        return;
      case "benchmark":
        post({ type: "benchmark", result: await runStrategyBenchmark(thinker) });
        return;
      case "start":
        session = new Session(data.seed, thinker);
        await show(session, session.deal());
        return;
      case "deal":
        if (session) await show(session, session.deal());
        return;
      case "play":
        if (session) await show(session, session.play(data.choice));
        return;
    }
  } catch (error) {
    post({ type: "error", id: "id" in data ? data.id : null, message: error instanceof Error ? error.message : String(error) });
  }
}

// Cada petición espera a la anterior: la sesión y los workers de cálculo solo atienden una cosa.
let queue: Promise<void> = Promise.resolve();
self.onmessage = ({ data }: MessageEvent<StrategyRequest>) => {
  queue = queue.then(() => answer(data));
};

post({ type: "ready" });
