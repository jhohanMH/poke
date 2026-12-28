import { fieldDecision } from "./field";
import { solvePreflop } from "@/gto/preflop-solver";
import { solveTable } from "@/gto/table-push-fold";
import { openArms } from "@/solver/arms";
import { Aborted, type Arm } from "@/solver/solve";
import { Thinker } from "@/solver/thinker";
import { analyseSpot } from "./analyse-spot";
import { runStrategyBenchmark } from "./benchmark";
import { closings, planFrom } from "./plan";
import type { LiveAnswer, LiveAsk, SpotQuery, StrategyRequest, StrategyResponse, StrategyStep } from "./protocol";
import { rangeWeights } from "./ranges";
import { readLine, type LineOptions } from "./read-line";
import { Session, type Study } from "./session";
import { observeCount, stranger, type Beliefs } from "./tendencies";
import { explain } from "./voice";

const post = (message: StrategyResponse) => self.postMessage(message);

// Un aviso por cada paso saturaría el hilo principal sin que se notara en pantalla.
let last = 0;
const progress = (step: StrategyStep) => {
  const now = performance.now();
  if (now - last < 80 && step.done < 1) return;
  last = now;
  post({ type: "progress", step });
};

let arms: readonly Arm[] = [];
const thinker = new Thinker(() => (arms = openArms()));
let session: Session | null = null;

async function studySpot({ notes, ranges, unit, ...spot }: SpotQuery, options: LineOptions): Promise<{ study: Study; beliefs: Beliefs }> {
  const beliefs = notes.reduce((b, n) => observeCount(b, n.key, n.chances, n.times, n.reference), stranger());
  const { analysis } = await analyseSpot({ ...spot, beliefs, ranges: [rangeWeights(ranges[0]), rangeWeights(ranges[1])] }, thinker, { progress, ...options });
  return { study: { analysis, explanation: explain(analysis, { hero: spot.hero, board: spot.board, beliefs, unit }) }, beliefs };
}

/** La calle entera de una vez: lo que haría yo primero y después de cada cosa que pueda hacer él. */
async function planLive({ line, current, ranges, ...ask }: LiveAsk, options: LineOptions, first?: LiveAnswer): Promise<LiveAnswer> {
  const { solution, stack, rarest, node } = await readLine({ ...ask, from: 3, beliefs: stranger(), ranges: [rangeWeights(ranges[0]), rangeWeights(ranges[1])], line: [...line, current] }, thinker, { progress, ...options });
  if (node === null) throw Error("La calle ya terminó");
  const endings = closings(solution, stack).filter(c => current.every((m, i) =>
    c.line[i]?.kind === m.kind && Math.abs(c.line[i].to - m.to) < 1e-6));
  return { plan: planFrom(solution, ask.seat, ask.hero, first?.plan, node), closings: endings, rarest };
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

/** Lo que queda de un plazo que empezó con la pregunta: antes de contestar hay que esperar a que se detenga lo anterior. */
const left = (budget: number, began: number) => Math.max(250, budget - (performance.now() - began));

/** Si la cuenta completa no puede terminar, por ejemplo por falta de memoria, vale más la jugada ya dicha que un error. */
async function unlessItFails<T>(work: Promise<T>): Promise<T | null> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof Aborted) throw error;
    return null;
  }
}

async function answer(data: Exclude<StrategyRequest, { type: "abort" | "warm" }>, began: number) {
  try {
    switch (data.type) {
      case "spot": {
        if (data.quick === undefined) {
          post({ type: "spot", id: data.id, ...(await studySpot(data.spot, {})), elapsedMs: performance.now() - began, final: true });
          return;
        }
        const first = await studySpot(data.spot, { pace: "rough", budget: left(data.quick, began) });
        post({ type: "spot", id: data.id, ...first, elapsedMs: performance.now() - began, final: false });
        const done = await unlessItFails(studySpot(data.spot, {}));
        post({ type: "spot", id: data.id, ...(done ?? first), elapsedMs: performance.now() - began, final: true, failed: !done });
        return;
      }
      case "live": {
        const first = await planLive(data.ask, { pace: "rough", budget: left(data.quick, began) });
        post({ type: "live", id: data.id, answer: first, elapsedMs: performance.now() - began, final: false });
        const done = await unlessItFails(planLive(data.ask, {}, first));
        post({ type: "live", id: data.id, answer: done ?? first, elapsedMs: performance.now() - began, final: true, failed: !done });
        return;
      }
      case "table":
        post({ type: "table", id: data.id, solution: solveTable(data.table), elapsedMs: performance.now() - began });
        return;
      case "field":
        post({type:"field",id:data.id,result:fieldDecision(data.ask)});
        return;
      case "preflop":
        post({ type: "preflop", id: data.id, table: await solvePreflop(data.table, (done) => progress({ label: "mesa", done })), elapsedMs: performance.now() - began });
        return;
      case "benchmark":
        post({ type: "benchmark", result: await runStrategyBenchmark(thinker, () => arms.map((a) => a.speed)) });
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
    if (error instanceof Aborted) return;
    post({ type: "error", id: "id" in data ? data.id : null, message: error instanceof Error ? error.message : String(error) });
  }
}

// Cada petición espera a la anterior: la sesión y los workers de cálculo solo atienden una cosa.
let queue: Promise<void> = Promise.resolve();
self.onmessage = ({ data }: MessageEvent<StrategyRequest>) => {
  // Una pregunta nueva deja sin sentido la anterior: no se espera a que termine.
  if (data.type === "spot" || data.type === "live" || data.type === "abort") thinker.abort();
  if (data.type === "abort") return;
  if (data.type === "warm") return void thinker.warm();
  const began = performance.now();
  queue = queue.then(() => answer(data, began));
};

post({ type: "ready" });
