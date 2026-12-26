import type { Card } from "@/shared/cards";
import { COMBO_A, COMBO_B, comboIndex } from "@/worker/equity";
import { evaluate7 } from "@/worker/evaluator";
import { createRng } from "@/worker/rng";
import { analyseSpot, type Analysis } from "./analyse-spot";
import { ASSUMPTIONS } from "./assumptions";
import { buildStreet, follow, type Move } from "./betting";
import type { Pair } from "./matchup";
import { act, type Tilt } from "./policy";
import { rangeWeights, type RangeSpec } from "./ranges";
import { EFFORT, readLine, type Effort, type Memory, type Progress, type Reading } from "./read-line";
import { CHANCE, DECISION, FOLD } from "./solver";
import { MENUS, type SpotInput } from "./spot";
import { meanTilt, nextHand, observe, stranger, type Beliefs } from "./tendencies";
import { explain, type Explanation } from "./voice";

/** De dónde sale una mano de práctica. Rangos y fichas son supuestos del ejercicio. */
export interface Scenario {
  title: string;
  /** Lugar que ocupo: 0 actúa primero en cada calle. */
  seat: 0 | 1;
  pot: number;
  stack: number;
  ranges: Pair<RangeSpec>;
}
const band = (from: number, to: number): RangeSpec => ({ kind: "band", from, to });
export const SCENARIOS: readonly Scenario[] = [
  { title: "Subiste desde el botón y pagó la ciega grande", seat: 1, pot: 5.5, stack: 97.5, ranges: [band(0.06, 0.45), band(0, 0.42)] },
  { title: "Defendiste la ciega grande contra el botón", seat: 0, pot: 5.5, stack: 97.5, ranges: [band(0.06, 0.45), band(0, 0.42)] },
  { title: "Resubiste desde la ciega y te pagó", seat: 0, pot: 20.5, stack: 90, ranges: [band(0, 0.1), band(0.04, 0.2)] },
  { title: "Pagaste una resubida en posición", seat: 1, pot: 20.5, stack: 90, ranges: [band(0, 0.1), band(0.04, 0.2)] },
  { title: "Ciega contra ciega, con 30 ciegas detrás", seat: 0, pot: 6, stack: 27, ranges: [band(0, 0.5), band(0.1, 0.6)] },
];

export interface Step {
  street: number;
  mine: boolean;
  move: Move;
  /** Bote y apuesta pendiente justo antes. */
  pot: number;
  toCall: number;
}

export interface Ending {
  kind: "fold" | "showdown";
  /** Lo que gano o pierdo respecto al inicio de la mano de práctica, contando medio bote como mío. */
  winner: "me" | "rival" | "tie";
  net: number;
  villain: [Card, Card];
}

/** Lo que se ve de la mano en cada momento. */
export interface Round {
  hand: number;
  scenario: Scenario;
  hero: [Card, Card];
  board: Card[];
  pot: number;
  toCall: number;
  behind: number;
  log: Step[];
  /** Mis opciones; vacío si la mano terminó. */
  options: Move[];
  end: Ending | null;
}

export interface Study {
  analysis: Analysis;
  explanation: Explanation;
}

/**
 * Partida de práctica contra un rival con tendencias que no se enseñan y que a veces cambian. Cada
 * mano empieza en el turn, con el flop pasado por los dos. Lo que se aprende de él sale solo de lo
 * que hace, igual que en una mesa.
 */
export class Session {
  beliefs: Beliefs = stranger();
  private readonly next: () => number;
  private tilt: Tilt;
  private scenario = SCENARIOS[0];
  private ranges: Pair<Float32Array> = [new Float32Array(1326), new Float32Array(1326)];
  private hero: [Card, Card] = [0, 1];
  private villain: [Card, Card] = [2, 3];
  private runout: Card[] = [];
  private line: Move[][] = [];
  private memory: Memory = new Map();
  private previous: Analysis | undefined;
  private options: Move[] = [];
  private hand = 0;

  constructor(seed: number, private readonly effort: Effort = EFFORT) {
    const rng = createRng(seed);
    this.next = () => rng() / 2 ** 32;
    this.tilt = { fold: this.normal(), raise: this.normal(), bluff: this.normal(), value: this.normal() };
    // Un rival neutro no enseña nada: al menos una de las dos tendencias que más se ven está marcada.
    const key = this.next() < 0.5 ? "fold" : "bluff";
    if (Math.abs(this.tilt[key]) < 1) this.tilt[key] = this.next() < 0.5 ? -1.4 : 1.4;
  }

  private normal() {
    return 1.1 * Math.sqrt(-2 * Math.log(1 - this.next())) * Math.cos(2 * Math.PI * this.next());
  }

  /** Cómo jugaba de verdad, para enseñarlo al terminar. */
  get truth(): Tilt {
    return { ...this.tilt };
  }

  private get board() {
    return this.runout.slice(0, 3 + this.line.length);
  }
  private spot(): SpotInput {
    const { pot, stack, seat } = this.scenario;
    return { hero: this.hero, seat, board: this.board, from: 4, ranges: this.ranges, pot, stack, line: this.line, beliefs: this.beliefs };
  }
  private read(): Reading {
    return readLine(this.spot(), this.effort, meanTilt(this.beliefs), { memory: this.memory, open: true });
  }

  /** Reparte otra mano y juega por el rival hasta que me toque. */
  deal(): Round {
    if (this.hand++) {
      this.beliefs = nextHand(this.beliefs);
      if (this.next() < 0.1) this.tilt[(["fold", "raise", "bluff", "value"] as const)[Math.floor(this.next() * 4)]] = this.normal();
    }
    this.scenario = SCENARIOS[Math.floor(this.next() * SCENARIOS.length)];
    this.ranges = [rangeWeights(this.scenario.ranges[0]), rangeWeights(this.scenario.ranges[1])];
    const used = new Set<Card>();
    const draw = (w: Float32Array): [Card, Card] => {
      let left = this.next() * w.reduce((s, x, i) => s + (used.has(COMBO_A[i]) || used.has(COMBO_B[i]) ? 0 : x), 0);
      for (let i = 0; i < 1326; i++) {
        if (used.has(COMBO_A[i]) || used.has(COMBO_B[i])) continue;
        if (w[i] > 0 && (left -= w[i]) <= 0) {
          used.add(COMBO_A[i]).add(COMBO_B[i]);
          return [COMBO_A[i], COMBO_B[i]];
        }
      }
      throw new Error("Rango vacío");
    };
    const { seat } = this.scenario;
    this.hero = draw(this.ranges[seat]);
    this.villain = draw(this.ranges[1 - seat]);
    this.runout = [];
    while (this.runout.length < 5) {
      const c = Math.floor(this.next() * 52);
      if (!used.has(c)) this.runout.push(c);
      used.add(c);
    }
    this.line = [[]];
    this.memory.clear();
    this.previous = undefined;
    return this.advance();
  }

  /** Mi jugada, por su posición en `options`, y lo que el rival haga después. */
  play(choice: number): Round {
    const move = this.options[choice];
    if (!move) throw new RangeError("Esa opción no existe");
    this.line = [...this.line.slice(0, -1), [...this.line[this.line.length - 1], move]];
    return this.advance();
  }

  /** Estudia la decisión que tengo delante. */
  study(progress?: Progress): Study {
    const { analysis } = analyseSpot(this.spot(), this.effort, { progress, memory: this.memory });
    const { hero, beliefs, previous } = this;
    const explanation = explain(analysis, { hero, board: this.board, beliefs, unit: "BB", previous });
    this.previous = analysis;
    return { analysis, explanation };
  }

  /** Las opciones del árbol que se estudiará, sin esperar a resolverlo. */
  private ahead(): Move[] {
    const { pot, stack } = this.street();
    const street = this.board.length as 4 | 5;
    const observed = this.line[this.line.length - 1];
    return follow(buildStreet(pot, stack, MENUS[street].base, { observed, focus: MENUS[street].focus }), observed).node.moves;
  }

  /** Bote y stack al empezar la calle actual. */
  private street() {
    let { pot, stack } = this.scenario;
    for (const moves of this.line.slice(0, -1)) {
      const put = moves.reduce((m, x) => Math.max(m, x.to), 0);
      pot += 2 * put;
      stack -= put;
    }
    return { pot, stack };
  }

  private advance(): Round {
    const { seat } = this.scenario;
    for (;;) {
      // Si abro yo la calle no hay nada que leer todavía: la mesa se enseña sin esperar.
      if (seat === 0 && !this.line[this.line.length - 1].length) {
        this.options = this.ahead();
        return this.view(null);
      }
      const reading = this.read();
      const { end, stages: [stage] } = reading;
      if (end.kind === CHANCE) {
        this.line = [...this.line, []];
        continue;
      }
      if (end.kind !== DECISION) return this.finish(reading, end.kind === FOLD ? end.loser : null);
      if (end.player === seat) {
        this.options = reading.fine ? end.moves : this.ahead();
        return this.view(null);
      }
      const policy = stage.model.policy(end, stage.board, stage.reach, ASSUMPTIONS.noiseReading);
      const probs = end.moves.map(() => new Float64Array(policy.n));
      act(policy, this.tilt, probs);
      const mine = stage.hands[1 - seat].id.indexOf(comboIndex(...this.villain));
      const reach = stage.reach[1 - seat];
      const all = reach.reduce((s, x) => s + x, 0);
      // Si su mano ya se había descartado por improbable, actúa como el conjunto de su rango.
      const chance = (p: Float64Array) => (mine >= 0 ? p[mine] : p.reduce((s, x, i) => s + x * reach[i], 0) / all);
      let left = this.next();
      let move = end.moves.findIndex((_, m) => (left -= chance(probs[m])) <= 0);
      if (move < 0) move = end.moves.length - 1;
      this.line = [...this.line.slice(0, -1), [...this.line[this.line.length - 1], end.moves[move]]];
    }
  }

  private finish(reading: Reading, loser: 0 | 1 | null): Round {
    const { seat } = this.scenario;
    // Se aprende al terminar, que es cuando se sabe si enseñó la mano.
    const id = comboIndex(...this.villain);
    for (const { policy, reach, move, street, hands } of [...reading.past, ...reading.stages[0].decisions]) {
      const at = hands.id.indexOf(id);
      this.beliefs = observe(this.beliefs, { policy, reach, move, street, shown: loser === null && at >= 0 ? at : undefined });
    }
    const { pot, stack } = this.street();
    const last = this.line[this.line.length - 1];
    const put = last.reduce((m, x) => Math.max(m, x.to), 0);
    const half = this.scenario.pot / 2;
    const spent = this.scenario.stack - stack;
    if (loser !== null) {
      // Lo que nadie pagó vuelve a quien apostó: el que se retira pierde solo lo que ya había puesto.
      const lost = spent + this.invested(loser);
      return this.view({ kind: "fold", winner: loser === seat ? "rival" : "me", net: (loser === seat ? -1 : 1) * (half + lost), villain: this.villain });
    }
    const [a, b] = [this.hero, this.villain].map((h) => evaluate7(...([...this.runout, ...h] as [Card, Card, Card, Card, Card, Card, Card])));
    const at = (pot + 2 * put) / 2;
    return this.view({ kind: "showdown", winner: a > b ? "me" : a < b ? "rival" : "tie", net: a > b ? at : a < b ? -at : 0, villain: this.villain }, true);
  }

  private invested(who: 0 | 1) {
    let to = 0;
    this.line[this.line.length - 1].forEach((m, i) => {
      if (i % 2 === who) to = Math.max(to, m.to);
    });
    return to;
  }

  private view(end: Ending | null, all = false): Round {
    const { seat, stack: whole } = this.scenario;
    const log: Step[] = [];
    let { pot } = this.scenario;
    let left = whole;
    this.line.forEach((moves, s) => {
      const put: [number, number] = [0, 0];
      moves.forEach((move, i) => {
        const who = (i % 2) as 0 | 1;
        log.push({ street: 4 + s, mine: who === seat, move, pot: pot + put[0] + put[1], toCall: Math.max(0, put[1 - who] - put[who]) });
        put[who] = Math.max(put[who], move.kind === "call" ? put[1 - who] : move.to);
      });
      if (s < this.line.length - 1) {
        pot += put[0] + put[1];
        left -= put[0];
      } else {
        pot += put[0] + put[1];
        left -= put[seat];
      }
    });
    const last = this.line[this.line.length - 1];
    const toCall = end ? 0 : Math.max(0, this.invested((1 - seat) as 0 | 1) - (last.length ? this.invested(seat) : 0));
    return {
      hand: this.hand, scenario: this.scenario, hero: this.hero, board: all ? this.runout.slice() : this.board,
      pot, toCall, behind: left, log, options: end ? [] : this.options, end,
    };
  }
}
