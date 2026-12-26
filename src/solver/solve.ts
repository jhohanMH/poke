import { rankOf, suitOf } from "@/shared/cards";
import { COMBO_A, COMBO_B } from "@/worker/equity";
import { AVERAGE, BEST, Engine, TRAIN, type Pass } from "./engine";
import { decode, encode, type Decision, type Situation, type Solution } from "./situation";

export interface Load {
  input: Float64Array;
  horizon: number;
  share: number;
  of: number;
}
/** Cierra una pasada con la suma de todos y abre la siguiente, en un solo viaje. */
export interface Step {
  close?: { me: 0 | 1; pass: Pass; lines: Float32Array };
  open?: { me: 0 | 1; pass: Pass };
}
export interface Reply {
  value: number;
  lines: Float32Array | null;
}

/** Quien hace una parte del cálculo: el propio hilo o un worker. */
export interface Arm {
  load(job: Load): Promise<void>;
  step(step: Step): Promise<Reply>;
  report(): Promise<Float32Array>;
  stop(): void;
}

export class LocalArm implements Arm {
  private engine: Engine | null = null;
  async load({ input, horizon, share, of }: Load) {
    this.engine ??= await Engine.create();
    this.engine.load(input, horizon, share, of);
  }
  async step({ close, open }: Step): Promise<Reply> {
    const value = close ? this.engine!.close(close.me, close.pass, close.lines) : 0;
    return { value, lines: open ? this.engine!.open(open.me, open.pass) : null };
  }
  async report() {
    return this.engine!.report();
  }
  stop() {
    this.engine = null;
  }
}

export interface SolveOptions {
  iterations: number;
  /** Resuelve otra vez por otro camino y anota en `sway` cuánto cambia cada cifra. */
  stress?: boolean;
  /** Tiempo máximo, en ms. Si no caben todas las vueltas se hacen menos, y lo que no se asiente se marca. */
  budget?: number;
  /** Vueltas como mucho, para comprobar lo mismo sin depender de lo rápido que sea el equipo. */
  most?: number;
  progress?: (done: number) => void;
}

/** Momentos en los que se fotografían los EV para ver si siguen moviéndose. */
const SHOTS = [0.6, 0.8, 1];
const LEAST = 30;
const EXTRA = 2;
/**
 * Hay dos formas de medir una jugada: seguir después la estrategia media, o jugar lo mejor contra la
 * del rival. La primera no tiene sesgo, pero solo vale si mi mano usa esa jugada; la segunda vale
 * siempre y exagera un poco. La diferencia entre las dos también delata una cifra sin asentar, y se
 * le permite GAP veces más que a lo que se mueve.
 */
const USED = 0.05;
const GAP = 1.5;

/** Cuánto se mueve como mucho cada clase de mano al repetir. */
const SHAKE = 0.02;
/**
 * La misma situación por otro camino: cada clase de mano hasta un 2 % más o menos presente, siempre igual,
 * y sin el temblor que elige entre equilibrios. Lo que está bien determinado apenas cambia; lo que depende
 * de a cuál de varias soluciones igual de buenas se llegue, salta. Los rangos se mueven por clases, y no por
 * manos, para conservar la simetría de palos con la que ahorra el motor.
 */
function shaken(s: Situation): Situation {
  const move = (range: ArrayLike<number>, seed: number) => Float32Array.from(range, (w, i) => {
    const [a, b] = [COMBO_A[i], COMBO_B[i]];
    let x = Math.imul(rankOf(a) * 13 + rankOf(b) + (suitOf(a) === suitOf(b) ? 200 : 0) + 1, 0x9e3779b1) ^ Math.imul(seed + 1, 0x85ebca6b);
    x = Math.imul(x ^ (x >>> 15), 0x2c1b3c6d);
    x ^= x >>> 13;
    return w * (1 + SHAKE * (((x >>> 0) / 2 ** 32) * 2 - 1));
  });
  return { ...s, ranges: [move(s.ranges[0], 0), move(s.ranges[1], 1)], calm: true };
}

/** Resuelve una situación y, si se pide, comprueba qué cifras aguantan. */
export async function solve(arms: readonly Arm[], situation: Situation, { stress = false, budget, progress, ...rest }: SolveOptions): Promise<Solution> {
  if (!stress) return run(arms, situation, { ...rest, budget, progress });
  const half = budget === undefined ? undefined : budget / 2;
  const main = await run(arms, situation, { ...rest, budget: half, progress: (x) => progress?.(x / 2) });
  const other = await run(arms, shaken(situation), { iterations: main.iterations, budget: half, progress: (x) => progress?.((1 + x) / 2) });
  for (const [node, d] of main.decisions) {
    const { ev } = other.decisions.get(node)!;
    d.sway.forEach((sway, m) => sway.forEach((_, i) => (sway[i] = Math.abs(d.ev[m][i] - ev[m][i]))));
  }
  return { ...main, cut: main.cut || other.cut, stress: true, ms: main.ms + other.ms };
}

/**
 * Resuelve una situación entre varios. Todos llevan la misma calle de partida y cada uno unas cartas
 * siguientes; en cada media vuelta suman lo que vale cada línea.
 */
async function run(all: readonly Arm[], situation: Situation, { iterations, budget, most = iterations, progress }: SolveOptions): Promise<Solution> {
  const start = performance.now();
  // En el river no quedan cartas que repartir.
  const arms = situation.board.length === 5 ? all.slice(0, 1) : all;
  const input = encode(situation);
  const load = (horizon: number) => Promise.all(arms.map((a, share) => a.load({ input, horizon, share, of: arms.length })));
  let pending: Step["close"];
  const pass = async (me: 0 | 1, kind: Pass): Promise<number> => {
    const close = pending;
    const replies = await Promise.all(arms.map((a) => a.step({ close, open: { me, pass: kind } })));
    const lines = replies[0].lines!;
    for (const { lines: more } of replies.slice(1)) for (let i = 0; i < lines.length; i++) lines[i] += more![i];
    pending = { me, pass: kind, lines };
    return replies[0].value;
  };
  const settle = async () => {
    const close = pending;
    pending = undefined;
    return (await Promise.all(arms.map((a) => a.step({ close }))))[0].value;
  };

  let total = Math.min(iterations, most);
  await load(total);
  if (budget !== undefined) {
    // Dos vueltas de prueba dicen cuántas caben; el descuento del motor depende de ese número.
    for (let i = 0; i < 2; i++) for (const me of [0, 1] as const) await pass(me, TRAIN);
    await settle();
    const now = performance.now();
    const each = (now - start) / 3;
    total = Math.max(LEAST, Math.min(total, Math.floor((budget - (now - start)) / each) - 4));
    await load(total);
  }

  const look = async (kind: Pass) => {
    await settle();
    await pass(0, kind);
    const mine = await pass(1, kind);
    const his = await settle();
    return { sum: mine + his, decisions: decode(await arms[0].report()) };
  };
  const shots: Map<number, Decision>[] = [];
  let error = Infinity;
  let done = 0;
  const targets = SHOTS.map((at) => Math.round(at * total));
  for (let k = 0; k < targets.length; k++) {
    for (; done < targets[k]; done++) {
      for (const me of [0, 1] as const) await pass(me, TRAIN);
      if (done % 5 === 4) progress?.(Math.min(1, (done + 1) / total));
    }
    const before = error;
    const { sum, decisions } = await look(BEST);
    error = (sum - situation.pot) / 2 / situation.pot;
    shots.push(decisions);
    // El error debería bajar siempre; si al final sube, se sigue un poco más en lugar de dar eso por bueno.
    if (k === targets.length - 1 && error > before && targets.length < SHOTS.length + EXTRA && budget === undefined) targets.push(Math.round(done * 1.25));
  }
  const decisions = shots[shots.length - 1];
  const { decisions: plain } = await look(AVERAGE);
  for (const [node, d] of decisions) {
    const before = shots.slice(-SHOTS.length, -1).map((s) => s.get(node)!);
    d.ev.forEach((ev, m) => {
      const mean = plain.get(node)!.ev[m];
      for (let i = 0; i < ev.length; i++) {
        const moved = Math.max(...before.map((b) => Math.abs(b.ev[m][i] - ev[i])));
        d.doubt[m][i] = Math.max(moved, Math.abs(ev[i] - mean[i]) / GAP);
        if (d.play[m][i] > USED) ev[i] = mean[i];
      }
    });
  }
  return { situation, decisions, error, iterations: done, cut: done < iterations, stress: false, ms: performance.now() - start };
}
