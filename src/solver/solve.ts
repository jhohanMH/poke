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
  /** Cambia las vueltas previstas sin perder las dadas. */
  plan(horizon: number): Promise<void>;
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
  async plan(horizon: number) {
    this.engine!.plan(horizon);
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
  /** Solo hace falta saber qué jugada es mejor: pocas vueltas y ninguna cifra. */
  rough?: boolean;
  /** Para dejarlo a medias si ya nadie espera la respuesta. */
  signal?: { readonly aborted: boolean };
}

export class Aborted extends Error {
  constructor() {
    super("Cálculo interrumpido");
  }
}

/** Momentos en los que se fotografían los EV para ver si siguen moviéndose. */
const SHOTS = [0.6, 0.8, 1];
/** Vueltas mínimas aunque no quepan en el tiempo pedido: con 12, hacer caso al veredicto rápido costaba diez veces más. */
export const LEAST = { rough: 20, whole: 30 } as const;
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
  const other = await run(arms, shaken(situation), { iterations: main.iterations, signal: rest.signal, budget: half, progress: (x) => progress?.((1 + x) / 2) });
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
async function run(all: readonly Arm[], situation: Situation, { iterations, budget, most = iterations, progress, rough = false, signal }: SolveOptions): Promise<Solution> {
  const start = performance.now();
  // En el river no quedan cartas que repartir.
  const arms = situation.board.length === 5 ? all.slice(0, 1) : all;
  const input = encode(situation);
  let pending: Step["close"];
  const pass = async (me: 0 | 1, kind: Pass): Promise<number> => {
    if (signal?.aborted) throw new Aborted();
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
  let done = 0;
  const train = async () => {
    for (const me of [0, 1] as const) await pass(me, TRAIN);
    done++;
  };
  await Promise.all(arms.map((a, share) => a.load({ input, horizon: total, share, of: arms.length })));
  /** Vueltas que caben según lo que han tardado las últimas. Al final hay que evaluar, que cuesta como otras tres. */
  const fit = async (from: number, since: number) => {
    await settle();
    const now = performance.now();
    const more = Math.floor((budget! - (now - start)) / ((now - since) / (done - from))) - (rough ? 3 : 8);
    total = Math.max(rough ? LEAST.rough : LEAST.whole, done, Math.min(iterations, most, done + more));
    await Promise.all(arms.map((a) => a.plan(total)));
  };
  if (budget !== undefined) {
    const ready = performance.now();
    await train();
    await train();
    await fit(0, ready);
    // Las primeras vueltas son las más lentas, porque el navegador aún está optimizando el motor: se vuelve a contar.
    const [at, since] = [done, performance.now()];
    while (done < total / 2) await train();
    if (done > at) await fit(at, since);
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
  const targets = (rough ? SHOTS.slice(-1) : SHOTS).map((at) => Math.round(at * total));
  for (let k = 0; k < targets.length; k++) {
    while (done < targets[k]) {
      await train();
      if (done % 5 === 0) progress?.(Math.min(1, done / total));
    }
    const before = error;
    const { sum, decisions } = await look(BEST);
    error = (sum - situation.pot) / 2 / situation.pot;
    shots.push(decisions);
    // El error debería bajar siempre; si al final sube, se sigue un poco más en lugar de dar eso por bueno.
    if (!rough && k === targets.length - 1 && error > before && targets.length < SHOTS.length + EXTRA && budget === undefined) targets.push(Math.round(done * 1.25));
  }
  const decisions = shots[shots.length - 1];
  const { decisions: plain } = await look(AVERAGE);
  for (const [node, d] of decisions) {
    const before = shots.slice(-SHOTS.length, -1).map((s) => s.get(node)!);
    d.ev.forEach((ev, m) => {
      const mean = plain.get(node)!.ev[m];
      for (let i = 0; i < ev.length; i++) {
        const moved = before.reduce((x, b) => Math.max(x, Math.abs(b.ev[m][i] - ev[i])), 0);
        d.doubt[m][i] = Math.max(moved, Math.abs(ev[i] - mean[i]) / GAP);
        if (d.play[m][i] > USED) ev[i] = mean[i];
      }
    });
  }
  return { situation, decisions, error, iterations: done, rough, thin: null, cut: done < iterations, stress: false, ms: performance.now() - start };
}
