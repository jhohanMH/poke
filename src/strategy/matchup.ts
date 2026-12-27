import type { Card } from "@/shared/cards";
import { COMBO_A, COMBO_B } from "@/worker/equity";
import { CARD_KEY, CARD_SUIT, FLUSH_BIAS, FLUSH_BITS, FLUSH_TABLE, lookupRanks } from "@/worker/evaluator";

/**
 * Rango compacto: solo las combinaciones con peso. La posición 0..n de cada mano sirve de índice
 * en todos los vectores que la acompañan (alcance, valor, estrategia).
 */
export interface Hands {
  n: number;
  /** Combinación 0..1325, ver `comboIndex`. */
  id: Uint16Array;
  a: Uint8Array;
  b: Uint8Array;
  w: Float64Array;
}

export type Pair<T> = readonly [T, T];

export function toHands(weights: ArrayLike<number>, dead: readonly Card[] = []): Hands {
  const blocked = new Uint8Array(52);
  for (const c of dead) blocked[c] = 1;
  const id: number[] = [];
  for (let i = 0; i < 1326; i++) if (weights[i] > 0 && !blocked[COMBO_A[i]] && !blocked[COMBO_B[i]]) id.push(i);
  return {
    n: id.length,
    id: Uint16Array.from(id),
    a: Uint8Array.from(id, (i) => COMBO_A[i]),
    b: Uint8Array.from(id, (i) => COMBO_B[i]),
    w: Float64Array.from(id, (i) => weights[i]),
  };
}

/** Posición de cada mano de `from` en `to`, o -1. Ambos listados están ordenados por `id`. */
export function twins(from: Hands, to: Hands): Int16Array {
  const out = new Int16Array(from.n).fill(-1);
  for (let i = 0, j = 0; i < from.n; i++) {
    while (j < to.n && to.id[j] < from.id[i]) j++;
    if (j < to.n && to.id[j] === from.id[i]) out[i] = j;
  }
  return out;
}

/** Valor de cada mano con las 5 cartas comunes; 0 si comparte alguna con la mesa. */
export function strengths(board: ArrayLike<Card>, hands: Hands, out = new Uint16Array(hands.n)): Uint16Array {
  let key = 0;
  let suits = FLUSH_BIAS;
  const onBoard = [0, 0, 0, 0];
  const used = new Uint8Array(52);
  for (let i = 0; i < 5; i++) {
    const c = board[i];
    key += CARD_KEY[c];
    suits += CARD_SUIT[c];
    onBoard[c & 3] |= 1 << (c >> 2);
    used[c] = 1;
  }
  for (let i = 0; i < hands.n; i++) {
    const a = hands.a[i];
    const b = hands.b[i];
    if (used[a] || used[b]) {
      out[i] = 0;
      continue;
    }
    const hit = (suits + CARD_SUIT[a] + CARD_SUIT[b]) & FLUSH_BITS;
    if (hit) {
      const s = (31 - Math.clz32(hit)) >> 2;
      let m = onBoard[s];
      if ((a & 3) === s) m |= 1 << (a >> 2);
      if ((b & 3) === s) m |= 1 << (b >> 2);
      out[i] = FLUSH_TABLE[m];
    } else out[i] = lookupRanks(key + CARD_KEY[a] + CARD_KEY[b]);
  }
  return out;
}

/** Las manos de un rango que siguen siendo posibles, de peor a mejor. */
interface Ranking {
  order: Uint16Array;
  value: Uint16Array;
  /** Cartas de cada mano, en el mismo orden. */
  a: Uint8Array;
  b: Uint8Array;
}
export type Showdown = Pair<Ranking>;

function ranking(board: ArrayLike<Card>, hands: Hands): Ranking {
  const v = strengths(board, hands);
  const keys = new Uint32Array(hands.n);
  let n = 0;
  for (let i = 0; i < hands.n; i++) if (v[i]) keys[n++] = v[i] * 2048 + i;
  const s = keys.subarray(0, n).sort();
  return {
    order: Uint16Array.from(s, (k) => k & 2047),
    value: Uint16Array.from(s, (k) => k >>> 11),
    a: Uint8Array.from(s, (k) => hands.a[k & 2047]),
    b: Uint8Array.from(s, (k) => hands.b[k & 2047]),
  };
}

export const makeShowdown = (board: ArrayLike<Card>, hands: Pair<Hands>): Showdown => [ranking(board, hands[0]), ranking(board, hands[1])];

const cards = new Float64Array(52);

/**
 * Suma en `out` lo que cobra cada mano de `me` frente al alcance del otro rango: `win`, `tie` o
 * `lose` por cada combinación compatible. Un solo barrido ordenado, con sumas por carta, evita
 * comparar todas las parejas y descuenta con exactitud las cartas compartidas.
 */
export function addShowdown(
  sd: Showdown, me: 0 | 1, twin: Int16Array, reach: Float64Array, win: number, tie: number, lose: number, out: Float64Array,
) {
  const { order: mine, value: myValue, a, b } = sd[me];
  const { order: his, value: hisValue, a: oa, b: ob } = sd[1 - me];
  const n = mine.length;
  const m = his.length;
  const up = win - tie;
  const mid = tie - lose;
  cards.fill(0);
  let sum = 0;
  let i = 0;
  let j = 0;
  while (i < n) {
    const v = myValue[i];
    while (j < m && hisValue[j] < v) {
      const r = reach[his[j]];
      if (r !== 0) {
        sum += r;
        cards[oa[j]] += r;
        cards[ob[j]] += r;
      }
      j++;
    }
    if (j >= m || hisValue[j] !== v) {
      // Nadie empata: todo lo acumulado son victorias.
      do {
        out[mine[i]] += (up + mid) * (sum - cards[a[i]] - cards[b[i]]);
        i++;
      } while (i < n && myValue[i] === v);
      continue;
    }
    const from = i;
    do {
      out[mine[i]] += up * (sum - cards[a[i]] - cards[b[i]]);
      i++;
    } while (i < n && myValue[i] === v);
    do {
      const r = reach[his[j]];
      sum += r;
      cards[oa[j]] += r;
      cards[ob[j]] += r;
      j++;
    } while (j < m && hisValue[j] === v);
    for (let k = from; k < i; k++) {
      const t = twin[mine[k]];
      out[mine[k]] += mid * (sum - cards[a[k]] - cards[b[k]] + (t >= 0 ? reach[t] : 0));
    }
  }
  if (lose === 0) return;
  for (; j < m; j++) {
    const r = reach[his[j]];
    sum += r;
    cards[oa[j]] += r;
    cards[ob[j]] += r;
  }
  for (let k = 0; k < n; k++) {
    const t = twin[mine[k]];
    out[mine[k]] += lose * (sum - cards[a[k]] - cards[b[k]] + (t >= 0 ? reach[t] : 0));
  }
}

/** Peso del otro rango compatible con cada mano, escrito en `out`. */
export function compatible(me: Hands, other: Hands, twin: Int16Array, reach: Float64Array, out: Float64Array = new Float64Array(me.n)) {
  cards.fill(0);
  let sum = 0;
  for (let j = 0; j < other.n; j++) {
    const r = reach[j];
    if (!r) continue;
    sum += r;
    cards[other.a[j]] += r;
    cards[other.b[j]] += r;
  }
  for (let i = 0; i < me.n; i++) out[i] = sum - cards[me.a[i]] - cards[me.b[i]] + (twin[i] >= 0 ? reach[twin[i]] : 0);
  return out;
}

/** Cartas que aún pueden salir. */
export function remaining(known: readonly Card[]): Card[] {
  return Array.from({ length: 52 }, (_, c) => c).filter((c) => !known.includes(c));
}

/**
 * Todas las formas de completar la mesa, ya ordenadas para ambos rangos. Se prepara una vez por
 * mesa y sirve para cualquier reparto de pesos posterior. En el flop son 1.176 parejas de cartas:
 * con `stride` se toma una de cada tantas.
 */
export class Runouts {
  readonly list: Showdown[] = [];
  readonly twin: Pair<Int16Array>;

  constructor(readonly board: readonly Card[], readonly hands: Pair<Hands>, readonly stride = 1) {
    this.twin = [twins(hands[0], hands[1]), twins(hands[1], hands[0])];
    eachRunout(board, stride, (full) => this.list.push(makeShowdown(full, hands)));
  }

  /** Equity de cada mano de `me` frente al alcance del otro. 0,5 si no queda ninguna compatible. */
  equity(me: 0 | 1, reach: Float64Array): Float64Array {
    const n = this.hands[me].n;
    const got = new Float64Array(n);
    for (const sd of this.list) addShowdown(sd, me, this.twin[me], reach, 1, 0.5, 0, got);
    const mass = compatible(this.hands[me], this.hands[1 - me], this.twin[me], reach);
    // Cada pareja compatible comparte el mismo número de repartos: C(45,2), 44 o 1.
    if (this.stride === 1) {
      const deals = [990, 44, 1][this.board.length - 3];
      return got.map((x, i) => (mass[i] > 1e-12 ? x / (mass[i] * deals) : 0.5));
    }
    // Con una muestra ese número varía: se cuenta también lo que se podría haber ganado.
    const all = new Float64Array(n);
    for (const sd of this.list) addShowdown(sd, me, this.twin[me], reach, 1, 1, 1, all);
    return got.map((x, i) => (all[i] > 1e-12 ? x / all[i] : 0.5));
  }
}

/** Recorre las mesas completas posibles, o una de cada `stride`. El vector se reutiliza. */
export function eachRunout(board: readonly Card[], stride: number, visit: (full: Uint8Array) => void) {
  const full = new Uint8Array(5);
  full.set(board);
  const deck = remaining(board);
  let k = 0;
  if (board.length === 5) visit(full);
  else if (board.length === 4)
    for (const c of deck) {
      full[4] = c;
      visit(full);
    }
  else if (board.length === 3)
    for (let i = 1; i < deck.length; i++)
      for (let j = 0; j < i; j++) {
        if (k++ % stride) continue;
        full[3] = deck[i];
        full[4] = deck[j];
        visit(full);
      }
  else throw new RangeError("Hacen falta 3, 4 o 5 cartas comunes");
}

/** Equity de una mano concreta contra cada mano de `his`, con todas las cartas por venir. */
export function handEquity(board: readonly Card[], hand: readonly [Card, Card], his: Hands): Float64Array {
  const out = new Float64Array(his.n);
  const mine: Hands = { n: 1, id: Uint16Array.of(0), a: Uint8Array.of(hand[0]), b: Uint8Array.of(hand[1]), w: Float64Array.of(1) };
  const value = new Uint16Array(his.n);
  const own = new Uint16Array(1);
  eachRunout(board, 1, (full) => {
    const v = strengths(full, mine, own)[0];
    if (!v) return;
    strengths(full, his, value);
    for (let i = 0; i < his.n; i++) if (value[i] && value[i] <= v) out[i] += value[i] < v ? 1 : 0.5;
  });
  const deals = [990, 44, 1][board.length - 3];
  return out.map((x, i) => (clash(his, i, hand) ? 0 : x / deals));
}

export const clash = (h: Hands, i: number, cards: readonly Card[]) => cards.includes(h.a[i]) || cards.includes(h.b[i]);
