import type { Card } from "@/shared/cards";
import {
  CARD_KEY,
  CARD_SUIT,
  FLUSH_BIAS,
  FLUSH_BITS,
  FLUSH_TABLE,
  evaluate7,
  lookupRanks,
} from "./evaluator";
import { createRng } from "./rng";

/** Peso 0..1 de cada una de las 1326 combinaciones (ver `comboIndex`). null = cualquier mano. */
export type ComboWeights = Float32Array | null;

export interface EquityInput {
  hero: readonly [Card, Card];
  board: readonly Card[];
  /** Un elemento por rival. */
  villains: readonly ComboWeights[];
  minSamples?: number;
  maxSamples?: number;
  /** Monte Carlo se detiene al alcanzar este error estándar. */
  targetStdError?: number;
  timeBudgetMs?: number;
  seed?: number;
}

export interface EquityOutput {
  win: number;
  tie: number;
  equity: number;
  stdError: number;
  method: "exact" | "monte-carlo";
  samples: number;
}

export const COMBO_A = new Uint8Array(1326);
export const COMBO_B = new Uint8Array(1326);
for (let b = 1, i = 0; b < 52; b++) {
  for (let a = 0; a < b; a++, i++) {
    COMBO_A[i] = a;
    COMBO_B[i] = b;
  }
}
export const comboIndex = (x: Card, y: Card) => (x < y ? (y * (y - 1)) / 2 + x : (x * (x - 1)) / 2 + y);

function validate({ hero, board, villains }: EquityInput) {
  const known = [...hero, ...board];
  if (known.some((c) => !Number.isInteger(c) || c < 0 || c > 51)) throw new RangeError("Carta fuera de rango");
  if (new Set(known).size !== known.length) throw new RangeError("Hay cartas repetidas");
  if (![0, 3, 4, 5].includes(board.length)) throw new RangeError("El tablero debe tener 0, 3, 4 o 5 cartas");
  if (villains.length < 1 || villains.length > 8) throw new RangeError("Se admiten de 1 a 8 rivales");
}

export function computeEquity(input: EquityInput): EquityOutput {
  validate(input);
  // Con flop o más y un rival hay como mucho 1.070.190 repartos: cabe en el presupuesto.
  if (input.villains.length === 1 && input.board.length >= 3) return exactHeadsUp(input);
  return monteCarlo(input);
}

const suitMask = (cards: ArrayLike<number>, n: number, s: number) => {
  let m = 0;
  for (let i = 0; i < n; i++) if ((cards[i] & 3) === s) m |= 1 << (cards[i] >> 2);
  return m;
};

function exactHeadsUp({ hero, board, villains }: EquityInput): EquityOutput {
  const weights = villains[0];
  const used = new Uint8Array(52);
  for (const c of [...hero, ...board]) used[c] = 1;

  const va = new Uint8Array(1326);
  const vb = new Uint8Array(1326);
  const vk = new Int32Array(1326);
  const vs = new Int32Array(1326);
  const vw = new Float64Array(1326);
  let n = 0;
  for (let i = 0; i < 1326; i++) {
    const w = weights ? weights[i] : 1;
    const a = COMBO_A[i];
    const b = COMBO_B[i];
    if (w <= 0 || used[a] || used[b]) continue;
    va[n] = a;
    vb[n] = b;
    vk[n] = CARD_KEY[a] + CARD_KEY[b];
    vs[n] = CARD_SUIT[a] + CARD_SUIT[b];
    vw[n++] = w;
  }
  if (!n) throw new RangeError("El rango del rival no tiene combinaciones posibles");

  const deck: number[] = [];
  for (let c = 0; c < 52; c++) if (!used[c]) deck.push(c);
  const full = new Uint8Array(5);
  full.set(board);
  let win = 0;
  let tie = 0;
  let total = 0;
  let samples = 0;

  const showdown = (x: number, y: number) => {
    const h = evaluate7(hero[0], hero[1], full[0], full[1], full[2], full[3], full[4]);
    let key = 0;
    let suits = FLUSH_BIAS;
    for (let i = 0; i < 5; i++) {
      key += CARD_KEY[full[i]];
      suits += CARD_SUIT[full[i]];
    }
    for (let i = 0; i < n; i++) {
      const a = va[i];
      const b = vb[i];
      if (a === x || b === x || a === y || b === y) continue;
      const hit = (suits + vs[i]) & FLUSH_BITS;
      let v: number;
      if (hit) {
        const s = (31 - Math.clz32(hit)) >> 2;
        let m = suitMask(full, 5, s);
        if ((a & 3) === s) m |= 1 << (a >> 2);
        if ((b & 3) === s) m |= 1 << (b >> 2);
        v = FLUSH_TABLE[m];
      } else v = lookupRanks(key + vk[i]);
      const w = vw[i];
      total += w;
      samples++;
      if (h > v) win += w;
      else if (h === v) tie += w;
    }
  };

  if (board.length === 5) showdown(-1, -1);
  else if (board.length === 4)
    for (const x of deck) {
      full[4] = x;
      showdown(x, -1);
    }
  else
    for (let i = 1; i < deck.length; i++)
      for (let j = 0; j < i; j++) {
        full[3] = deck[i];
        full[4] = deck[j];
        showdown(deck[i], deck[j]);
      }
  if (!total) throw new RangeError("El rango del rival no tiene combinaciones posibles");
  return {
    win: win / total,
    tie: tie / total,
    equity: (win + tie / 2) / total,
    stdError: 0,
    method: "exact",
    samples,
  };
}

interface Sampler {
  combos: Uint16Array;
  cumulative: Float64Array;
}

function sampler(weights: Float32Array, used: Uint8Array): Sampler {
  const combos: number[] = [];
  const cumulative: number[] = [];
  let sum = 0;
  for (let i = 0; i < 1326; i++) {
    if (weights[i] <= 0 || used[COMBO_A[i]] || used[COMBO_B[i]]) continue;
    sum += weights[i];
    combos.push(i);
    cumulative.push(sum);
  }
  if (!sum) throw new RangeError("El rango de un rival no tiene combinaciones posibles");
  return { combos: Uint16Array.from(combos), cumulative: Float64Array.from(cumulative) };
}

export function monteCarlo(input: EquityInput): EquityOutput {
  const job = equitySteps(input);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

// Un único generador conserva la semilla, la muestra y los acumuladores entre fotogramas.
export function* equitySteps(input: EquityInput): Generator<void, EquityOutput> {
  const { hero, board, villains } = input;
  const minSamples = input.minSamples ?? 10_000;
  const maxSamples = Math.max(minSamples, input.maxSamples ?? 200_000);
  const target = input.targetStdError ?? 0.002;
  const deadline = performance.now() + (input.timeBudgetMs ?? 40);
  const next = createRng(input.seed ?? 1);

  const base = new Uint8Array(52);
  for (const c of [...hero, ...board]) base[c] = 1;
  // Primero los rivales con rango y al final los aleatorios: así la distribución conjunta es exacta.
  const ranged = villains.filter((v): v is Float32Array => v !== null).map((v) => sampler(v, base));
  const players = villains.length;
  const used = new Uint8Array(52);
  const holes = new Uint8Array(players * 2);
  const full = new Uint8Array(5);
  full.set(board);

  const draw = () => {
    for (;;) {
      const c = ((next() * 52) / 4294967296) | 0;
      if (!used[c]) {
        used[c] = 1;
        return c;
      }
    }
  };
  const dealRanged = () => {
    for (let p = 0; p < ranged.length; p++) {
      const { combos, cumulative } = ranged[p];
      const x = (next() / 4294967296) * cumulative[cumulative.length - 1];
      let lo = 0;
      let hi = cumulative.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (cumulative[mid] > x) hi = mid;
        else lo = mid + 1;
      }
      const a = COMBO_A[combos[lo]];
      const b = COMBO_B[combos[lo]];
      if (used[a] || used[b]) return false;
      used[a] = used[b] = 1;
      holes[p * 2] = a;
      holes[p * 2 + 1] = b;
    }
    return true;
  };

  let n = 0;
  let wins = 0;
  let ties = 0;
  let sum = 0;
  let sumSq = 0;
  let stdError = 1;
  let rejected = 0;
  while (n < maxSamples) {
    for (let k = 0; k < 2_000; k++) {
      if (k % 250 === 0) yield;
      used.set(base);
      // Un choque descarta el reparto entero; repetir solo a un rival sesgaría el resultado.
      while (!dealRanged()) {
        used.set(base);
        if (rejected % 512 === 511) yield;
        if (++rejected > 5_000_000) throw new RangeError("Los rangos de los rivales son incompatibles");
      }
      for (let p = ranged.length; p < players; p++) {
        holes[p * 2] = draw();
        holes[p * 2 + 1] = draw();
      }
      for (let i = board.length; i < 5; i++) full[i] = draw();
      const h = evaluate7(hero[0], hero[1], full[0], full[1], full[2], full[3], full[4]);
      let equal = 1;
      let beaten = false;
      for (let p = 0; p < players; p++) {
        const v = evaluate7(holes[p * 2], holes[p * 2 + 1], full[0], full[1], full[2], full[3], full[4]);
        if (v > h) {
          beaten = true;
          break;
        }
        if (v === h) equal++;
      }
      if (beaten) continue;
      if (equal === 1) wins++;
      else ties++;
      sum += 1 / equal;
      sumSq += 1 / (equal * equal);
    }
    n += 2_000;
    const mean = sum / n;
    // El término 1/n evita declarar error cero cuando todas las muestras coinciden.
    stdError = Math.sqrt((Math.max(0, sumSq / n - mean * mean) + 1 / n) / n);
    if (n >= minSamples && (stdError <= target || performance.now() >= deadline)) break;
  }
  return { win: wins / n, tie: ties / n, equity: sum / n, stdError, method: "monte-carlo", samples: n };
}
