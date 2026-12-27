import type { Card } from "@/shared/cards";

/**
 * Evaluador de 7 cartas por suma de claves.
 *
 * Cada rango aporta una clave cuya suma identifica sin colisiones cualquier multiconjunto de
 * 7 rangos (claves publicadas por SKPokerEval). La suma indexa una tabla comprimida por
 * desplazamiento de filas. El color se detecta con cuatro contadores de 4 bits y se resuelve
 * con una tabla de 8192 máscaras. Un valor mayor es siempre una mano mejor.
 */
export const RANK_KEYS = [
  0, 1, 5, 22, 98, 453, 2031, 8698, 22854, 83661, 262349, 636345, 1479181,
] as const;

export const CATEGORIES = [
  "highCard",
  "pair",
  "twoPair",
  "trips",
  "straight",
  "flush",
  "fullHouse",
  "quads",
  "straightFlush",
] as const;
export type Category = (typeof CATEGORIES)[number];

const ROW_BITS = 9;
const COLS = 1 << ROW_BITS;
const MAX_KEY = 4 * RANK_KEYS[12] + 3 * RANK_KEYS[11];

/** Rango más alto de la mejor escalera contenida en la máscara, o -1. La rueda A-5 vale 3. */
function straightTop(mask: number): number {
  for (let top = 12; top >= 4; top--) if (((mask >> (top - 4)) & 31) === 31) return top;
  return (mask & 0x100f) === 0x100f ? 3 : -1;
}

/** Puntuación legible: categoría y hasta 5 desempates de 4 bits. Solo para construir tablas. */
function packed(category: number, kickers: number[]): number {
  let v = category;
  for (let i = 0; i < 5; i++) v = v * 16 + (kickers[i] ?? 0);
  return v;
}

function scoreRanks(counts: ArrayLike<number>): number {
  let mask = 0;
  const by: number[][] = [[], [], [], [], []];
  for (let r = 12; r >= 0; r--) {
    if (counts[r]) mask |= 1 << r;
    by[counts[r]].push(r);
  }
  const except = (used: number[], n: number) => {
    const out: number[] = [];
    for (let r = 12; r >= 0 && out.length < n; r--) if (counts[r] && !used.includes(r)) out.push(r);
    return out;
  };
  const [, , pairs, trips, quads] = by;
  if (quads.length) return packed(7, [quads[0], ...except([quads[0]], 1)]);
  if (trips.length && trips.length + pairs.length > 1)
    return packed(6, [trips[0], Math.max(trips[1] ?? -1, pairs[0] ?? -1)]);
  const top = straightTop(mask);
  if (top >= 0) return packed(4, [top]);
  if (trips.length) return packed(3, [trips[0], ...except([trips[0]], 2)]);
  if (pairs.length > 1) return packed(2, [pairs[0], pairs[1], ...except(pairs.slice(0, 2), 1)]);
  if (pairs.length) return packed(1, [pairs[0], ...except(pairs, 3)]);
  return packed(0, except([], 5));
}

function scoreFlush(mask: number): number {
  const top = straightTop(mask);
  if (top >= 0) return packed(8, [top]);
  const ks: number[] = [];
  for (let r = 12; r >= 0 && ks.length < 5; r--) if (mask & (1 << r)) ks.push(r);
  return packed(5, ks);
}

function build() {
  const keys: number[] = [];
  const scores: number[] = [];
  const counts = new Uint8Array(13);
  const walk = (rank: number, left: number, key: number) => {
    if (rank === 13) {
      if (left === 0) {
        keys.push(key);
        scores.push(scoreRanks(counts));
      }
      return;
    }
    for (let n = 0; n <= Math.min(4, left); n++) {
      counts[rank] = n;
      walk(rank + 1, left - n, key + n * RANK_KEYS[rank]);
    }
    counts[rank] = 0;
  };
  walk(0, 7, 0);

  const flushScore = new Float64Array(8192);
  for (let m = 0; m < 8192; m++) {
    let bits = 0;
    for (let b = m; b; b &= b - 1) bits++;
    if (bits >= 5 && bits <= 7) flushScore[m] = scoreFlush(m);
  }

  const distinct = [...new Set([...scores, ...flushScore.filter((s) => s > 0)])].sort((a, b) => a - b);
  const ordinal = new Map(distinct.map((s, i) => [s, i + 1]));
  const categoryOf = new Uint8Array(distinct.length + 1);
  distinct.forEach((s, i) => (categoryOf[i + 1] = Math.floor(s / 16 ** 5)));

  const flush = new Uint16Array(8192);
  for (let m = 0; m < 8192; m++) if (flushScore[m]) flush[m] = ordinal.get(flushScore[m])!;

  // Desplazamiento de filas: cada fila de 512 columnas se encaja en los huecos de las demás.
  const rows: number[][] = Array.from({ length: (MAX_KEY >> ROW_BITS) + 1 }, () => []);
  keys.forEach((k, i) => rows[k >> ROW_BITS].push(i));
  for (const row of rows) row.sort((a, b) => keys[a] - keys[b]);
  const order = rows.map((_, i) => i).filter((i) => rows[i].length).sort((a, b) => rows[b].length - rows[a].length);
  const slots = new Uint16Array(1 << 19);
  const offsets = new Int32Array(rows.length);
  const cols = new Int32Array(COLS);
  let size = 0;
  // Las filas van de mayor a menor: buscar desde donde cupo la anterior del mismo tamaño
  // pierde algo de densidad y evita repasar una y otra vez la zona ya llena.
  let from = 0;
  let previous = 0;
  for (const row of order) {
    const items = rows[row];
    const n = items.length;
    for (let i = 0; i < n; i++) cols[i] = keys[items[i]] & (COLS - 1);
    if (n !== previous) from = Math.max(0, from - COLS);
    previous = n;
    let at = from - cols[0];
    for (let i = 0; i < n; ) {
      if (slots[at + cols[i]]) {
        at++;
        i = 0;
      } else i++;
    }
    offsets[row] = at;
    for (let i = 0; i < n; i++) slots[at + cols[i]] = ordinal.get(scores[items[i]])!;
    size = Math.max(size, at + cols[n - 1] + 1);
    from = at + cols[0];
  }
  return { slots: slots.slice(0, size), offsets, flush, categoryOf };
}

const buildStart = performance.now();
const tables = build();
export const TABLES_MS = performance.now() - buildStart;
export const HASH_SLOTS = tables.slots;
export const HASH_OFFSETS = tables.offsets;
export const FLUSH_TABLE = tables.flush;
export const TABLE_BYTES = HASH_SLOTS.byteLength + HASH_OFFSETS.byteLength + FLUSH_TABLE.byteLength;

/** Clave de rango por carta. */
export const CARD_KEY = Int32Array.from({ length: 52 }, (_, c) => RANK_KEYS[c >> 2]);
/** Contador de palo por carta, en nibbles. */
export const CARD_SUIT = Int32Array.from({ length: 52 }, (_, c) => 1 << ((c & 3) * 4));

/** +3 por nibble: el bit 3 de un nibble se enciende con 5 cartas o más de ese palo. */
export const FLUSH_BIAS = 0x3333;
export const FLUSH_BITS = 0x8888;

export function lookupRanks(key: number): number {
  return HASH_SLOTS[HASH_OFFSETS[key >> ROW_BITS] + (key & (COLS - 1))];
}

/** Evalúa 7 cartas distintas. */
export function evaluate7(a: Card, b: Card, c: Card, d: Card, e: Card, f: Card, g: Card): number {
  const suits =
    CARD_SUIT[a] + CARD_SUIT[b] + CARD_SUIT[c] + CARD_SUIT[d] + CARD_SUIT[e] + CARD_SUIT[f] + CARD_SUIT[g];
  const hit = (suits + FLUSH_BIAS) & FLUSH_BITS;
  if (hit) {
    const s = (31 - Math.clz32(hit)) >> 2;
    let m = 0;
    if ((a & 3) === s) m |= 1 << (a >> 2);
    if ((b & 3) === s) m |= 1 << (b >> 2);
    if ((c & 3) === s) m |= 1 << (c >> 2);
    if ((d & 3) === s) m |= 1 << (d >> 2);
    if ((e & 3) === s) m |= 1 << (e >> 2);
    if ((f & 3) === s) m |= 1 << (f >> 2);
    if ((g & 3) === s) m |= 1 << (g >> 2);
    return FLUSH_TABLE[m];
  }
  return lookupRanks(
    CARD_KEY[a] + CARD_KEY[b] + CARD_KEY[c] + CARD_KEY[d] + CARD_KEY[e] + CARD_KEY[f] + CARD_KEY[g],
  );
}

export const categoryOf = (value: number): Category => CATEGORIES[tables.categoryOf[value]];

/**
 * Fuerza actual con 5 a 7 cartas, comparable entre manos con el mismo número de cartas. Más lenta
 * que `evaluate7`: sirve para saber cómo está una mano en el flop o el turn, no para simular.
 */
export function strengthNow(cards: readonly Card[]): number {
  const counts = new Uint8Array(13);
  const suits = [0, 0, 0, 0];
  const held = [0, 0, 0, 0];
  for (const c of cards) {
    counts[c >> 2]++;
    suits[c & 3] |= 1 << (c >> 2);
    held[c & 3]++;
  }
  let best = scoreRanks(counts);
  for (let s = 0; s < 4; s++) if (held[s] >= 5) best = Math.max(best, scoreFlush(suits[s]));
  return best;
}

/** Mejor categoría con 2 a 7 cartas, para describir la mano en flop y turn. */
export function describe(cards: readonly Card[]): Category {
  const counts = new Uint8Array(13);
  const suits = [0, 0, 0, 0];
  for (const c of cards) {
    counts[c >> 2]++;
    suits[c & 3] |= 1 << (c >> 2);
  }
  let best = Math.floor(scoreRanks(counts) / 16 ** 5);
  for (const m of suits) {
    let bits = 0;
    for (let b = m; b; b &= b - 1) bits++;
    if (bits >= 5) best = Math.max(best, Math.floor(scoreFlush(m) / 16 ** 5));
  }
  return CATEGORIES[best];
}
