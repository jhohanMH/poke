import { rankOf, suitOf, type Card } from "@/shared/cards";
import { ASSUMPTIONS } from "./assumptions";
import type { Move } from "./betting";
import { readHand, type HandReading } from "./hand-reading";
import { addShowdown, clash, compatible, handEquity, remaining, Runouts, strengths, type Hands, type Pair, type Showdown } from "./matchup";
import { act, calibrate, NEUTRAL, type NodePolicy, type Tilt } from "./policy";
import { ALLIN, CHANCE, DECISION, FOLD, SHOW, type DecisionNode, type Solver, type SolverNode } from "./solver";

/** El resto de la mano visto desde mis dos cartas: yo elijo, el rival sigue su política. */
export type PlayNode =
  | { type: "mine"; moves: Move[]; next: PlayNode[] }
  | { type: "his"; policy: NodePolicy; next: PlayNode[] }
  /** Alguien se retira: `net` es lo que cambian mis fichas desde el inicio de la calle. */
  | { type: "end"; net: number }
  /** Se enseñan las manos: posiciones del rival ordenadas de peor a mejor y mi fuerza. */
  | { type: "show"; order: Uint16Array; value: Uint16Array; strength: number; put: number }
  /** All-in con cartas por venir: mi equity contra cada mano suya. */
  | { type: "allin"; equity: ArrayLike<number>; put: number }
  | { type: "deal"; cards: Card[]; count: number[]; next: PlayNode[] };

/** Convierte fichas ganadas o perdidas en lo que se quiere maximizar: fichas, o premio con ICM. */
export type Utility = (net: number) => number;
export const CHIPS: Utility = (net) => net;

export const mass = (reach: ArrayLike<number>) => {
  let s = 0;
  for (let i = 0; i < reach.length; i++) s += reach[i];
  return s;
};

/** Valora un árbol suponiendo que yo respondo siempre con lo mejor contra esa versión del rival. */
export class Evaluator {
  private readonly pool: { reach: Float64Array; probs: Float64Array[] }[] = [];

  constructor(
    private readonly his: Hands,
    /** Bote al empezar la calle. */
    private readonly pot: number,
    public tilt: Tilt = NEUTRAL,
    private readonly utility: Utility = CHIPS,
  ) {}

  private frame(depth: number) {
    const { n } = this.his;
    return (this.pool[depth] ??= { reach: new Float64Array(n), probs: Array.from({ length: 8 }, () => new Float64Array(n)) });
  }

  /** Valor medio por mano compatible. */
  mean(node: PlayNode, reach: Float64Array): number {
    const m = mass(reach);
    return m > 0 ? this.value(node, reach) / m : 0;
  }

  /** Valor esperado multiplicado por la masa de `reach`. */
  value(node: PlayNode, reach: Float64Array, depth = 0): number {
    const { pot, his } = this;
    switch (node.type) {
      case "end":
        return this.utility(node.net) * mass(reach);
      case "show": {
        let win = 0;
        let tie = 0;
        let lose = 0;
        const { order, value, strength } = node;
        for (let i = 0; i < order.length; i++) {
          const r = reach[order[i]];
          if (value[i] < strength) win += r;
          else if (value[i] === strength) tie += r;
          else lose += r;
        }
        return win * this.utility(pot + node.put) + tie * this.utility(pot / 2) + lose * this.utility(-node.put);
      }
      case "allin": {
        let win = 0;
        let all = 0;
        for (let i = 0; i < his.n; i++) {
          win += reach[i] * node.equity[i];
          all += reach[i];
        }
        return win * this.utility(pot + node.put) + (all - win) * this.utility(-node.put);
      }
      case "mine": {
        let best = -Infinity;
        for (const n of node.next) best = Math.max(best, this.value(n, reach, depth + 1));
        return best;
      }
      case "his": {
        const f = this.frame(depth);
        act(node.policy, this.tilt, f.probs);
        let sum = 0;
        for (let m = 0; m < node.next.length; m++) {
          let any = 0;
          for (let i = 0; i < his.n; i++) any += f.reach[i] = reach[i] * f.probs[m][i];
          if (any > 1e-12) sum += this.value(node.next[m], f.reach, depth + 1);
        }
        return sum;
      }
      case "deal": {
        const f = this.frame(depth);
        let sum = 0;
        let seen = 0;
        for (let c = 0; c < node.cards.length; c++) {
          const card = node.cards[c];
          let left = 0;
          for (let i = 0; i < his.n; i++) left += f.reach[i] = his.a[i] === card || his.b[i] === card ? 0 : reach[i];
          seen += left * node.count[c];
          sum += node.count[c] * this.value(node.next[c], f.reach, depth + 1);
        }
        // La masa se corrige para que la probabilidad total de las cartas sea 1, también con muestra.
        return seen > 0 ? (sum * mass(reach)) / seen : 0;
      }
    }
  }
}

/** Lo que cambia la próxima carta para mí y para la mesa. */
export type CardEffect = "mejora" | "proyecto" | "color" | "empareja" | "alta" | "blanca";

export interface CardGroup {
  effect: CardEffect;
  cards: Card[];
  /** Carta que representa al grupo. */
  sample: Card;
}

const RANKED = ["highCard", "pair", "twoPair", "trips", "straight", "flush", "fullHouse", "quads", "straightFlush"];
const hasDraw = (h: HandReading) => h.flushDraw !== null || h.straightOuts > 0;

export function effectOf(board: readonly Card[], hero: readonly [Card, Card], c: Card): { effect: CardEffect; after: HandReading } {
  const before = readHand(hero, board);
  const after = readHand(hero, [...board, c]);
  // Si la mesa se empareja sube la categoría de todos, pero `made` no cambia: eso no es mejorar.
  const improves = RANKED.indexOf(after.category) > RANKED.indexOf(before.category) && after.made !== "board" && after.made !== before.made;
  const suited = board.filter((b) => suitOf(b) === suitOf(c)).length;
  const effect: CardEffect = improves ? "mejora"
    : suited >= 2 ? "color"
    : board.some((b) => rankOf(b) === rankOf(c)) ? "empareja"
    : !hasDraw(before) && hasDraw(after) ? "proyecto"
    : rankOf(c) > Math.max(...board.map(rankOf)) ? "alta"
    : "blanca";
  return { effect, after };
}

/**
 * Agrupa las cartas por venir según lo que hacen con mi mano y elige una que represente a cada
 * grupo. Al pesar cada una por su tamaño, mis probabilidades de ligar quedan exactas; la muestra
 * solo aproxima lo que le pasa al resto de manos.
 *
 * `score` ordena las cartas de cada grupo de peor a mejor para mí. Con varias muestras, la primera
 * toma cartas del tercio malo, la siguiente del medio y la otra del bueno: promediarlas corrige el
 * sesgo de fiarse de una sola.
 */
export function groupCards(
  board: readonly Card[], hero: readonly [Card, Card], size: number,
  { score, variant = 0, variants = 1 }: { score?: (c: Card) => number; variant?: number; variants?: number } = {},
): CardGroup[] {
  const groups = new Map<string, { effect: CardEffect; cards: Card[] }>();
  const value = new Map<Card, number>();
  for (const c of remaining([...board, ...hero])) {
    const { effect, after } = effectOf(board, hero, c);
    const key = `${effect}|${after.made}|${after.flushDraw}|${Math.min(2, after.straightOuts)}`;
    const g = groups.get(key);
    if (g) g.cards.push(c);
    else groups.set(key, { effect, cards: [c] });
    value.set(c, score ? score(c) : rankOf(c) + suitOf(c) / 10);
  }
  const byValue = (x: Card, y: Card) => value.get(x)! - value.get(y)!;
  const list = [...groups.values()].sort((x, y) => y.cards.length - x.cards.length);
  while (list.length > size) {
    const small = list.pop()!;
    const home = list.findLast((g) => g.effect === small.effect) ?? list.find((g) => g.effect !== "mejora") ?? list[0];
    home.cards.push(...small.cards);
    list.sort((x, y) => y.cards.length - x.cards.length);
  }
  for (const g of list) g.cards.sort(byValue);
  while (list.length < size && list[0].cards.length > 2) {
    const [{ effect, cards }] = list;
    const half = cards.length >> 1;
    list.splice(0, 1, { effect, cards: cards.slice(0, half) }, { effect, cards: cards.slice(half) });
    list.sort((x, y) => y.cards.length - x.cards.length);
  }
  return list.map((g) => ({ ...g, sample: g.cards[Math.floor(((variant + 0.5) / variants) * g.cards.length)] }));
}

/** Parte del rango rival que sigue ante una apuesta de dos tercios si quien apuesta no regala nada. */
const CONTINUES = 0.6;

/** Lo impreciso que es un jugador: margen de EV que confunde, en fracción del bote, y cuántas veces decide a ojo. */
export interface Blur {
  noise: number;
  share: number;
}
export const READING: Blur = { noise: ASSUMPTIONS.noiseReading, share: ASSUMPTIONS.byEyeReading };
export const AHEAD: Blur = { noise: ASSUMPTIONS.noiseAhead, share: ASSUMPTIONS.byEyeAhead };
export const EXACT: Blur = { noise: 0, share: 0 };

/**
 * Convierte un subjuego resuelto en la forma de jugar de una persona. Casi siempre hace lo que dice
 * el equilibrio, con su misma mezcla; el resto decide a ojo: elige más lo que más vale y confunde lo
 * que vale casi igual. En conjunto conserva la frecuencia de cada acción.
 */
export class HumanModel {
  private readonly q: Pair<Map<DecisionNode, Float32Array>> = [new Map(), new Map()];
  private readonly runouts = new Map<string, Runouts>();

  constructor(readonly solver: Solver) {
    const { hands } = solver.input;
    const out = new Float64Array(Math.max(hands[0].n, hands[1].n));
    for (const me of [0, 1] as const) {
      const { n } = hands[me];
      const weight = new Float64Array(n);
      solver.value(solver.root, me, hands[1 - me].w, solver.average, solver.average, out, 0, (node, values, reach) => {
        compatible(hands[me], hands[1 - me], solver.twin[me], reach, weight);
        const q = new Float32Array(node.moves.length * n);
        for (let m = 0; m < node.moves.length; m++) for (let i = 0; i < n; i++) q[m * n + i] = weight[i] > 1e-12 ? values[m][i] / weight[i] : 0;
        this.q[me].set(node, q);
      });
    }
  }

  /** EV de cada jugada de una mano si los dos siguen el equilibrio, respecto al inicio de la calle. */
  theory(node: DecisionNode, hand: number): number[] {
    const q = this.q[node.player].get(node);
    const { n } = this.solver.input.hands[node.player];
    return node.moves.map((_, m) => q?.[m * n + hand] ?? 0);
  }

  /** Cómo juega este nodo quien tiene el turno. `reach` son los pesos de ambos al llegar. */
  policy(node: DecisionNode, board: readonly Card[], reach: Pair<Float64Array>, { noise, share }: Blur): NodePolicy {
    const { solver } = this;
    const own = reach[node.player];
    const n = own.length;
    const k = node.moves.length;
    const exact = Array.from({ length: k }, () => new Float64Array(n));
    solver.average(node, own, exact);
    const strong = node.moves.some((m) => m.kind === "bet") ? this.strongHands(node.player, board, reach) : new Uint8Array(n);
    const odds = new Float64Array(k * n);
    const total = mass(own);
    const q = this.q[node.player].get(node);
    if (!noise || !share || !q || total <= 0) {
      for (let m = 0; m < k; m++) odds.set(exact[m], m * n);
      const plain: NodePolicy = { moves: node.moves, odds, n, strong };
      if (total > 0) plain.shift = calibrate(plain, own);
      return plain;
    }
    const scale = 1 / (noise * (solver.input.pot + node.invested[0] + node.invested[1]));
    for (let i = 0; i < n; i++) {
      let best = -Infinity;
      for (let m = 0; m < k; m++) best = Math.max(best, q[m * n + i]);
      for (let m = 0; m < k; m++) odds[m * n + i] = Math.exp(Math.max(-30, (q[m * n + i] - best) * scale));
    }
    const policy: NodePolicy = { moves: node.moves, odds, n, strong };
    const want = exact.map((p) => {
      let s = 0;
      for (let i = 0; i < n; i++) s += p[i] * own[i];
      return Math.min(1, Math.max(1e-4, s / total));
    });
    const probs = Array.from({ length: k }, () => new Float64Array(n));
    for (let round = 0; round < 12; round++) {
      act(policy, NEUTRAL, probs);
      let worst = 0;
      for (let m = 0; m < k; m++) {
        let s = 0;
        for (let i = 0; i < n; i++) s += probs[m][i] * own[i];
        const got = Math.max(1e-6, s / total);
        worst = Math.max(worst, Math.abs(got - want[m]));
        const f = Math.max(0.05, Math.min(20, want[m] / got));
        for (let i = 0; i < n; i++) odds[m * n + i] *= f;
      }
      if (worst < 0.003) break;
    }
    act(policy, NEUTRAL, probs);
    for (let m = 0; m < k; m++) for (let i = 0; i < n; i++) odds[m * n + i] = (1 - share) * exact[m][i] + share * probs[m][i];
    policy.shift = calibrate(policy, own);
    return policy;
  }

  private strongHands(who: 0 | 1, board: readonly Card[], reach: Pair<Float64Array>): Uint8Array {
    const { solver } = this;
    const { hands } = solver.input;
    const other = (1 - who) as 0 | 1;
    let equity: (me: 0 | 1, r: Float64Array) => Float64Array;
    if (board.length === 5) {
      const sd = solver.showdown(board);
      equity = (me, r) => {
        const out = new Float64Array(hands[me].n);
        addShowdown(sd, me, solver.twin[me], r, 1, 0.5, 0, out);
        const m = compatible(hands[me], hands[1 - me], solver.twin[me], r);
        return out.map((x, i) => (m[i] > 1e-12 ? x / m[i] : 0.5));
      };
    } else {
      const key = board.join();
      let r = this.runouts.get(key);
      if (!r) this.runouts.set(key, (r = new Runouts(board, hands, board.length === 3 ? 12 : 1)));
      equity = (me, w) => r.equity(me, w);
    }
    const his = equity(other, reach[who]);
    const top = new Float64Array(his.length);
    let left = CONTINUES * mass(reach[other]);
    for (const i of Uint16Array.from(his, (_, i) => i).sort((x, y) => his[y] - his[x])) {
      if (left <= 0) break;
      top[i] = Math.min(reach[other][i], left);
      left -= top[i];
    }
    return Uint8Array.from(equity(who, top), (e) => (e >= 0.5 ? 1 : 0));
  }

  /** Árbol de decisiones desde un nodo, visto con mis cartas. */
  tree(
    from: SolverNode, board: readonly Card[], seat: 0 | 1, cards: readonly [Card, Card], reach: Pair<Float64Array>, blur: Blur = AHEAD,
  ): PlayNode {
    const { solver } = this;
    const { hands } = solver.input;
    const villain = (1 - seat) as 0 | 1;
    const his = hands[villain];
    const mine: Hands = { n: 1, id: Uint16Array.of(0), a: Uint8Array.of(cards[0]), b: Uint8Array.of(cards[1]), w: Float64Array.of(1) };
    const strength = new Map<Showdown, number>();
    const equity = new Map<string, Float64Array>();

    const convert = (node: SolverNode, full: readonly Card[], r: Pair<Float64Array>): PlayNode => {
      switch (node.kind) {
        case FOLD:
          return { type: "end", net: node.pay[seat] };
        case SHOW: {
          const { order, value } = node.showdown[villain];
          let s = strength.get(node.showdown);
          if (s === undefined) strength.set(node.showdown, (s = strengths(full, mine)[0]));
          return { type: "show", order, value, strength: s, put: node.put };
        }
        case ALLIN: {
          const key = full.join();
          let e = equity.get(key);
          if (!e) equity.set(key, (e = handEquity(full, cards, his)));
          return { type: "allin", equity: e, put: node.put };
        }
        case CHANCE: {
          const open = node.cards.map((c, i) => [c, i] as const).filter(([c]) => !cards.includes(c));
          return {
            type: "deal",
            cards: open.map(([c]) => c),
            count: open.map(([, i]) => node.count[i]),
            next: open.map(([c, i]) => convert(node.next[i], [...full, c], [drop(r[0], hands[0], c), drop(r[1], hands[1], c)])),
          };
        }
        case DECISION: {
          const follow = (probs: Float64Array[]) =>
            node.next.map((next, m) => {
              const own = r[node.player].map((x, i) => x * probs[m][i]);
              return convert(next, full, node.player === 0 ? [own, r[1]] : [r[0], own]);
            });
          const probs = node.moves.map(() => new Float64Array(hands[node.player].n));
          if (node.player === seat) {
            solver.average(node, r[seat], probs);
            return { type: "mine", moves: node.moves, next: follow(probs) };
          }
          const policy = this.policy(node, full, r, blur);
          act(policy, NEUTRAL, probs);
          return { type: "his", policy, next: follow(probs) };
        }
      }
    };
    return convert(from, board, reach);
  }
}

/** Quita de un rango las manos que llevan esa carta. */
export const drop = (r: Float64Array, h: Hands, ...cards: Card[]) => r.map((x, i) => (clash(h, i, cards) ? 0 : x));
