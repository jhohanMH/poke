import { icm } from "@/strategy/icm";
import data from "./data/preflop-equity.json";
import { CLASS_COMBOS, CLASS_OF_COMBO } from "./hand-index";
import { COMBO_A, COMBO_B } from "@/worker/equity";

/**
 * All-in o fold preflop con 2 a 9 jugadores, ante y, si se quiere, premios. Calcula un equilibrio
 * aproximado de ESTE juego: el primero que entra lo hace con todo, quien paga cierra la mano y
 * nadie sube menos. No hay limps, subidas normales ni un tercer jugador en el bote.
 */
export interface TableInput {
  /** En ciegas grandes y por orden de actuación: el último es la ciega grande y el anterior la pequeña. */
  stacks: readonly number[];
  /** Ante de cada jugador, en ciegas grandes. */
  ante: number;
  /** Premios que quedan por repartir. Sin ellos cada ficha vale lo mismo. */
  prizes?: readonly number[];
}

export interface TableSolution {
  /** Frecuencia de all-in de cada posición si nadie ha entrado; null en la ciega grande. */
  push: (Float64Array | null)[];
  /** call[quien paga][quien empuja]. */
  call: (Float64Array | null)[][];
  /** Lo que más ganaría cualquiera cambiando de estrategia, en ciegas o en fracción de los premios. */
  gain: number;
  iterations: number;
}

const N = 169;
const EQUITY = (() => {
  const bytes = Uint8Array.from(atob(data.upperTriangle), (c) => c.charCodeAt(0));
  const packed = new Uint16Array(bytes.buffer);
  const out = new Float64Array(N * N);
  for (let i = 0, k = 0; i < N; i++)
    for (let j = i; j < N; j++, k++) {
      out[i * N + j] = packed[k] / 65535;
      out[j * N + i] = 1 - packed[k] / 65535;
    }
  for (let i = 0; i < N; i++) out[i * N + i] = 0.5;
  return out;
})();
/** Repartos posibles de dos clases sin compartir carta. */
const WAYS = (() => {
  const out = new Float64Array(N * N);
  for (let x = 0; x < 1326; x++)
    for (let y = 0; y < 1326; y++) {
      if (COMBO_A[x] === COMBO_A[y] || COMBO_A[x] === COMBO_B[y] || COMBO_B[x] === COMBO_A[y] || COMBO_B[x] === COMBO_B[y]) continue;
      out[CLASS_OF_COMBO[x] * N + CLASS_OF_COMBO[y]]++;
    }
  return out;
})();
const ROW = Float64Array.from({ length: N }, (_, i) => CLASS_COMBOS[i] * 1225);

export const preflopEquity = (a: number, b: number) => EQUITY[a * N + b];

/** Probabilidad de que un rango contenga la mano del otro y equity contra él, mano a mano. */
function against(range: Float64Array, weight: Float64Array, equity: Float64Array) {
  for (let i = 0; i < N; i++) {
    let w = 0;
    let e = 0;
    for (let j = 0, k = i * N; j < N; j++, k++) {
      const x = WAYS[k] * range[j];
      w += x;
      e += x * EQUITY[k];
    }
    weight[i] = w / ROW[i];
    equity[i] = w > 0 ? e / w : 0;
  }
}

/** Fichas finales según cómo acabe la mano. */
export function outcomes({ stacks, ante }: TableInput) {
  const n = stacks.length;
  const blind = (p: number) => (p === n - 1 ? 1 : p === n - 2 ? 0.5 : 0);
  const paid = stacks.map((s) => Math.min(s, ante));
  const posted = stacks.map((s, p) => Math.min(s - paid[p], blind(p)));
  const antes = paid.reduce((s, x) => s + x, 0);
  const base = stacks.map((s, p) => s - paid[p] - posted[p]);
  /** Todos se retiran y `i` se lleva lo que hay. */
  const steal = (i: number) => base.map((s, p) => (p === i ? s + posted[p] + antes + posted.reduce((a, x, q) => a + (q === i ? 0 : x), 0) : s));
  const showdown = (i: number, j: number, winner: number) => {
    const loser = winner === i ? j : i;
    const full = (p: number) => stacks[p] - paid[p];
    const at = Math.min(full(i), full(j));
    const dead = antes + posted.reduce((a, x, q) => a + (q === i || q === j ? 0 : x), 0);
    return base.map((s, p) => (p === winner ? full(p) + at + dead : p === loser ? full(p) - at : s));
  };
  return { steal, showdown };
}

export function solveTable(input: TableInput, { iterations = 400, target = 0 }: { iterations?: number; target?: number } = {}): TableSolution {
  const { stacks, prizes } = input;
  const n = stacks.length;
  if (n < 2 || n > 9) throw new RangeError("La mesa debe tener de 2 a 9 jugadores");
  if (stacks.some((s) => !(s > 0)) || !(input.ante >= 0)) throw new RangeError("Todos los stacks deben ser positivos");
  const purse = prizes?.reduce((s, x) => s + x, 0) ?? 0;
  const worth = (chips: number[]) => (prizes ? icm(chips, prizes).map((x) => x / purse) : chips);
  const { steal, showdown } = outcomes(input);
  const pairs = <T,>(make: (i: number, j: number) => T) => stacks.map((_, i) => stacks.map((_, j) => (j > i ? make(i, j) : null)));
  const uSteal = stacks.map((_, i) => worth(steal(i)));
  const uWin = pairs((i, j) => worth(showdown(i, j, i)));
  const uLose = pairs((i, j) => worth(showdown(i, j, j)));

  const push = stacks.map((_, i) => (i < n - 1 ? new Float64Array(N).fill(0.5) : null));
  const call = stacks.map((_, j) => stacks.map((_, i) => (i < j ? new Float64Array(N).fill(0.5) : null)));
  // Contra el rango que paga (visto por quien empuja) y contra el que empuja (visto por quien paga).
  const vector = () => pairs(() => ({ weight: new Float64Array(N), equity: new Float64Array(N) }));
  const versusCall = vector();
  const versusPush = vector();
  const mean = (p: Float64Array) => p.reduce((s, x, c) => s + x * CLASS_COMBOS[c], 0) / 1326;

  let gain = Infinity;
  let t = 0;
  const round = (step: number) => {
    for (let i = 0; i < n - 1; i++)
      for (let j = i + 1; j < n; j++) {
        against(call[j][i]!, versusCall[i][j]!.weight, versusCall[i][j]!.equity);
        against(push[i]!, versusPush[i][j]!.weight, versusPush[i][j]!.equity);
      }
    // Valor medio para cada uno de que `i` empuje, y de que la mano llegue sin abrir a `k`.
    const afterPush: number[][] = [];
    for (let i = 0; i < n - 1; i++) {
      const value = new Array<number>(n).fill(0);
      let open = 1;
      for (let j = i + 1; j < n; j++) {
        const p = open * mean(call[j][i]!);
        // Equity media del enfrentamiento, para los que solo miran.
        const { weight, equity } = versusCall[i][j]!;
        let e = 0;
        let w = 0;
        for (let c = 0; c < N; c++) {
          const x = CLASS_COMBOS[c] * push[i]![c] * weight[c];
          w += x;
          e += x * equity[c];
        }
        const eq = w > 0 ? e / w : 0.5;
        for (let q = 0; q < n; q++) value[q] += p * (eq * uWin[i][j]![q] + (1 - eq) * uLose[i][j]![q]);
        open *= 1 - mean(call[j][i]!);
      }
      for (let q = 0; q < n; q++) value[q] += open * uSteal[i][q];
      afterPush.push(value);
    }
    const unopened: number[][] = new Array(n);
    unopened[n - 1] = uSteal[n - 1];
    for (let k = n - 2; k >= 0; k--) {
      const p = mean(push[k]!);
      unopened[k] = afterPush[k].map((x, q) => p * x + (1 - p) * unopened[k + 1][q]);
    }

    let worst = 0;
    for (let i = 0; i < n - 1; i++) {
      const next = new Float64Array(N);
      let left = 0;
      for (let c = 0; c < N; c++) {
        let open = 1;
        let ev = 0;
        for (let j = i + 1; j < n; j++) {
          const { weight, equity } = versusCall[i][j]!;
          ev += open * weight[c] * (equity[c] * uWin[i][j]![i] + (1 - equity[c]) * uLose[i][j]![i]);
          open *= 1 - weight[c];
        }
        ev += open * uSteal[i][i];
        const d = ev - unopened[i + 1][i];
        next[c] = d > 0 ? 1 : 0;
        left += (CLASS_COMBOS[c] / 1326) * (Math.max(d, 0) - push[i]![c] * d);
      }
      worst = Math.max(worst, left);
      if (step) for (let c = 0; c < N; c++) push[i]![c] += step * (next[c] - push[i]![c]);
      // Quien puede pagar decide sabiendo que los de antes se retiraron.
      for (let j = i + 1; j < n; j++) {
        let open = 1;
        let fold = 0;
        for (let k = j + 1; k < n; k++) {
          const p = open * mean(call[k][i]!);
          const { weight, equity } = versusCall[i][k]!;
          let e = 0;
          let w = 0;
          for (let c = 0; c < N; c++) {
            const x = CLASS_COMBOS[c] * push[i]![c] * weight[c];
            w += x;
            e += x * equity[c];
          }
          const eq = w > 0 ? e / w : 0.5;
          fold += p * (eq * uWin[i][k]![j] + (1 - eq) * uLose[i][k]![j]);
          open *= 1 - mean(call[k][i]!);
        }
        fold += open * uSteal[i][j];
        const { weight, equity } = versusPush[i][j]!;
        const mine = call[j][i]!;
        let slack = 0;
        for (let c = 0; c < N; c++) {
          const d = equity[c] * uLose[i][j]![j] + (1 - equity[c]) * uWin[i][j]![j] - fold;
          slack += (CLASS_COMBOS[c] / 1326) * weight[c] * (Math.max(d, 0) - mine[c] * d);
          if (step) mine[c] += step * ((d > 0 ? 1 : 0) - mine[c]);
        }
        worst = Math.max(worst, slack);
      }
    }
    return worst;
  };
  while (t < iterations) {
    t++;
    const now = round(2 / (t + 2));
    if (t % 25 === 0) {
      gain = now;
      if (gain <= target) break;
    }
  }
  gain = round(0);
  return { push, call, gain, iterations: t };
}

/** Parte de las 1326 manos que juega una estrategia. */
export const playedShare = (p: ArrayLike<number>) => {
  let s = 0;
  for (let c = 0; c < N; c++) s += p[c] * CLASS_COMBOS[c];
  return s / 1326;
};
