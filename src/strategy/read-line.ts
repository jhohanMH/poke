import type { Card } from "@/shared/cards";
import { effortFor, situationFor, type Pace } from "@/solver/effort";
import type { Decision, Solution } from "@/solver/situation";
import type { Thinker } from "@/solver/thinker";
import { matchMove } from "@/solver/verdict";
import { COMBO_A, COMBO_B, comboIndex } from "@/worker/equity";
import { ASSUMPTIONS } from "./assumptions";
import type { Move } from "./betting";
import { GROUPS, groupOf, readHand, type Group } from "./hand-reading";
import type { Pair } from "./matchup";
import type { SpotInput } from "./spot";

export type Mix = Record<Group, number>;

/** Lo que cuenta una acción sobre el rango de quien la hace. */
export interface ActionReading {
  /** Cartas comunes a la vista. */
  street: number;
  mine: boolean;
  move: Move;
  /** Bote antes de actuar y lo que faltaba por pagar. */
  pot: number;
  toCall: number;
  /** Con qué frecuencia hace esto su rango entero. */
  share: number;
  /** Con qué frecuencia lo hace cada grupo de manos, o null si no le queda ninguna. */
  byGroup: Record<Group, number | null>;
  before: Mix;
  after: Mix;
}

export interface StreetStats {
  street: number;
  iterations: number;
  /** Lo que ganaría de media, en fracción del bote, quien conociera la estrategia. */
  error: number;
  ms: number;
}

export type Progress = (step: { label: "leer" | "resolver"; street: number; done: number }) => void;

/** Una acción ya hecha, con la decisión de la que salió. */
export interface Seen {
  street: number;
  player: 0 | 1;
  decision: Decision;
  move: number;
  /** Cartas comunes que había. */
  board: readonly Card[];
}

export interface Reading {
  board: readonly Card[];
  /** Bote y stack al empezar la calle actual, y lo que puso cada uno antes de ella. */
  pot: number;
  stack: number;
  sunk: number;
  solution: Solution;
  /** Dónde queda la mano tras la última acción: una decisión de `solution`, o null si la calle terminó. */
  node: number | null;
  /** Peso de cada combinación ahora mismo, según todo lo que ha hecho cada uno. */
  weights: Pair<Float64Array>;
  readings: ActionReading[];
  stats: StreetStats[];
  seen: Seen[];
  /** La acción más rara de toda la línea: con qué frecuencia la hace el equilibrio. */
  rarest: number;
}

export const emptyMix = (): Mix => ({ strong: 0, top: 0, pair: 0, draw: 0, air: 0 });

const groupIn = (board: readonly Card[]) => {
  const known = new Map<number, Group>();
  return (id: number) => {
    let g = known.get(id);
    if (!g) known.set(id, (g = groupOf(readHand([COMBO_A[id], COMBO_B[id]], board))));
    return g;
  };
};

/** Reparto de un rango por grupos. */
export function mixOf(weights: ArrayLike<number>, board: readonly Card[], dead: readonly Card[] = []): Mix {
  const group = groupIn(board);
  const out = emptyMix();
  let total = 0;
  for (let i = 0; i < 1326; i++) {
    if (!(weights[i] > 0) || dead.includes(COMBO_A[i]) || dead.includes(COMBO_B[i])) continue;
    out[group(i)] += weights[i];
    total += weights[i];
  }
  if (total > 0) for (const g of GROUPS) out[g] /= total;
  return out;
}

export interface LineOptions {
  progress?: Progress;
  /** `rough` contesta en poco tiempo qué jugada es mejor, sin cifras. */
  pace?: "figure" | "rough";
  /** Tiempo para contestar, en ms, contando las calles que haya que releer. */
  budget?: number;
  /** Solo hace falta saber cómo sigue la mano, no estudiar una decisión mía. */
  quick?: boolean;
}

/**
 * Recorre la línea desde el principio. En cada calle resuelve la situación con los rangos que quedaban,
 * y cada acción observada pesa cada mano por la frecuencia con la que el equilibrio la juega así. Una
 * pequeña parte de las acciones se da por fuera de guion: nadie juega como un solver.
 */
export async function readLine(input: SpotInput, thinker: Thinker, { progress, pace = "figure", budget, quick = false }: LineOptions = {}): Promise<Reading> {
  const began = performance.now();
  const { hero, seat, board, from, line } = input;
  if (line.length !== board.length - from + 1) throw new RangeError("La línea no cuadra con las cartas comunes");
  if (new Set([...hero, ...board]).size !== hero.length + board.length) throw new RangeError("Hay cartas repetidas");
  const id = comboIndex(hero[0], hero[1]);
  const alive = (w: ArrayLike<number>, cards: readonly Card[]) => Float64Array.from({ length: 1326 }, (_, i) => (cards.includes(COMBO_A[i]) || cards.includes(COMBO_B[i]) ? 0 : w[i]));
  let weights: Pair<Float64Array> = [alive(input.ranges[0], board.slice(0, from)), alive(input.ranges[1], board.slice(0, from))];
  let { pot, stack } = input;
  let initiative = input.initiative ?? null;
  let sunk = 0;
  let rarest = 1;
  const readings: ActionReading[] = [];
  const stats: StreetStats[] = [];
  const seen: Seen[] = [];

  for (let s = 0; ; s++) {
    const cards = board.slice(0, from + s);
    const street = cards.length as 3 | 4 | 5;
    const last = s === line.length - 1;
    weights = [alive(weights[0], cards), alive(weights[1], cards)];
    // Mi mano entra siempre, aunque el rango que se me supone no la tuviera: hay que saber jugarla.
    const top = weights[seat].reduce((m, x) => Math.max(m, x), 0);
    weights[seat][id] = Math.max(weights[seat][id], 1e-3 * (top || 1));
    for (const w of weights) prune(w, w === weights[seat] ? id : -1);
    if (!weights[1 - seat].some((x, i) => x > 0 && ![COMBO_A[i], COMBO_B[i]].some((c) => hero.includes(c)))) throw new RangeError("Al rival no le queda ninguna mano posible con ese rango");
    const past = !last || quick;
    const how: Pace = past && pace === "figure" ? "past" : pace;
    const situation = situationFor({ board: cards, ranges: weights, pot, stack, observed: line[s], initiative, pace: how, past });
    // Lo que queda se reparte entre las calles que faltan.
    const share = budget === undefined ? undefined : Math.max(100, (budget - (performance.now() - began)) / (line.length - s));
    const { group: apart, ...effort } = effortFor(situation, how);
    const solution = (past ? thinker.recall(situation, line[s], id, pace === "rough") : null)
      ?? await thinker.solve(situation, { ...effort, budget: share, thin: apart ? { seat, hero: id } : undefined, progress: (done) => progress?.({ label: past ? "leer" : "resolver", street, done }) });
    stats.push({ street, iterations: solution.iterations, error: solution.error, ms: solution.ms });

    const group = groupIn(cards);
    const invested: [number, number] = [0, 0];
    let node: number | null = 0;
    for (const did of line[s]) {
      const decision: Decision | undefined = node === null ? undefined : solution.decisions.get(node);
      if (!decision) throw new RangeError("La calle terminó antes de lo que dice la línea");
      const who = decision.player;
      const move = matchMove(decision.moves, did);
      const dead: readonly Card[] = who === seat ? [] : hero;
      const [all, kept] = [emptyMix(), emptyMix()];
      let [reached, chosen] = [0, 0];
      // Una mano agrupada se juega como la que la representa.
      const place = new Map(Array.from(decision.id, (c, i) => [c, i]));
      const reps = solution.thin?.reps[who];
      const plays = (c: number) => {
        const i = weights[who][c] > 0 ? place.get(reps ? reps[c] : c) : undefined;
        return i === undefined ? null : decision.play[move][i];
      };
      weights[who].forEach((x, c) => {
        const p = plays(c);
        if (p === null || dead.includes(COMBO_A[c]) || dead.includes(COMBO_B[c])) return;
        const y = x * p;
        all[group(c)] += x;
        kept[group(c)] += y;
        reached += x;
        chosen += y;
      });
      const share = reached > 0 ? chosen / reached : 0;
      const scale = (m: Mix, t: number) => Object.fromEntries(GROUPS.map((g) => [g, t > 0 ? m[g] / t : 0])) as Mix;
      const facing = Math.max(0, invested[1 - who] - invested[who]);
      readings.push({
        street, mine: who === seat, move: decision.moves[move], pot: pot + invested[0] + invested[1], toCall: facing, share,
        byGroup: Object.fromEntries(GROUPS.map((g) => [g, all[g] > 1e-9 ? kept[g] / all[g] : null])) as ActionReading["byGroup"],
        before: scale(all, reached), after: scale(kept, chosen),
      });
      seen.push({ street, player: who, decision, move, board: cards });
      rarest = Math.min(rarest, share);
      const { slip } = ASSUMPTIONS;
      const next = new Float64Array(1326);
      weights[who].forEach((x, c) => {
        const p = plays(c);
        if (p !== null) next[c] = x * ((1 - slip) * p + slip * share);
      });
      weights = who === 0 ? [next, weights[1]] : [weights[0], next];
      const m = decision.moves[move];
      invested[who] = m.kind === "call" ? invested[1 - who] : Math.max(invested[who], m.to);
      if (m.kind === "bet" || m.kind === "raise") initiative = who;
      node = solution.decisions.has(decision.next[move]) ? decision.next[move] : null;
    }
    if (last) return { board: cards, pot, stack, sunk, solution, node, weights, readings, stats, seen, rarest };
    if (node !== null) throw new RangeError("Falta alguna acción en una calle anterior");
    if (line[s].at(-1)?.kind === "fold") throw new RangeError("La mano había terminado en una calle anterior");
    if (!line[s].some((m) => m.kind === "bet" || m.kind === "raise")) initiative = null;
    const put = Math.max(...invested);
    pot += 2 * put;
    stack -= put;
    sunk += put;
  }
}

/** Descarta manos con un peso insignificante: cuestan tiempo y no mueven ningún resultado. */
function prune(w: Float64Array, keep: number) {
  let top = 0;
  for (const x of w) top = Math.max(top, x);
  for (let i = 0; i < w.length; i++) if (w[i] < 0.004 * top && i !== keep) w[i] = 0;
}
