import { rankOf, suitOf } from "@/shared/cards";
import { COMBO_A, COMBO_B } from "@/worker/equity";
import { AVERAGE, BEST, Engine, TRAIN, type Pass } from "./engine";
import { decode, encode, type Decision, type Situation, type Solution } from "./situation";

export interface Load {
  input: Float64Array;
  horizon: number;
  /** De qué parte de las cartas siguientes se ocupa, de 0 a 1. */
  from: number;
  to: number;
}
/** Cierra una pasada con la suma de todos y abre la siguiente, en un solo viaje. */
export interface Step {
  close?: { me: 0 | 1; pass: Pass; lines: Float64Array };
  open?: { me: 0 | 1; pass: Pass };
}
export interface Reply {
  value: number;
  lines: Float64Array | null;
  /** Lo que tardó en hacerlo, sin contar lo que esperó. */
  ms: number;
}

/** Quien hace una parte del cálculo: el propio hilo o un worker. */
export interface Arm {
  /** Cuánto trabajo hace por ms en comparación con los demás. Se aprende calculando: ver `run`. */
  speed: number;
  load(job: Load): Promise<void>;
  /** Cambia las vueltas previstas sin perder las dadas. */
  plan(horizon: number): Promise<void>;
  step(step: Step): Promise<Reply>;
  report(): Promise<Float32Array>;
  stop(): void;
}

export class LocalArm implements Arm {
  speed = 1;
  private engine: Engine | null = null;
  /** Tras un fallo dentro del motor, como quedarse sin memoria, la instancia ya no vale: la próxima vez se crea otra. */
  private run<T>(work: (engine: Engine) => T): T {
    if (!this.engine) throw new Error("El motor no tiene ninguna situación cargada");
    try {
      return work(this.engine);
    } catch (e) {
      this.engine = null;
      throw e;
    }
  }
  async load({ input, horizon, from, to }: Load) {
    this.engine ??= await Engine.create();
    this.run((e) => e.load(input, horizon, from, to));
  }
  async plan(horizon: number) {
    this.run((e) => e.plan(horizon));
  }
  async step({ close, open }: Step): Promise<Reply> {
    const start = performance.now();
    return this.run((e) => {
      const value = close ? e.close(close.me, close.pass, close.lines) : 0;
      const lines = open ? e.open(open.me, open.pass) : null;
      return { value, lines, ms: performance.now() - start };
    });
  }
  async report() {
    return this.run((e) => e.report());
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

/** Vueltas de prueba con las que se mira si el reparto va descompensado, y a partir de cuánto se rehace. */
const TRIAL = 3;
const LOPSIDED = 1.25;
/** Nadie se queda sin nada: si no, no se sabría si después va más rápido. */
const LEAST_SPEED = 0.1;
/** La parte de cada uno, según su velocidad. */
export function split(arms: readonly Arm[]): { from: number; to: number }[] {
  const all = arms.reduce((s, a) => s + a.speed, 0);
  let at = 0;
  return arms.map((a, i) => ({ from: at, to: (at = i === arms.length - 1 ? 1 : at + a.speed / all) }));
}

/**
 * Resuelve una situación entre varios. Todos llevan la misma calle de partida y cada uno unas cartas
 * siguientes; en cada media vuelta suman lo que vale cada línea.
 *
 * En un móvil unos núcleos van tres veces más rápido que otros, y a partes iguales todos esperan al más lento.
 * Por eso cada uno lleva las cartas que le tocan por su velocidad, que se mide sobre la marcha. El resultado
 * es el mismo, bit a bit, se reparta como se reparta.
 */
async function run(all: readonly Arm[], situation: Situation, { iterations, budget, most = iterations, progress, rough = false, signal }: SolveOptions): Promise<Solution> {
  const start = performance.now();
  // En el river no quedan cartas que repartir: basta el más rápido.
  const arms = situation.board.length === 5 ? [all.reduce((a, b) => (b.speed > a.speed ? b : a))] : all;
  const input = encode(situation);
  let parts = split(arms);
  /** Tiempo que lleva trabajando cada uno desde que se repartieron las cartas. */
  let busy = arms.map(() => 0);
  let pending: Step["close"];
  const pass = async (me: 0 | 1, kind: Pass): Promise<number> => {
    if (signal?.aborted) throw new Aborted();
    const close = pending;
    const replies = await Promise.all(arms.map((a) => a.step({ close, open: { me, pass: kind } })));
    replies.forEach((r, i) => (busy[i] += r.ms));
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
  const deal = async () => {
    parts = split(arms);
    busy = arms.map(() => 0);
    done = 0;
    pending = undefined;
    const begun = performance.now();
    await Promise.all(arms.map((a, i) => a.load({ input, horizon: total, ...parts[i] })));
    return performance.now() - begun;
  };
  /** Apunta lo rápido que ha ido cada uno, en partes del trabajo por ms y por vuelta. */
  const measure = () => {
    const speeds = parts.map(({ from, to }, i) => ((to - from) * done) / Math.max(busy[i], 1e-3));
    const top = Math.max(...speeds);
    arms.forEach((a, i) => (a.speed = Math.max(speeds[i] / top, LEAST_SPEED)));
    return { now: Math.max(...busy) / done, best: 1 / speeds.reduce((a, b) => a + b, 0) };
  };
  const loading = await deal();
  /** Vueltas que caben según lo que han tardado las últimas. Al final hay que evaluar, que cuesta como otras tres. */
  const fit = async (from: number, since: number) => {
    await settle();
    const now = performance.now();
    const more = Math.floor((budget! - (now - start)) / ((now - since) / (done - from))) - (rough ? 3 : 8);
    total = Math.max(rough ? LEAST.rough : LEAST.whole, done, Math.min(iterations, most, done + more));
    await Promise.all(arms.map((a) => a.plan(total)));
  };
  if (arms.length > 1 && total > 4 * TRIAL) {
    while (done < TRIAL) await train();
    const { now, best } = measure();
    // Volver a empezar cuesta otra carga y las vueltas de prueba: solo si se recupera con creces.
    if (now > LOPSIDED * best && (now - best) * (total - done) > 2 * (loading + best * done)) await deal();
  }
  if (budget !== undefined) {
    const ready = performance.now();
    const from = done;
    await train();
    await train();
    await fit(from, ready);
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
  // Para el siguiente cálculo se parte de lo aprendido en este.
  if (arms.length > 1) measure();
  return { situation, decisions, error, iterations: done, rough, thin: null, cut: done < iterations, stress: false, ms: performance.now() - start };
}
