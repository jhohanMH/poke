import type { Card } from "@/shared/cards";
import { buildStreet, type Move, type StreetMenu, type StreetNode } from "@/strategy/betting";
import { addShowdown, compatible, makeShowdown, remaining, strengths, twins, type Hands, type Pair, type Showdown } from "@/strategy/matchup";

/**
 * Solver local de un subjuego mano a mano. En el river y el turn recorre todas las cartas por
 * venir; en el flop, una muestra con pesos (`deal`), así que su solución es más aproximada.
 *
 * Es CFR con descuento (arrepentimiento por t^1,5, sin negativos, y promedio cúbico) sobre rangos
 * enteros y con eliminación de cartas exacta. Entre las variantes medidas es la que menos error
 * deja por iteración. El resultado es un equilibrio aproximado de ESTE árbol: estos
 * rangos, estos tamaños y este stack. `exploitability` mide cuánto le falta para ser exacto.
 */
export interface SolverInput {
  board: readonly Card[];
  /** 0 = fuera de posición, 1 = en posición. */
  hands: Pair<Hands>;
  /** Bote y stack efectivo al empezar la calle. */
  pot: number;
  stack: number;
  /** Menú de la calle actual y de las siguientes; uno para los dos o uno por jugador. */
  menus: readonly (StreetMenu | readonly [StreetMenu, StreetMenu])[];
  observed?: readonly Move[];
  focus?: StreetMenu;
  /** Cartas representativas y cuántas representa cada una. Obligatorio en el flop. */
  deal?: (board: readonly Card[]) => { cards: Card[]; count: number[] };
}

export const DECISION = 0;
export const FOLD = 1;
export const SHOW = 2;
export const ALLIN = 3;
export const CHANCE = 4;

export interface DecisionNode {
  kind: typeof DECISION;
  player: 0 | 1;
  moves: Move[];
  invested: readonly [number, number];
  next: SolverNode[];
  /** Arrepentimiento y estrategia acumulada: [movimiento][mano]. */
  regret: Float32Array;
  total: Float32Array;
}
interface FoldNode {
  kind: typeof FOLD;
  loser: 0 | 1;
  /** Lo que gana o pierde cada jugador respecto al inicio del subjuego. */
  pay: Pair<number>;
}
interface ShowNode {
  kind: typeof SHOW;
  showdown: Showdown;
  put: number;
}
interface AllInNode {
  kind: typeof ALLIN;
  put: number;
  board: readonly Card[];
  /** Equity de 0 contra 1 con todas las cartas por venir: [mano de 0][mano de 1]. */
  table: Float32Array;
}
interface ChanceNode {
  kind: typeof CHANCE;
  cards: Card[];
  count: number[];
  next: SolverNode[];
  /**
   * Con una muestra, la carta representativa bloquea más de lo que debe: estos factores devuelven
   * a cada mano su probabilidad total. null si se recorren todas las cartas.
   */
  repair: Pair<Float64Array> | null;
  scale: number;
}
export type SolverNode = DecisionNode | FoldNode | ShowNode | AllInNode | ChanceNode;

interface Frame {
  sigma: Float64Array[];
  values: Float64Array[];
  reach: Float64Array;
}

/** Cómo juega un nodo el rival: probabilidad de cada movimiento por mano. */
export type Policy = (node: DecisionNode, reach: Float64Array, out: Float64Array[]) => void;

/**
 * Parte de cada mano que toma por error un camino que no le conviene. Mueve el equilibrio menos de
 * una milésima y hace que también se aprenda a jugar donde casi nadie llega, que es justo donde
 * acaba un rival que se equivoca.
 */
const TREMBLE = 1e-3;

export class Solver {
  readonly root: DecisionNode;
  readonly twin: Pair<Int16Array>;
  iterations = 0;
  decisions = 0;
  private readonly frames: Frame[] = [];
  private readonly width: number;
  private readonly withCard: Pair<Uint16Array[]>;
  private readonly mass: Float64Array;

  constructor(readonly input: SolverInput) {
    const { hands, board, menus } = input;
    if (board.length < 3 || board.length > 5) throw new RangeError("Hacen falta 3, 4 o 5 cartas comunes");
    if (board.length === 3 && !input.deal) throw new RangeError("En el flop hay que indicar qué cartas se muestrean");
    if (menus.length < 6 - board.length) throw new RangeError("Falta el menú de alguna calle");
    if (!hands[0].n || !hands[1].n) throw new RangeError("Un rango se ha quedado sin manos posibles");
    this.width = Math.max(hands[0].n, hands[1].n);
    this.mass = new Float64Array(this.width);
    this.twin = [twins(hands[0], hands[1]), twins(hands[1], hands[0])];
    const holders = (h: Hands) =>
      Array.from({ length: 52 }, (_, c) => Uint16Array.from(Array.from({ length: h.n }, (_, i) => i).filter((i) => h.a[i] === c || h.b[i] === c)));
    this.withCard = [holders(hands[0]), holders(hands[1])];
    const first = buildStreet(input.pot, input.stack, menus[0], { observed: input.observed, focus: input.focus });
    this.root = this.build(first, board, 0, new Map()) as DecisionNode;
  }

  private build(node: StreetNode, board: readonly Card[], sunk: number, shared: Map<string, StreetNode>): SolverNode {
    const { pot, stack, hands, menus } = this.input;
    if (node.type === "fold") {
      const lost = sunk + node.invested[node.loser];
      return { kind: FOLD, loser: node.loser, pay: node.loser === 0 ? [-lost, pot + lost] : [pot + lost, -lost] };
    }
    if (node.type === "turn") {
      this.decisions++;
      const size = node.moves.length * hands[node.player].n;
      return {
        kind: DECISION, player: node.player, moves: node.moves, invested: node.invested,
        next: node.next.map((n) => this.build(n, board, sunk, shared)),
        regret: new Float32Array(size), total: new Float32Array(size),
      };
    }
    const put = sunk + node.invested;
    if (board.length === 5) return { kind: SHOW, showdown: this.showdown(board), put };
    if (put >= stack - 1e-9) return { kind: ALLIN, put, board, table: this.allInEquity(board) };
    // El árbol de apuestas es el mismo para cualquier carta: solo cambian las manos.
    const key = `${board.length}|${put.toFixed(6)}`;
    const street = shared.get(key) ?? buildStreet(pot + 2 * put, stack - put, menus[board.length + 1 - this.input.board.length]);
    shared.set(key, street);
    const sampled = this.input.deal?.(board);
    const cards = sampled?.cards ?? remaining(board);
    const count = sampled?.count ?? cards.map(() => 1);
    const all = count.reduce((x, y) => x + y, 0);
    const repair = (h: Hands) => {
      const f = new Float64Array(h.n).fill(1);
      cards.forEach((c, k) => {
        for (let i = 0; i < h.n; i++) if (h.a[i] === c || h.b[i] === c) f[i] -= count[k] / all;
      });
      return f.map((x) => (x > 0 ? 1 / x : 0));
    };
    return {
      kind: CHANCE,
      cards,
      count,
      repair: sampled ? [repair(hands[0]), repair(hands[1])] : null,
      // Sin muestrear: vistas las dos manos y las 4 comunes quedan 44 cartas.
      scale: 1 / (sampled ? all : 48 - board.length),
      next: cards.map((c) => this.build(street, [...board, c], put, shared)),
    };
  }

  private readonly rivers = new Map<number, Showdown>();
  showdown(board: readonly Card[]): Showdown {
    // El orden de turn y river no cambia la mano: una sola tabla por mesa completa.
    const [x, y] = [Math.min(board[3], board[4]), Math.max(board[3], board[4])];
    const key = x * 52 + y;
    let sd = this.rivers.get(key);
    if (!sd) this.rivers.set(key, (sd = makeShowdown(board, this.input.hands)));
    return sd;
  }

  private readonly tables = new Map<string, Float32Array>();
  private allInEquity(board: readonly Card[]): Float32Array {
    const key = board.join();
    const done = this.tables.get(key);
    if (done) return done;
    const [x, y] = this.input.hands;
    const table = new Float32Array(x.n * y.n);
    const seen = new Float32Array(x.n * y.n);
    const deck = remaining(board);
    const add = (full: readonly Card[]) => {
      const v = strengths(full, x);
      const w = strengths(full, y);
      for (let i = 0; i < x.n; i++) {
        const s = v[i];
        if (!s) continue;
        const row = i * y.n;
        for (let j = 0; j < y.n; j++)
          if (w[j]) {
            table[row + j] += s > w[j] ? 1 : s === w[j] ? 0.5 : 0;
            seen[row + j]++;
          }
      }
    };
    if (board.length === 4) for (const c of deck) add([...board, c]);
    // En el flop basta una de cada cinco parejas de cartas: el error queda por debajo del de la muestra.
    else for (let i = 1, k = 0; i < deck.length; i++) for (let j = 0; j < i; j++) if (k++ % 5 === 0) add([...board, deck[i], deck[j]]);
    for (let i = 0; i < x.n; i++)
      for (let j = 0; j < y.n; j++) {
        const clash = x.a[i] === y.a[j] || x.a[i] === y.b[j] || x.b[i] === y.a[j] || x.b[i] === y.b[j];
        const at = i * y.n + j;
        table[at] = clash || !seen[at] ? 0 : table[at] / seen[at];
      }
    this.tables.set(key, table);
    return table;
  }

  private frame(depth: number): Frame {
    return (this.frames[depth] ??= {
      sigma: Array.from({ length: 8 }, () => new Float64Array(this.width)),
      values: Array.from({ length: 8 }, () => new Float64Array(this.width)),
      reach: new Float64Array(this.width),
    });
  }

  private current(node: DecisionNode, sigma: Float64Array[], sum: Float64Array) {
    const n = this.input.hands[node.player].n;
    const k = node.moves.length;
    const { regret } = node;
    sum.fill(0, 0, n);
    for (let m = 0, at = 0; m < k; m++) for (let i = 0; i < n; i++) sum[i] += regret[at++];
    for (let i = 0; i < n; i++) sum[i] = sum[i] > 0 ? 1 / sum[i] : 0;
    for (let m = 0, at = 0; m < k; m++) {
      const s = sigma[m];
      for (let i = 0; i < n; i++, at++) s[i] = sum[i] > 0 ? regret[at] * sum[i] : 1 / k;
    }
  }

  /** Estrategia media: la que converge al equilibrio. */
  readonly average: Policy = (node, _reach, out) => {
    const n = this.input.hands[node.player].n;
    const k = node.moves.length;
    const { total } = node;
    for (let i = 0; i < n; i++) {
      let sum = 0;
      for (let m = 0; m < k; m++) sum += total[m * n + i];
      for (let m = 0; m < k; m++) out[m][i] = sum > 0 ? total[m * n + i] / sum : 1 / k;
    }
  };

  private leaf(node: FoldNode | ShowNode | AllInNode, me: 0 | 1, reach: Float64Array, out: Float64Array) {
    const { hands, pot } = this.input;
    const mine = hands[me];
    if (node.kind === FOLD) {
      compatible(mine, hands[1 - me], this.twin[me], reach, out);
      const pay = node.pay[me];
      for (let i = 0; i < mine.n; i++) out[i] *= pay;
      return;
    }
    const win = pot + node.put;
    const lose = -node.put;
    out.fill(0, 0, mine.n);
    if (node.kind === SHOW) {
      addShowdown(node.showdown, me, this.twin[me], reach, win, pot / 2, lose, out);
      return;
    }
    const { table } = node;
    const nx = hands[0].n;
    const ny = hands[1].n;
    compatible(mine, hands[1 - me], this.twin[me], reach, this.mass);
    if (me === 0)
      for (let i = 0; i < nx; i++) {
        let eq = 0;
        const row = i * ny;
        for (let j = 0; j < ny; j++) eq += reach[j] * table[row + j];
        out[i] = lose * this.mass[i] + (win - lose) * eq;
      }
    else {
      for (let i = 0; i < nx; i++) {
        const r = reach[i];
        if (!r) continue;
        const row = i * ny;
        for (let j = 0; j < ny; j++) out[j] += r * table[row + j];
      }
      for (let j = 0; j < ny; j++) out[j] = lose * this.mass[j] + (win - lose) * (this.mass[j] - out[j]);
    }
  }

  private chance(
    node: ChanceNode, me: 0 | 1, reach: Float64Array, out: Float64Array, depth: number,
    visit: (child: SolverNode, reach: Float64Array, out: Float64Array) => void,
  ) {
    const f = this.frame(depth);
    const n = this.input.hands[me].n;
    const m = this.input.hands[1 - me].n;
    const mine = node.repair?.[me];
    const his = node.repair?.[1 - me];
    out.fill(0, 0, n);
    for (let c = 0; c < node.cards.length; c++) {
      const card = node.cards[c];
      const times = node.count[c];
      if (his) for (let j = 0; j < m; j++) f.reach[j] = reach[j] * his[j];
      else for (let j = 0; j < m; j++) f.reach[j] = reach[j];
      for (const j of this.withCard[1 - me][card]) f.reach[j] = 0;
      const v = f.values[0];
      visit(node.next[c], f.reach, v);
      for (const i of this.withCard[me][card]) v[i] = 0;
      for (let i = 0; i < n; i++) out[i] += times * v[i];
    }
    for (let i = 0; i < n; i++) out[i] *= mine ? node.scale * mine[i] : node.scale;
  }

  private walk(node: SolverNode, me: 0 | 1, reach: Float64Array, out: Float64Array, depth: number, weight: number) {
    if (node.kind === CHANCE) {
      this.chance(node, me, reach, out, depth, (child, r, v) => this.walk(child, me, r, v, depth + 1, weight));
      return;
    }
    if (node.kind !== DECISION) {
      this.leaf(node, me, reach, out);
      return;
    }
    const f = this.frame(depth);
    const k = node.moves.length;
    this.current(node, f.sigma, f.reach);
    const n = this.input.hands[me].n;
    out.fill(0, 0, n);
    if (node.player === me) {
      for (let m = 0; m < k; m++) {
        const v = f.values[m];
        this.walk(node.next[m], me, reach, v, depth + 1, weight);
        const s = f.sigma[m];
        for (let i = 0; i < n; i++) out[i] += s[i] * v[i];
      }
      const { regret } = node;
      const { keep } = this;
      for (let m = 0; m < k; m++) {
        const v = f.values[m];
        const row = m * n;
        for (let i = 0; i < n; i++) {
          const r = regret[row + i] * keep + v[i] - out[i];
          regret[row + i] = r > 0 ? r : 0;
        }
      }
      return;
    }
    const his = this.input.hands[1 - me].n;
    const { total } = node;
    for (let m = 0; m < k; m++) {
      const s = f.sigma[m];
      const row = m * his;
      let any = 0;
      for (let j = 0; j < his; j++) {
        total[row + j] += weight * reach[j] * s[j];
        any += f.reach[j] = reach[j] * Math.max(s[j], TREMBLE);
      }
      if (any <= 0) continue;
      const v = f.values[0];
      this.walk(node.next[m], me, f.reach, v, depth + 1, weight);
      for (let i = 0; i < n; i++) out[i] += v[i];
    }
  }

  private keep = 0;
  step() {
    const t = ++this.iterations;
    const past = (t - 1) ** 1.5;
    this.keep = past / (past + 1);
    const out = new Float64Array(this.width);
    for (const me of [0, 1] as const) this.walk(this.root, me, this.input.hands[1 - me].w, out, 0, t ** 3);
  }

  /** Itera hasta agotar el tiempo, las iteraciones o alcanzar la precisión pedida (fracción del bote). */
  run({ iterations = Infinity, ms = Infinity, target = 0 }: { iterations?: number; ms?: number; target?: number }) {
    const end = performance.now() + ms;
    let check = 25;
    for (let i = 0; i < iterations; i++) {
      this.step();
      if (performance.now() >= end) break;
      if (target > 0 && this.iterations >= check) {
        if (this.exploitability() <= target) break;
        check = Math.ceil(this.iterations * 1.5);
      }
    }
    return this;
  }

  /**
   * Valor de cada mano de `me` cuando el rival sigue `his`. Con `mine` nulo responde siempre con lo
   * mejor; si no, sigue esa estrategia. El resultado va multiplicado por el peso rival compatible.
   */
  value(
    node: SolverNode, me: 0 | 1, reach: Float64Array, his: Policy, mine: Policy | null, out: Float64Array, depth = 0,
    each?: (node: DecisionNode, values: Float64Array[], reach: Float64Array) => void,
  ) {
    if (node.kind === CHANCE) {
      this.chance(node, me, reach, out, depth, (child, r, v) => this.value(child, me, r, his, mine, v, depth + 1, each));
      return;
    }
    if (node.kind !== DECISION) {
      this.leaf(node, me, reach, out);
      return;
    }
    const f = this.frame(depth);
    const k = node.moves.length;
    const n = this.input.hands[me].n;
    if (node.player === me) {
      for (let m = 0; m < k; m++) this.value(node.next[m], me, reach, his, mine, f.values[m], depth + 1, each);
      each?.(node, f.values, reach);
      if (mine) {
        mine(node, reach, f.sigma);
        out.fill(0, 0, n);
        for (let m = 0; m < k; m++) for (let i = 0; i < n; i++) out[i] += f.sigma[m][i] * f.values[m][i];
      } else {
        out.fill(-Infinity, 0, n);
        for (let m = 0; m < k; m++) for (let i = 0; i < n; i++) if (f.values[m][i] > out[i]) out[i] = f.values[m][i];
      }
      return;
    }
    const m0 = this.input.hands[1 - me].n;
    his(node, reach, f.sigma);
    out.fill(0, 0, n);
    for (let m = 0; m < k; m++) {
      let any = 0;
      for (let j = 0; j < m0; j++) any += f.reach[j] = reach[j] * f.sigma[m][j];
      if (any <= 0) continue;
      this.value(node.next[m], me, f.reach, his, mine, f.values[0], depth + 1, each);
      for (let i = 0; i < n; i++) out[i] += f.values[0][i];
    }
  }

  private weighted(me: 0 | 1, values: Float64Array): number {
    const { hands } = this.input;
    const mass = compatible(hands[me], hands[1 - me], this.twin[me], hands[1 - me].w);
    let sum = 0;
    let total = 0;
    for (let i = 0; i < hands[me].n; i++) {
      sum += hands[me].w[i] * values[i];
      total += hands[me].w[i] * mass[i];
    }
    return sum / total;
  }

  /** Valor medio del subjuego para cada jugador; suman el bote. */
  gameValue(): Pair<number> {
    const out = new Float64Array(this.width);
    this.value(this.root, 0, this.input.hands[1].w, this.average, this.average, out);
    const v = this.weighted(0, out);
    return [v, this.input.pot - v];
  }

  /** Lo que ganaría de media, en fracción del bote, quien conociera la estrategia del otro. */
  exploitability(): number {
    const out = new Float64Array(this.width);
    let sum = -this.input.pot;
    for (const me of [0, 1] as const) {
      this.value(this.root, me, this.input.hands[1 - me].w, this.average, null, out);
      sum += this.weighted(me, out);
    }
    return sum / 2 / this.input.pot;
  }
}
