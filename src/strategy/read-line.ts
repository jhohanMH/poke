import type { Card } from "@/shared/cards";
import { comboIndex } from "@/worker/equity";
import { ASSUMPTIONS } from "./assumptions";
import type { Move } from "./betting";
import { GROUPS, groupOf, readHand, type Group } from "./hand-reading";
import { handEquity, toHands, type Hands, type Pair } from "./matchup";
import { drop, groupCards, HumanModel, mass } from "./play-tree";
import { act, multipliers, NEUTRAL, type NodePolicy, type Tilt } from "./policy";
import { CHANCE, DECISION, Solver, type DecisionNode, type SolverNode } from "./solver";
import { LATER, MENUS, type SpotInput } from "./spot";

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

export interface SolverStats {
  street: number;
  iterations: number;
  /** Ganancia máxima de quien conociera la estrategia, en fracción del bote. null si no se midió. */
  exploitability: number | null;
  /** Se usa una muestra de las cartas por venir, no todas. */
  sampled: boolean;
  variants: number;
  ms: number;
}

export interface Effort {
  /** Cartas de turn y river que representan al resto en un árbol de flop. */
  sample: readonly [number, number];
  /** Muestras distintas que se promedian al decidir en el flop. */
  variants: number;
  iterations: Readonly<Record<3 | 4 | 5, number>>;
  /** Para calles ya jugadas basta menos precisión. */
  past: Readonly<Record<3 | 4 | 5, number>>;
  /** Versiones del rival que se comparan. */
  versions: Readonly<Record<3 | 4 | 5, number>>;
  /**
   * Tiempo por calle, en ms. En un móvil lento se prefieren menos muestras bien resueltas a muchas a
   * medias; solo si una sola lo dobla se corta, y el error medido lo refleja.
   */
  patience: number;
}
export const EFFORT: Effort = {
  sample: [6, 4], variants: 3,
  iterations: { 3: 30, 4: 45, 5: 150 },
  past: { 3: 25, 4: 25, 5: 100 },
  versions: { 3: 16, 4: 32, 5: 32 },
  patience: 20_000,
};

export type Progress = (step: { label: "leer" | "resolver" | "comparar"; street: number; done: number }) => void;

/** Una acción que ya hizo el rival, con lo que hace falta para reinterpretarla. */
export interface Decision {
  street: number;
  policy: NodePolicy;
  /** Peso de cada mano al llegar al nodo, sin las que usan mis cartas. */
  reach: Float64Array;
  hands: Hands;
  move: number;
}

/** Situación cuando me toca, con los rangos ya estrechados por la línea. */
export interface Stage {
  board: readonly Card[];
  pot: number;
  stack: number;
  /** Lo puesto en calles anteriores desde la de partida. */
  sunk: number;
  solver: Solver;
  model: HumanModel;
  node: DecisionNode;
  hands: Pair<Hands>;
  reach: Pair<Float64Array>;
  /** Acciones del rival en esta calle. */
  decisions: Decision[];
}

export interface Reading {
  /** Una por cada muestra de cartas; solo hay varias al decidir en el flop. */
  stages: Stage[];
  readings: ActionReading[];
  stats: SolverStats[];
  /** Acciones del rival en calles anteriores. */
  past: Decision[];
  /** Peso con el que el rival llegaba a la calle de partida, por combinación. */
  start: Float64Array;
  /** Donde queda la mano tras la última acción. */
  end: SolverNode;
  /** El último árbol ya sirve para decidir: el análisis lo usará tal cual. */
  fine: boolean;
}

export const emptyMix = (): Mix => ({ strong: 0, top: 0, pair: 0, draw: 0, air: 0 });

export function mixOf(groups: readonly Group[], reach: ArrayLike<number>): Mix {
  const out = emptyMix();
  let total = 0;
  for (let i = 0; i < groups.length; i++) {
    out[groups[i]] += reach[i];
    total += reach[i];
  }
  if (total > 0) for (const g of GROUPS) out[g] /= total;
  return out;
}

export const groupsFor = (h: Hands, board: readonly Card[]) => Array.from({ length: h.n }, (_, i) => groupOf(readHand([h.a[i], h.b[i]], board)));

/** Movimiento del nodo que corresponde a uno observado. */
export function matchMove(node: DecisionNode, seen: Move): number {
  let best = -1;
  node.moves.forEach((m, i) => {
    if (m.kind === seen.kind && (best < 0 || Math.abs(m.to - seen.to) < Math.abs(node.moves[best].to - seen.to))) best = i;
  });
  if (best < 0) throw new RangeError(`La línea no es posible: ${seen.kind}`);
  return best;
}

/** Descarta manos con un peso insignificante: cuestan tiempo y no mueven ningún resultado. */
function prune(w: Float64Array): Float64Array {
  let top = 0;
  for (const x of w) top = Math.max(top, x);
  return w.map((x) => (x >= 0.004 * top ? x : 0));
}

interface Solved {
  models: HumanModel[];
  /** Resuelta para decidir en ella, con más tamaños y más iteraciones que para releerla. */
  fine: boolean;
  stats: SolverStats;
}
/** Subjuegos ya resueltos. Dentro de una mano se repiten en cada decisión. */
export type Memory = Map<string, Solved>;

/** Identifica un subjuego por todo lo que cambia su solución. */
function subgameKey(cards: readonly Card[], hero: readonly Card[], pot: number, stack: number, weights: Pair<Float64Array>): string {
  let h = 17;
  for (const w of weights) for (let i = 0; i < w.length; i++) h = (Math.imul(h, 31) + Math.round(w[i] * 1e6)) | 0;
  return [cards.join(), hero.join(), pot.toFixed(4), stack.toFixed(4), h].join("|");
}

/** ¿Están todas las acciones de la calle, con su importe exacto, en el árbol resuelto? */
function covers(root: SolverNode, line: readonly Move[]): boolean {
  let node = root;
  for (const seen of line) {
    if (node.kind !== DECISION) return false;
    const i = node.moves.findIndex((m) => m.kind === seen.kind && (seen.kind === "fold" || seen.kind === "check" || seen.kind === "call" || Math.abs(m.to - seen.to) < 1e-6));
    if (i < 0) return false;
    node = node.next[i];
  }
  return true;
}

export interface LineOptions {
  progress?: Progress;
  memory?: Memory;
  /** Admite que la línea acabe en cualquier punto de la calle, no solo cuando me toca. */
  open?: boolean;
}

/**
 * Recorre la línea desde el principio. En cada calle resuelve el subjuego con los rangos que
 * quedaban, y cada acción observada pesa cada mano por la probabilidad de haberla jugado así.
 */
export function readLine(input: SpotInput, effort: Effort, tilt: Tilt, { progress, memory, open = false }: LineOptions = {}): Reading {
  const { hero, seat, board, from, line } = input;
  if (line.length !== board.length - from + 1) throw new RangeError("La línea no cuadra con las cartas comunes");
  if (new Set([...hero, ...board]).size !== hero.length + board.length) throw new RangeError("Hay cartas repetidas");
  const villain = (1 - seat) as 0 | 1;
  const id = comboIndex(hero[0], hero[1]);
  let weights: Pair<Float64Array> = [Float64Array.from(input.ranges[0]), Float64Array.from(input.ranges[1])];
  let { pot, stack } = input;
  let sunk = 0;
  const readings: ActionReading[] = [];
  const stats: SolverStats[] = [];
  const past: Decision[] = [];

  for (let s = 0; s < line.length; s++) {
    const cards = board.slice(0, from + s);
    const street = cards.length as 3 | 4 | 5;
    const last = s === line.length - 1;
    const kept: [Float64Array, Float64Array] = [prune(weights[0]), prune(weights[1])];
    // Mi mano entra siempre, aunque el rango que se me supone no la tuviera: hay que saber jugarla.
    kept[seat][id] = Math.max(kept[seat][id], 1e-3 * Math.max(...kept[seat], 1e-6));
    const hands: Pair<Hands> = [toHands(kept[0], cards), toHands(kept[1], cards)];
    if (!mass(drop(hands[villain].w, hands[villain], ...hero))) throw new RangeError("Al rival no le queda ninguna mano posible con ese rango");
    const fine = last && !open;
    const key = memory ? subgameKey(cards, hero, pot, stack, kept) : "";
    let solved = memory?.get(key);
    if (!solved || (fine && !solved.fine) || !covers(solved.models[0].solver.root, line[s])) {
      const variants = fine && street === 3 ? effort.variants : 1;
      const iterations = (fine ? effort.iterations : effort.past)[street];
      const menus = [MENUS[street].base, ...Array.from({ length: 5 - street }, () => LATER)];
      const began = performance.now();
      // Lo bien que me deja cada carta frente a su rango entero, para elegir una muestra equilibrada.
      const scoreCards = (b: readonly Card[]) => {
        const his = hands[villain];
        const w = drop(his.w, his, ...hero);
        return (c: Card) => {
          const e = handEquity([...b, c], hero, his);
          let sum = 0;
          let all = 0;
          for (let i = 0; i < his.n; i++) {
            if (his.a[i] === c || his.b[i] === c) continue;
            sum += w[i] * e[i];
            all += w[i];
          }
          return all > 0 ? sum / all : 0.5;
        };
      };
      let done = iterations;
      const models: HumanModel[] = [];
      for (let v = 0; v < variants; v++) {
        const start = performance.now();
        const solver = new Solver({
          board: cards, hands, pot, stack, menus, observed: line[s], focus: fine ? MENUS[street].focus : undefined,
          deal: street === 3 ? (b) => {
            const g = groupCards(b, hero, effort.sample[b.length - 3], { variant: v, variants, score: scoreCards(b) });
            return { cards: g.map((x) => x.sample), count: g.map((x) => x.cards.length) };
          } : undefined,
        });
        for (let i = 0; i < iterations; i++) {
          solver.step();
          if (i % 5 === 4) progress?.({ label: last ? "resolver" : "leer", street, done: (v + (i + 1) / iterations) / variants });
          if (performance.now() - start > 2 * effort.patience && i + 1 < iterations) {
            done = Math.min(done, i + 1);
            break;
          }
        }
        models.push(new HumanModel(solver));
        const now = performance.now();
        // Otra muestra más solo si cabe entera en el tiempo que queda.
        if (now - began + (now - start) > effort.patience) break;
      }
      solved = { models, fine, stats: { street, iterations: done, exploitability: fine ? models[0].solver.exploitability() : null, sampled: street === 3, variants: models.length, ms: performance.now() - began } };
      if (memory) {
        // Los árboles de turn y flop ocupan decenas de megas: solo se guardan los de esta mano.
        while (memory.size >= 3) memory.delete(memory.keys().next().value!);
        memory.delete(key);
        memory.set(key, solved);
      }
    }
    stats.push(solved.stats);
    const stages: Stage[] = solved.models.map((model) => {
      const { root } = model.solver;
      return { board: cards, pot, stack, sunk, solver: model.solver, model, node: root, hands: model.solver.input.hands as Pair<Hands>, reach: [hands[0].w, hands[1].w], decisions: [] };
    });

    const groups: Pair<Group[]> = [groupsFor(hands[0], cards), groupsFor(hands[1], cards)];
    let end = stages[0].node as SolverNode;
    stages.forEach((stage, v) => {
      let node: SolverNode = stage.node;
      for (const seen of line[s]) {
        if (node.kind !== DECISION) throw new RangeError("La calle terminó antes de lo que dice la línea");
        const who = node.player;
        const { reach } = stage;
        const move = matchMove(node, seen);
        const policy = stage.model.policy(node, cards, reach, ASSUMPTIONS.noiseReading);
        const probs = node.moves.map(() => new Float64Array(hands[who].n));
        act(policy, who === villain ? tilt : NEUTRAL, probs);
        // Contra mí cuentan mis cartas: las manos del rival que las usan no existen.
        const before = who === villain ? drop(reach[who], hands[who], ...hero) : reach[who];
        if (v === 0) {
          const after = before.map((x, i) => x * probs[move][i]);
          const [mine, his] = [node.invested[who], node.invested[1 - who]];
          readings.push({
            street, mine: who === seat, move: node.moves[move], pot: pot + mine + his, toCall: Math.max(0, his - mine),
            share: mass(after) / mass(before), byGroup: rates(groups[who], before, after),
            before: mixOf(groups[who], before), after: mixOf(groups[who], after),
          });
        }
        if (who === villain) stage.decisions.push({ street, policy, reach: before, hands: hands[who], move });
        const next = reach[who].map((x, i) => x * probs[move][i]);
        stage.reach = who === 0 ? [next, reach[1]] : [reach[0], next];
        node = node.next[move];
      }
      if (last && node.kind === DECISION && (open || node.player === seat)) stage.node = node;
      else if (last && !open) throw new RangeError("Al final de la línea no me toca decidir");
      end = node;
    });
    if (last) return { stages, readings, stats, past, start: Float64Array.from(input.ranges[villain]), end, fine: solved.fine };
    if (end.kind === DECISION) throw new RangeError("Falta alguna acción en una calle anterior");
    if (end.kind !== CHANCE) throw new RangeError("La mano había terminado en una calle anterior");
    const [stage] = stages;
    const next: [Float64Array, Float64Array] = [new Float64Array(1326), new Float64Array(1326)];
    for (const p of [0, 1] as const) hands[p].id.forEach((c, i) => (next[p][c] = stage.reach[p][i]));
    weights = next;
    const put = line[s].reduce((m, x) => Math.max(m, Math.min(x.to, stack)), 0);
    pot += 2 * put;
    stack -= put;
    sunk += put;
    past.push(...stage.decisions);
  }
  throw new RangeError("La línea está vacía");
}

function rates(groups: readonly Group[], before: Float64Array, after: Float64Array) {
  const all = emptyMix();
  const did = emptyMix();
  groups.forEach((g, i) => {
    all[g] += before[i];
    did[g] += after[i];
  });
  return Object.fromEntries(GROUPS.map((g) => [g, all[g] > 1e-9 ? did[g] / all[g] : null])) as Record<Group, number | null>;
}

/**
 * Rango del rival en este momento si fuese de una manera concreta. Vuelve a pesar cada mano por
 * todo lo que ha hecho: un rival que farolea más llega a la misma apuesta con otras manos.
 * `likelihood` es lo bien que esa versión explica la línea entera.
 */
export function rangeUnder(tilt: Tilt, stage: Stage, reading: Reading, villain: 0 | 1, hero: readonly Card[]): { reach: Float64Array; likelihood: number } {
  const his = stage.hands[villain];
  const reach = drop(Float64Array.from(his.id, (c) => reading.start[c]), his, ...hero);
  const initial = mass(reach);
  for (const { policy, hands, move } of [...reading.past, ...stage.decisions]) {
    const { moves, odds, n, strong } = policy;
    const times = multipliers(policy, tilt);
    let j = 0;
    for (let i = 0; i < his.n; i++) {
      while (j < n && hands.id[j] < his.id[i]) j++;
      if (j >= n || hands.id[j] !== his.id[i]) {
        reach[i] = 0;
        continue;
      }
      const t = times[strong[j]];
      let sum = 0;
      for (let m = 0; m < moves.length; m++) sum += odds[m * n + j] * t[m];
      reach[i] *= (odds[move * n + j] * t[move]) / sum;
    }
  }
  return { reach, likelihood: initial > 0 ? mass(reach) / initial : 0 };
}
