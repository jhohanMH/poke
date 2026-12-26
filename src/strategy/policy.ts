import type { Move } from "./betting";

/**
 * Tendencias del rival, en logit de la frecuencia con que hace algo: 0 = como la referencia;
 * positivo = lo hace más. Sumar 1 convierte una frecuencia del 50 % en un 73 %.
 */
export interface Tilt {
  /** Se retira ante una apuesta. */
  fold: number;
  /** Sube ante una apuesta. */
  raise: number;
  /** Apuesta sin mano. */
  bluff: number;
  /** Apuesta con mano. */
  value: number;
}
export const NEUTRAL: Tilt = { fold: 0, raise: 0, bluff: 0, value: 0 };

/** Cómo actúa un jugador en un nodo. */
export interface NodePolicy {
  moves: readonly Move[];
  /** Peso relativo de cada opción, movimiento × mano. Dentro de una mano solo importa la proporción. */
  odds: Float64Array;
  n: number;
  /** Manos que apuestan por valor: ganan a más de la mitad de lo que las pagaría. */
  strong: Uint8Array;
  /** Cuánto hay que empujar cada mano para que se mueva así la frecuencia del rango. */
  shift?: Partial<Record<keyof Tilt, Float64Array>>;
}

export const logistic = (x: number) => 1 / (1 + Math.exp(-x));
export const logit = (p: number) => Math.log(p / (1 - p));

const KNOTS = 9;
const GAP = 0.6;
const MIDDLE = (KNOTS - 1) / 2;
/** Lo decidida que puede estar una mano, en logit, y grupos en que se reparten. */
const REACH = 32;
const BINS = 6 * REACH + 1;

function push(policy: NodePolicy, key: keyof Tilt, x: number): number {
  const table = policy.shift?.[key];
  if (!table || x === 0) return x;
  const at = x / GAP + MIDDLE;
  const i = Math.max(0, Math.min(KNOTS - 2, Math.floor(at)));
  return table[i] + (at - i) * (table[i + 1] - table[i]);
}

/**
 * Una tendencia se define sobre la frecuencia global, que es lo que se observa: «se retira 7 de 10
 * veces cuando lo normal serían 5». Aquí se busca el empujón por mano que lo consigue. Las manos
 * dudosas cambian primero y las claras casi no se mueven.
 */
export function calibrate(policy: NodePolicy, reach: ArrayLike<number>): NodePolicy["shift"] {
  const { moves, odds, n, strong } = policy;
  const table = (kind: Move["kind"], only: 0 | 1 | null) => {
    if (!moves.some((m) => m.kind === kind)) return undefined;
    // Las manos se juntan por lo decididas que están: así el ajuste cuesta lo mismo con 100 que con 1000.
    const weight = new Float64Array(BINS);
    const place = new Float64Array(BINS);
    let all = 0;
    let done = 0;
    for (let i = 0; i < n; i++) {
      if (!reach[i] || (only !== null && strong[i] !== only)) continue;
      let yes = 0;
      let no = 0;
      for (let m = 0; m < moves.length; m++) {
        if (moves[m].kind === kind) yes += odds[m * n + i];
        else no += odds[m * n + i];
      }
      const l = Math.max(-REACH, Math.min(REACH, Math.log(Math.max(yes, 1e-18) / Math.max(no, 1e-18))));
      const b = Math.round((l + REACH) * 3);
      weight[b] += reach[i];
      place[b] += reach[i] * l;
      all += reach[i];
      done += (reach[i] * yes) / (yes + no);
    }
    if (all <= 0) return undefined;
    const now = done / all;
    const base = logit(Math.max(0.005, Math.min(0.995, now)));
    const out = new Float64Array(KNOTS);
    for (const side of [-1, 1])
      for (let k = 1, x = 0; k <= MIDDLE; k++) {
        const goal = logistic(base + side * k * GAP);
        if ((goal - now) * side > 0)
          for (let round = 0; round < 40; round++) {
            let f = 0;
            let slope = 0;
            for (let b = 0; b < BINS; b++) {
              if (!weight[b]) continue;
              const p = logistic(place[b] / weight[b] + x);
              f += weight[b] * p;
              slope += weight[b] * p * (1 - p);
            }
            const miss = goal - f / all;
            if (Math.abs(miss) < 1e-4) break;
            // Paso acotado: con casi todas las manos decididas, la pendiente es mínima.
            x = Math.max(-REACH, Math.min(REACH, x + Math.max(-1.5, Math.min(1.5, (miss * all) / Math.max(slope, 1e-9)))));
          }
        out[MIDDLE + side * k] = x;
      }
    return out;
  };
  return { fold: table("fold", null), raise: table("raise", null), bluff: table("bet", 0), value: table("bet", 1) };
}

/** Lo que multiplica cada tendencia a cada movimiento, para manos sin valor y con valor. */
export function multipliers(policy: NodePolicy, tilt: Tilt): [Float64Array, Float64Array] {
  const [fold, raise, bluff, value] = (["fold", "raise", "bluff", "value"] as const).map((k) => push(policy, k, tilt[k]));
  const of = (strong: boolean) =>
    Float64Array.from(policy.moves, (m) => Math.exp(m.kind === "fold" ? fold : m.kind === "raise" ? raise : m.kind === "bet" ? (strong ? value : bluff) : 0));
  return [of(false), of(true)];
}

/** Probabilidad de cada movimiento por mano, inclinada por la lectura del rival. */
export function act(policy: NodePolicy, tilt: Tilt, out: Float64Array[]) {
  const { odds, n, strong } = policy;
  const k = policy.moves.length;
  const times = multipliers(policy, tilt);
  for (let i = 0; i < n; i++) {
    const t = times[strong[i]];
    let sum = 0;
    for (let m = 0; m < k; m++) sum += out[m][i] = odds[m * n + i] * t[m];
    for (let m = 0; m < k; m++) out[m][i] /= sum;
  }
}
