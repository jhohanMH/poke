import { Engine } from "@/solver/engine";
import { loadPreflop, nearest } from "./preflop-data";
import { spotKey, type PreflopFormat, type PreflopKind, type PreflopSpot, type PreflopTable } from "./preflop-tables";
import { preflopEquity } from "./table-push-fold";

/** Una mesa con sus stacks de verdad. Todo en ciegas grandes y por orden de actuación: el último es la ciega grande. */
export interface PreflopAsk {
  stacks: readonly number[];
  /** Ante de cada jugador. */
  ante: number;
  /** Premios que quedan por repartir entre los de la mesa. */
  prizes?: readonly number[];
  /** Sin premios: cuánto pesa una ficha perdida por cada ficha ganada. */
  loss?: number;
  /** Total de la primera subida. Si falta, el de las tablas guardadas para ese stack. */
  open?: number;
}

/** Vueltas para aprender y para repartir entre jugadas que valen lo mismo. Con más, nada cambia más de unas milésimas. */
const TIMES = { learn: 30, ease: 150 } as const;
/** Vueltas seguidas sin avisar: entre una tanda y otra se cuenta cómo va. */
const BATCH = 5;
const KINDS: readonly PreflopKind[] = ["fold", "call", "raise", "allin"];

/** Tamaño de apertura según lo profundo que se juega; el mismo criterio que las tablas guardadas. */
export const openSize = (format: PreflopFormat, stack: number) => (format === "cash" ? 2.5 : stack >= 80 ? 2.3 : stack >= 50 ? 2.2 : stack >= 25 ? 2.1 : 2);

let engine: Promise<Engine> | undefined;
const ready = () =>
  (engine ??= Engine.create().then((e) => {
    e.preflopEquity(Float64Array.from({ length: 169 * 169 }, (_, k) => preflopEquity(Math.floor(k / 169), k % 169)));
    return e;
  }));

/**
 * Resuelve aquí mismo una mesa preflop completa. Lo que cobra cada mano después del flop sale de la tabla
 * guardada con el stack más parecido al de la mesa.
 */
export async function solvePreflop({ stacks, ante, prizes = [], loss = 1, open: size }: PreflopAsk, progress?: (done: number) => void): Promise<PreflopTable> {
  const n = stacks.length;
  if (n < 2 || n > 9) throw new RangeError("La mesa debe tener de 2 a 9 jugadores");
  if (stacks.some((s) => !(s > ante + 1)) || !(ante >= 0)) throw new RangeError("Cada stack debe pasar del ante y de una ciega");
  if (!(loss >= 1) || prizes.some((x) => !(x >= 0))) throw new RangeError("Revisa los premios");
  const format: PreflopFormat = ante > 0 || prizes.length > 0 || loss > 1 ? "torneo" : "cash";
  const middle = [...stacks].sort((a, b) => a - b)[n >> 1];
  const { shares } = await loadPreflop(nearest(format, middle).id);
  const open = size ?? openSize(format, middle);
  if (!(open >= 2)) throw new RangeError("La primera subida no puede bajar de dos ciegas");
  const list = (x: readonly number[]) => [x.length, ...x];
  const e = await ready();
  const paid = prizes.some((x) => x > 0) ? prizes : [];
  e.preflopLoad(Float64Array.from([
    ...list(stacks), ...list(stacks.map(() => ante)), open, loss, ...list(paid),
    shares.size, ...[...shares].flatMap(([key, rows]) => [...key.split(" ").map(Number), ...Array.from(rows, (x) => x / 100)]),
  ]));
  for (let done = 0; done < TIMES.learn; done += BATCH) e.preflopRun(BATCH, TIMES.learn);
  for (let done = 0; done < TIMES.ease; done += BATCH) {
    e.preflopEase(BATCH);
    progress?.((done + BATCH) / TIMES.ease);
  }
  return { id: "mesa", format, players: n, stack: middle, ante, open, gain: 0, shares, spots: decode(e.preflopReport()) };
}

function decode(a: Float32Array): Map<string, PreflopSpot> {
  const out = new Map<string, PreflopSpot>();
  for (let at = 0; at < a.length; ) {
    const [player, steps] = a.subarray(at, at + 2);
    at += 2;
    const line = Array.from({ length: steps }, (_, i) => ({ player: a[at + 3 * i], kind: KINDS[a[at + 3 * i + 1]] as Exclude<PreflopKind, "fold"> }));
    at += 3 * steps;
    const k = a[at++];
    const moves = Array.from({ length: k }, (_, m) => ({ kind: KINDS[a[at + 2 * m]], to: a[at + 2 * m + 1] }));
    at += 2 * k;
    const table = () => moves.map(() => new Float32Array(169));
    const spot = { player, moves, play: table(), ev: table() };
    for (let c = 0; c < 169; c++)
      for (let m = 0; m < k; m++, at += 2) {
        spot.play[m][c] = a[at] < 0.02 ? 0 : a[at];
        spot.ev[m][c] = a[at + 1];
      }
    for (let c = 0; c < 169; c++) {
      const sum = spot.play.reduce((s, p) => s + p[c], 0) || 1;
      for (const p of spot.play) p[c] /= sum;
    }
    out.set(spotKey(player, line), spot);
  }
  return out;
}
