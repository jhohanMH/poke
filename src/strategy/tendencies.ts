import { ASSUMPTIONS } from "./assumptions";
import { act, logistic, logit, multipliers, NEUTRAL, type NodePolicy, type Tilt } from "./policy";
import type { MoveKind } from "./betting";

/**
 * Lo que se sabe de cómo juega un rival. No es una etiqueta: son dos distribuciones de
 * probabilidad que se mueven con cada acción observada y se aflojan un poco en cada mano, por si
 * ha cambiado de forma de jugar.
 *
 * Ante una apuesta solo intervienen «se retira» y «sube»; cuando puede apostar, «farolea» y
 * «apuesta con valor». Por eso bastan dos rejillas de dos dimensiones y la actualización es exacta.
 */
export interface Beliefs {
  /** Retirarse × subir. */
  facing: Float64Array;
  /** Farol × valor. */
  betting: Float64Array;
  /** Oportunidades de entrar en la mano y veces que entró. */
  entered: { chances: number; times: number };
  /** Todo lo observado, para poder auditarlo. */
  seen: readonly Evidence[];
  hand: number;
}

export type TrendKey = keyof Tilt;

export interface Evidence {
  hand: number;
  street: number;
  action: MoveKind;
  /** Probabilidad que daba la referencia a cada opción, con el rango que se le suponía. */
  expected: Partial<Record<MoveKind, number>>;
  /** Si enseñó la mano: si apostaba por valor o de farol. */
  shown: "value" | "bluff" | null;
}

const STEP = 0.2;
const SIZE = 25;
const HALF = (SIZE - 1) / 2;
export const AXIS = Float64Array.from({ length: SIZE }, (_, i) => (i - HALF) * STEP);

const PRIOR = (() => {
  const one = AXIS.map((x) => Math.exp(-0.5 * (x / ASSUMPTIONS.spread) ** 2));
  const grid = new Float64Array(SIZE * SIZE);
  for (let i = 0; i < SIZE; i++) for (let j = 0; j < SIZE; j++) grid[i * SIZE + j] = one[i] * one[j];
  return normalise(grid);
})();

function normalise(p: Float64Array): Float64Array {
  let sum = 0;
  for (const x of p) sum += x;
  return p.map((x) => x / sum);
}

export const stranger = (): Beliefs => ({ facing: PRIOR, betting: PRIOR, entered: { chances: 0, times: 0 }, seen: [], hand: 0 });

/** Empieza otra mano: una pequeña parte de lo aprendido deja de darse por seguro. */
export function nextHand(b: Beliefs): Beliefs {
  const { change } = ASSUMPTIONS;
  const loosen = (p: Float64Array) => p.map((x, i) => (1 - change) * x + change * PRIOR[i]);
  return { ...b, facing: loosen(b.facing), betting: loosen(b.betting), hand: b.hand + 1 };
}

export interface Observation {
  policy: NodePolicy;
  /** Con qué peso llegaba cada mano al nodo. */
  reach: ArrayLike<number>;
  /** Movimiento elegido. */
  move: number;
  street: number;
  /** Posición de la mano que enseñó después, si se vio. */
  shown?: number;
}

/** Verosimilitud de lo observado en cada punto de la rejilla que corresponde. */
function likelihood({ policy, reach, move, shown }: Observation): Float64Array {
  const { moves, odds, n, strong } = policy;
  const k = moves.length;
  const out = new Float64Array(SIZE * SIZE);
  const facing = moves.some((m) => m.kind === "fold");
  const from = shown ?? 0;
  const to = shown === undefined ? n : shown + 1;
  if (facing) {
    for (let x = 0; x < SIZE; x++)
      for (let y = 0; y < SIZE; y++) {
        const [t] = multipliers(policy, { ...NEUTRAL, fold: AXIS[x], raise: AXIS[y] });
        let p = 0;
        for (let i = from; i < to; i++) {
          const w = shown === undefined ? reach[i] : 1;
          if (!w) continue;
          let sum = 0;
          for (let m = 0; m < k; m++) sum += odds[m * n + i] * t[m];
          p += (w * odds[move * n + i] * t[move]) / sum;
        }
        out[x * SIZE + y] = p;
      }
    return out;
  }
  // Cada mano depende de una sola tendencia, según apueste por valor o de farol.
  const parts = [new Float64Array(SIZE), new Float64Array(SIZE)];
  for (const s of [0, 1])
    for (let x = 0; x < SIZE; x++) {
      const t = multipliers(policy, { ...NEUTRAL, bluff: AXIS[x], value: AXIS[x] })[s];
      let p = 0;
      for (let i = from; i < to; i++) {
        if (strong[i] !== s) continue;
        const w = shown === undefined ? reach[i] : 1;
        if (!w) continue;
        let sum = 0;
        for (let m = 0; m < k; m++) sum += odds[m * n + i] * t[m];
        p += (w * odds[move * n + i] * t[move]) / sum;
      }
      parts[s][x] = p;
    }
  for (let x = 0; x < SIZE; x++) for (let y = 0; y < SIZE; y++) out[x * SIZE + y] = parts[0][x] + parts[1][y];
  return out;
}

/** Actualiza la lectura con una acción del rival. */
export function observe(b: Beliefs, o: Observation): Beliefs {
  const key = o.policy.moves.some((m) => m.kind === "fold") ? "facing" : "betting";
  const l = likelihood(o);
  const posterior = normalise(b[key].map((p, i) => p * l[i]));
  if (!Number.isFinite(posterior[0])) return b;
  const action = o.policy.moves[o.move].kind;
  const evidence: Evidence = {
    hand: b.hand, street: o.street, action, expected: expectations(o.policy, o.reach),
    shown: o.shown === undefined || action !== "bet" ? null : o.policy.strong[o.shown] ? "value" : "bluff",
  };
  return { ...b, [key]: posterior, seen: [...b.seen, evidence] };
}

/** Frecuencia de referencia de cada tipo de acción en un nodo. */
export function expectations(policy: NodePolicy, reach: ArrayLike<number>, tilt: Tilt = NEUTRAL): Partial<Record<MoveKind, number>> {
  const { moves, n } = policy;
  const probs = moves.map(() => new Float64Array(n));
  act(policy, tilt, probs);
  let total = 0;
  for (let i = 0; i < n; i++) total += reach[i];
  const out: Partial<Record<MoveKind, number>> = {};
  moves.forEach((m, k) => {
    let s = 0;
    for (let i = 0; i < n; i++) s += probs[k][i] * reach[i];
    out[m.kind] = (out[m.kind] ?? 0) + (total > 0 ? s / total : 0);
  });
  return out;
}

/**
 * Evidencia sin detalle de las manos: `times` veces de `chances`, cuando la referencia sería
 * `reference`. Sirve para lo que se cuenta en una grabación o de memoria.
 */
export function observeCount(b: Beliefs, key: TrendKey, chances: number, times: number, reference: number): Beliefs {
  if (chances <= 0) return b;
  if (times < 0 || times > chances || !(reference > 0 && reference < 1)) throw new RangeError("Recuento imposible");
  const base = logit(reference);
  const l = AXIS.map((x) => {
    const p = logistic(base + x);
    return times * Math.log(p) + (chances - times) * Math.log(1 - p);
  });
  const top = Math.max(...l);
  const first = key === "fold" || key === "bluff";
  const grid = key === "fold" || key === "raise" ? "facing" : "betting";
  const posterior = normalise(b[grid].map((p, i) => p * Math.exp(l[first ? Math.floor(i / SIZE) : i % SIZE] - top)));
  const kind: MoveKind = key === "fold" ? "fold" : key === "raise" ? "raise" : "bet";
  const seen: Evidence[] = Array.from({ length: chances }, (_, i) => ({
    hand: b.hand, street: 0, action: i < times ? kind : kind === "bet" ? "check" : "call", expected: { [kind]: reference }, shown: null,
  }));
  return { ...b, [grid]: posterior, seen: [...b.seen, ...seen] };
}

/** Suma una oportunidad de entrar en la mano. */
export const observeEntry = (b: Beliefs, played: boolean): Beliefs => ({
  ...b, entered: { chances: b.entered.chances + 1, times: b.entered.times + (played ? 1 : 0) },
});

/** Ancho de rango tras mezclar el supuesto con lo que se le ha visto jugar. */
export const widthFrom = (b: Beliefs, assumed: number) =>
  (assumed * ASSUMPTIONS.rangeWeight + b.entered.times) / (ASSUMPTIONS.rangeWeight + b.entered.chances);

export interface Trend {
  key: TrendKey;
  mean: number;
  /** Intervalo del 80 %. */
  low: number;
  high: number;
  /** Probabilidad de que lo haga más que la referencia. */
  more: number;
}

const marginal = (b: Beliefs, key: TrendKey) => {
  const grid = key === "fold" || key === "raise" ? b.facing : b.betting;
  const first = key === "fold" || key === "bluff";
  const out = new Float64Array(SIZE);
  grid.forEach((p, i) => (out[first ? Math.floor(i / SIZE) : i % SIZE] += p));
  return out;
};

/** Valor del eje que deja por debajo una probabilidad `q`, interpolando dentro de cada celda. */
function quantile(p: ArrayLike<number>, q: number): number {
  let sum = 0;
  for (let i = 0; i < SIZE; i++) {
    if (sum + p[i] >= q && p[i] > 0) return AXIS[i] + ((q - sum) / p[i] - 0.5) * STEP;
    sum += p[i];
  }
  return AXIS[SIZE - 1];
}

export function trend(b: Beliefs, key: TrendKey): Trend {
  const p = marginal(b, key);
  let mean = 0;
  let more = p[HALF] / 2;
  for (let i = 0; i < SIZE; i++) {
    mean += p[i] * AXIS[i];
    if (i > HALF) more += p[i];
  }
  return { key, mean, low: quantile(p, 0.1), high: quantile(p, 0.9), more };
}

export const meanTilt = (b: Beliefs): Tilt => ({
  fold: trend(b, "fold").mean, raise: trend(b, "raise").mean, bluff: trend(b, "bluff").mean, value: trend(b, "value").mean,
});

/**
 * Versiones del rival compatibles con lo visto, todas igual de probables. Es una muestra fija, no
 * aleatoria: el mismo historial da siempre el mismo análisis.
 */
export function versions(b: Beliefs, count: number): Tilt[] {
  // Sucesión de baja discrepancia en cuatro dimensiones (Roberts, 2018).
  const G = 1.1673039782614187;
  const u = (i: number, d: number) => (0.5 + (i + 1) / G ** d) % 1;
  const draw = (grid: Float64Array, p: number, q: number): [number, number] => {
    const rows = new Float64Array(SIZE);
    grid.forEach((x, i) => (rows[Math.floor(i / SIZE)] += x));
    const x = quantile(rows, p);
    const r = Math.max(0, Math.min(SIZE - 1, Math.round(x / STEP) + HALF));
    const row = grid.subarray(r * SIZE, (r + 1) * SIZE);
    let sum = 0;
    for (const v of row) sum += v;
    return [x, quantile(row.map((v) => v / sum), q)];
  };
  return Array.from({ length: count }, (_, i) => {
    const [fold, raise] = draw(b.facing, u(i, 1), u(i, 2));
    const [bluff, value] = draw(b.betting, u(i, 3), u(i, 4));
    return { fold, raise, bluff, value };
  });
}

/**
 * Probabilidad de que una tendencia pase de `x` (en logit frente a la referencia), por arriba o por
 * abajo. null si no se le ha visto ninguna decisión de ese tipo.
 */
export function beyond(b: Beliefs, key: TrendKey, x: number, above: boolean): number | null {
  const kind = key === "fold" ? "fold" : key === "raise" ? "raise" : "bet";
  if (!b.seen.some((e) => e.expected[kind] !== undefined)) return null;
  const p = marginal(b, key);
  // Dentro de cada celda se reparte por igual, para que el resultado no dé saltos.
  let more = 0;
  for (let i = 0; i < SIZE; i++) more += p[i] * Math.max(0, Math.min(1, (AXIS[i] - x) / STEP + 0.5));
  return above ? more : 1 - more;
}

export interface Tally {
  chances: number;
  times: number;
  /** Veces que lo habría hecho la referencia en las mismas ocasiones. */
  expected: number;
}

/** Recuento de lo observado frente a lo esperable, para enseñarlo tal cual. */
export function tally(b: Beliefs, kind: "fold" | "raise" | "bet"): Tally {
  const out = { chances: 0, times: 0, expected: 0 };
  for (const e of b.seen) {
    const reference = e.expected[kind];
    if (reference === undefined) continue;
    out.chances++;
    out.expected += reference;
    if (e.action === kind) out.times++;
  }
  return out;
}

/** Apuestas que acabaron enseñándose, separadas en valor y farol. */
export const shownBets = (b: Beliefs) => ({
  value: b.seen.filter((e) => e.shown === "value").length,
  bluff: b.seen.filter((e) => e.shown === "bluff").length,
});
