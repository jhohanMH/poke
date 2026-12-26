import type { Card } from "@/shared/cards";
import type { Decision } from "@/solver/situation";
import type { Thinker } from "@/solver/thinker";
import { judge, TOLERANCE, type Doubt, type Estimate, type Judgement } from "@/solver/verdict";
import { COMBO_A, COMBO_B, comboIndex } from "@/worker/equity";
import { ASSUMPTIONS } from "./assumptions";
import type { MoveKind } from "./betting";
import { groupOf, readHand, type Group, type HandReading, type Made } from "./hand-reading";
import { handEquity, Runouts, toHands } from "./matchup";
import { logit } from "./policy";
import { mixOf, readLine, type ActionReading, type LineOptions, type Mix, type Reading, type StreetStats } from "./read-line";
import { CHIPS, prizeUtility, type SpotInput, type Utility } from "./spot";
import { beyond } from "./tendencies";
import { readTexture, type Texture } from "./texture";

export type Purpose = "value" | "semibluff" | "bluff" | "none";

/** Lo que hace el rival tras una jugada mía, según la solución y sin las manos que usan mis cartas. */
export interface Response {
  kind: MoveKind;
  to: number;
  probability: number;
  /** Mi equity contra las manos que responden así. */
  equity: number;
}

export interface Option extends Estimate {
  /** Vacío si con mi jugada termina la calle o si la solución no fija cómo contesta. */
  responses: Response[];
  /** Solo en apuestas y subidas. */
  purpose: Purpose | null;
  /** Parte de su rango que me gana y se retira, y parte que pierde contra mí y sigue. */
  betterFolds: number;
  worseContinues: number;
  /** Abandonos que necesita un farol puro de este tamaño para no perder. */
  breakEven: number | null;
  /** En pasar y pagar: parte de mi equity que acabo cobrando. */
  realization: number | null;
}

/** Punto en el que cambiaría de jugada, dicho en algo que se puede observar en la mesa. */
export interface Threshold {
  /** Cuánto se retira ante mi apuesta, o qué parte de las suyas gana mi mano. */
  key: "fold" | "bluff";
  now: number;
  at: number;
  /** La jugada que pasa a ser mejor. */
  to: number;
  /** Probabilidad de que este rival ya haya pasado de ahí; null si no se le ha visto nada parecido. */
  sure: number | null;
}

export interface Verdict {
  /**
   * `number`: hay cifra. `lean`: se sabe qué jugada prefiere la solución, pero la cifra no es fiable.
   * `none`: la línea casi no existe en el equilibrio y no se sugiere nada.
   */
  kind: "number" | "lean" | "none";
  pick: number | null;
  /** La que elige la solución, sin mirar nada más. */
  base: number;
  runnerUp: number;
  /** Fichas entre la elegida y la segunda, si las dos tienen cifra. */
  gap: number | null;
  /** Las dos tienen cifra y la diferencia no supera el margen de error medido. */
  even: boolean;
  /** Por qué no hay cifra. */
  why: Doubt | "line" | null;
  /** Lo visto del rival, o los premios, cambian la jugada de la solución. */
  switched: "read" | "prizes" | null;
}

export interface Blocked {
  made: Made;
  before: number;
  after: number;
}

export interface BlockerReport {
  /** Puntos que cambian sus abandonos ante la apuesta estudiada por las cartas que tengo. */
  fold: number;
  /** Jugada a la que se refiere, o null si no hay ninguna apuesta posible. */
  line: number | null;
  /** Manos suyas que mis cartas hacen menos probables, por orden de recorte. */
  removed: Blocked[];
}

export interface Analysis {
  street: number;
  seat: 0 | 1;
  hand: HandReading;
  group: Group;
  texture: Texture;
  /** Bote ahora, lo que me falta por pagar y lo que me queda detrás. */
  pot: number;
  toCall: number;
  behind: number;
  /** Mi equity contra su rango de ahora. */
  equity: number;
  /** La que haría falta para pagar sin apuestas posteriores; con premios incluye la presión del ICM. */
  needed: number | null;
  /** La misma cuenta solo en fichas. */
  neededChips: number | null;
  /** Equity de mi rango entero y parte de cada rango que gana casi siempre. */
  rangeEquity: number;
  nuts: { mine: number; his: number };
  readings: ActionReading[];
  mix: { mine: Mix; his: Mix };
  /** Combinaciones que le quedan, contando cada una por su peso. */
  combos: number;
  options: Option[];
  verdict: Verdict;
  /** Con qué frecuencia llega el equilibrio hasta aquí: lo más raro de la línea. */
  reached: number;
  blockers: BlockerReport;
  thresholds: Threshold[];
  stats: StreetStats[];
  /** Fichas que puede fallar cualquier cifra que se enseña. */
  margin: number;
  /** Peso final de cada combinación, para dibujar los rangos. */
  ranges: { mine: Float32Array; his: Float32Array };
}

/** Fichas que cuesta de media jugar `chosen` en vez de lo mejor; null si alguna de las dos va sin cifra. */
export function costOf({ verdict, options }: Analysis, chosen: number): number | null {
  const [best, mine] = [options[verdict.base]?.ev, options[chosen]?.ev];
  return verdict.kind !== "number" || best === null || best === undefined || mine === null || mine === undefined ? null : Math.max(0, best - mine);
}

const aggressive = (kind: MoveKind) => kind === "bet" || kind === "raise";
const has = (cards: readonly Card[], id: number) => cards.includes(COMBO_A[id]) || cards.includes(COMBO_B[id]);

export async function analyseSpot(input: SpotInput, thinker: Thinker, options: LineOptions = {}): Promise<{ analysis: Analysis; reading: Reading }> {
  const reading = await readLine(input, thinker, options);
  return { analysis: study(input, reading), reading };
}

/** Todo lo que se dice de una decisión, a partir de una solución ya calculada. */
export function study(input: SpotInput, reading: Reading): Analysis {
  const { hero, seat, beliefs } = input;
  const villain = (1 - seat) as 0 | 1;
  const { board, solution, node, weights } = reading;
  const decision = node === null ? undefined : solution.decisions.get(node);
  if (node === null || decision?.player !== seat) throw new RangeError("Al final de la línea no me toca decidir");
  const street = board.length;
  const id = comboIndex(hero[0], hero[1]);
  const judged = judge(solution, node, id);
  const { pot } = judged;
  const paid = decision.moves[0].to;
  const call = decision.moves.find((m) => m.kind === "call");
  const toCall = call ? call.to - paid : 0;

  // Su rango de ahora, sin las manos que usan mis cartas, y lo que gano contra cada una.
  const his = toHands(Float64Array.from(weights[villain], (w, i) => (has(hero, i) ? 0 : w)), board);
  const against = new Float64Array(1326);
  handEquity(board, hero, his).forEach((e, i) => (against[his.id[i]] = e));
  const combosNow = his.w.reduce((s, w) => s + w, 0);
  const equity = his.w.reduce((s, w, i) => s + w * against[his.id[i]], 0) / combosNow;

  const rareLine = reading.rarest < ASSUMPTIONS.rare;
  const all = judged.options.map((o, m): Option => {
    const estimate: Estimate = rareLine && o.ev !== null && o.move.kind !== "fold" ? { ...o, ev: null, doubt: "rare" } : o;
    // Donde la solución no fija cuánto vale una jugada tampoco fija cómo contesta él: no se cuenta ni lo uno ni lo otro.
    const firm = estimate.ev !== null || estimate.doubt === "huge";
    const reply = firm ? solution.decisions.get(decision.next[m]) : undefined;
    const answer = reply?.player === villain ? answers(reply, hero, against) : null;
    const risk = o.move.to - paid;
    const bets = aggressive(o.move.kind);
    const share = o.move.kind === "check" ? equity * pot : o.move.kind === "call" ? equity * (pot + toCall) : 0;
    const continues = answer ? answer.equityWhenContinues : 0;
    return {
      ...estimate,
      responses: answer?.responses ?? [],
      purpose: !bets || !answer ? null : continues >= 0.5 ? "value" : street < 5 && continues >= 0.2 && equity < 0.6 ? "semibluff" : answer.betterFolds >= 0.03 ? "bluff" : "none",
      betterFolds: answer?.betterFolds ?? 0, worseContinues: answer?.worseContinues ?? 0,
      breakEven: bets ? risk / (risk + pot) : null,
      realization: share > 0 && estimate.ev !== null ? (o.move.kind === "call" ? estimate.ev + toCall : estimate.ev) / share : null,
    };
  });

  const utility: Utility = input.tournament
    ? prizeUtility({ ...input.tournament, stacks: input.tournament.stacks.map((s, i) => (i < 2 ? s - reading.sunk : s)) }, reading.pot)
    : CHIPS;
  const price = (u: Utility) => (u(-paid) - u(-paid - toCall)) / (u(reading.pot + paid + toCall) - u(-paid - toCall));
  const needed = toCall > 0 ? price(utility) : null;

  const thresholds = limits(all, judged, { equity, needed, toCall, street, beliefs, reading, villain, hero, against });
  const verdict = decide(all, judged, { reading, thresholds, enough: beliefs.seen.length >= ASSUMPTIONS.minEvidence, prizes: !!input.tournament && needed !== null && street === 5 && equity < needed });

  const hands = [toHands(weights[0], board), toHands(weights[1], board)] as const;
  const runouts = new Runouts(board, hands, street === 3 ? 6 : 1);
  const both = [runouts.equity(0, hands[1].w), runouts.equity(1, hands[0].w)];
  const mass = (p: 0 | 1) => hands[p].w.reduce((s, w) => s + w, 0);
  const winners = (p: 0 | 1) => both[p].reduce((s, x, i) => s + (x >= 0.8 ? hands[p].w[i] : 0), 0) / mass(p);
  const hand = readHand(hero, board);
  return {
    street, seat, hand, group: groupOf(hand), texture: readTexture(board), pot, toCall, behind: reading.stack - paid,
    equity, needed, neededChips: toCall > 0 ? price(CHIPS) : null,
    rangeEquity: both[seat].reduce((s, x, i) => s + x * hands[seat].w[i], 0) / mass(seat),
    nuts: { mine: winners(seat), his: winners(villain) },
    readings: reading.readings, mix: { mine: mixOf(weights[seat], board), his: mixOf(weights[villain], board, hero) },
    combos: combosNow / his.w.reduce((m, w) => Math.max(m, w), 0),
    options: all, verdict, reached: Math.min(reading.rarest, judged.rival, judged.mine),
    blockers: blockers(all, verdict, decision, reading, hero, villain), thresholds, stats: reading.stats, margin: TOLERANCE * pot,
    ranges: { mine: Float32Array.from(weights[seat]), his: Float32Array.from(weights[villain], (w, i) => (has(hero, i) ? 0 : w)) },
  };
}

/** Cómo responde el rival en una decisión suya, contando solo las manos compatibles con las mías. */
function answers(d: Decision, hero: readonly Card[], against: ArrayLike<number>) {
  const sums = d.moves.map(() => ({ all: 0, won: 0 }));
  let [total, betterFolds, worseContinues] = [0, 0, 0];
  const fold = d.moves.findIndex((m) => m.kind === "fold");
  d.id.forEach((c, i) => {
    if (has(hero, c)) return;
    const w = d.reach[i];
    total += w;
    d.moves.forEach((_, k) => {
      const x = w * d.play[k][i];
      sums[k].all += x;
      sums[k].won += x * against[c];
      if (k === fold && against[c] < 0.5) betterFolds += x;
      if (k !== fold && against[c] > 0.5) worseContinues += x;
    });
  });
  const on = sums.filter((_, k) => k !== fold);
  const stay = on.reduce((s, x) => s + x.all, 0);
  return {
    responses: total > 0 ? d.moves.map((m, k): Response => ({ kind: m.kind, to: m.to, probability: sums[k].all / total, equity: sums[k].all > 0 ? sums[k].won / sums[k].all : 0 })) : [],
    equityWhenContinues: stay > 0 ? on.reduce((s, x) => s + x.won, 0) / stay : 0,
    betterFolds: total > 0 ? betterFolds / total : 0, worseContinues: total > 0 ? worseContinues / total : 0,
  };
}

const foldsTo = (o: Option) => o.responses.reduce((s, r) => s + (r.kind === "fold" ? r.probability : 0), 0);

interface Context {
  equity: number;
  needed: number | null;
  toCall: number;
  street: number;
  beliefs: SpotInput["beliefs"];
  reading: Reading;
  villain: 0 | 1;
  hero: readonly Card[];
  against: ArrayLike<number>;
}

/**
 * Hasta dónde aguanta la jugada. Si se retira más o menos de lo que dice la solución, el EV de apostar
 * cambia en línea recta: se cobra el bote más veces, o menos. De ahí sale la frecuencia exacta en la que
 * otra jugada pasa a ser mejor. Solo entre jugadas con cifra, y sin dar ningún EV para ese caso.
 */
function limits(options: readonly Option[], { pick, pot }: Judgement, c: Context): Threshold[] {
  const out: Threshold[] = [];
  const best = options[pick];
  /** Abandonos con los que apostar `o` vale lo mismo que `value`. */
  const crossing = (o: Option, value: number) => {
    const f = foldsTo(o);
    const rest = (o.raw - f * pot) / Math.max(1e-6, 1 - f);
    return { f, at: rest >= value ? -1 : (value - rest) / (pot - rest) };
  };
  const usable = (o: Option) => aggressive(o.move.kind) && o.ev !== null && o.responses.some((r) => r.kind === "fold");
  const add = (now: number, at: number, to: number) => {
    if (!(at > 0.01 && at < 0.99) || Math.abs(at - now) < 0.02) return;
    out.push({ key: "fold", now, at, to, sure: beyond(c.beliefs, "fold", logit(at) - logit(clamp(now)), at > now) });
  };
  if (aggressive(best.move.kind)) {
    if (usable(best)) {
      const calm = options.map((o, i) => i).filter((i) => !aggressive(options[i].move.kind) && options[i].ev !== null).sort((a, b) => options[b].raw - options[a].raw)[0];
      const { f, at } = crossing(best, options[calm]?.raw ?? Infinity);
      if (calm !== undefined && at < f) add(f, at, calm);
    }
  } else if (best.ev !== null) {
    const near = options.map((o, i) => ({ i, o })).filter(({ o }) => usable(o)).map(({ i, o }) => ({ i, ...crossing(o, best.raw) }))
      .filter((x) => x.at > x.f).sort((a, b) => a.at - a.f - (b.at - b.f))[0];
    if (near) add(near.f, near.at, near.i);
  }
  // En el river, pagar o no depende solo de qué parte de lo que apuesta pierde contra mí.
  const calls = options.findIndex((o) => o.move.kind === "call");
  const fold = options.findIndex((o) => o.move.kind === "fold");
  if (c.street === 5 && c.needed !== null && calls >= 0 && (pick === calls || pick === fold) && Math.abs(c.equity - c.needed) >= 0.02) {
    const more = c.needed > c.equity;
    out.push({ key: "bluff", now: c.equity, at: c.needed, to: more ? calls : fold, sure: bluffsBeyond(c, more) });
  }
  return out;
}

const clamp = (p: number) => Math.max(0.005, Math.min(0.995, p));

/** Probabilidad de que farolee tanto (o tan poco) como para que cambie mi decisión de pagar. */
function bluffsBeyond({ reading, villain, against, hero, equity, needed, beliefs }: Context, more: boolean): number | null {
  const last = reading.seen.filter((s) => s.player === villain).at(-1);
  if (!last || last.decision.moves[last.move].kind !== "bet") return null;
  // Con qué frecuencia apuesta las manos que pierden contra mí, y a cuánto tendría que subir.
  let [all, bet] = [0, 0];
  last.decision.id.forEach((id, i) => {
    if (has(hero, id) || against[id] <= 0.5) return;
    all += last.decision.reach[i];
    bet += last.decision.reach[i] * last.decision.play[last.move][i];
  });
  if (!(all > 0) || !(equity > 0) || equity >= 1) return null;
  const times = (needed! * (1 - equity)) / ((1 - needed!) * equity);
  const now = clamp(bet / all);
  return beyond(beliefs, "bluff", logit(clamp(now * times)) - logit(now), more);
}

function decide(options: readonly Option[], judged: Judgement, c: { reading: Reading; thresholds: readonly Threshold[]; enough: boolean; prizes: boolean }): Verdict {
  const { pick: base, runnerUp, rival, mine, pot } = judged;
  const gap = options[base].ev !== null && options[runnerUp].ev !== null ? options[base].ev! - options[runnerUp].ev! : null;
  const common = { base, runnerUp, gap, even: base !== runnerUp && gap !== null && gap < TOLERANCE * pot };
  if (Math.min(c.reading.rarest, rival, mine) < ASSUMPTIONS.unknown) return { ...common, kind: "none", pick: null, why: "line", switched: null };
  const fold = options.findIndex((o) => o.move.kind === "fold");
  if (c.prizes && options[base].move.kind === "call" && fold >= 0) return { ...common, kind: "lean", pick: fold, why: null, switched: "prizes" };
  // Me aparto de la solución solo si lo visto ya pasa del umbral con la confianza pedida.
  const read = c.enough ? c.thresholds.find((t) => t.sure !== null && t.sure >= ASSUMPTIONS.switchAt) : undefined;
  if (read) return { ...common, kind: "lean", pick: read.to, why: null, switched: "read" };
  const { ev, doubt } = options[judged.basis];
  return { ...common, kind: ev === null ? "lean" : "number", pick: base, why: doubt, switched: null };
}

/** Compara el rango visto desde mis cartas con el que tendría si no las tuviera yo. */
function blockers(options: readonly Option[], { pick }: Verdict, decision: Decision, { weights, board, solution }: Reading, hero: readonly [Card, Card], villain: 0 | 1): BlockerReport {
  const his = weights[villain];
  const heaviest = his.reduce((m, x) => Math.max(m, x), 0);
  const count = new Map<Made, { before: number; after: number }>();
  for (let i = 0; i < 1326; i++) {
    if (!(his[i] > 0)) continue;
    const { made } = readHand([COMBO_A[i], COMBO_B[i]], board);
    const c = count.get(made) ?? { before: 0, after: 0 };
    c.before += his[i] / heaviest;
    if (!has(hero, i)) c.after += his[i] / heaviest;
    count.set(made, c);
  }
  const removed = [...count].map(([made, c]) => ({ made, ...c })).filter((c) => c.before - c.after > 0.25)
    .sort((x, y) => (y.before - y.after) / y.before - (x.before - x.after) / x.before);
  const bets = options.map((_, i) => i).filter((i) => aggressive(options[i].move.kind) && options[i].responses.length).sort((a, b) => options[b].raw - options[a].raw);
  const line = pick !== null && bets.includes(pick) ? pick : (bets[0] ?? null);
  let fold = 0;
  if (line !== null) {
    const reply = solution.decisions.get(decision.next[line])!;
    const at = reply.moves.findIndex((m) => m.kind === "fold");
    const rate = (dead: readonly Card[]) => {
      let [all, out] = [0, 0];
      reply.id.forEach((id, i) => {
        if (has(dead, id)) return;
        all += reply.reach[i];
        out += reply.reach[i] * reply.play[at][i];
      });
      return all > 0 ? out / all : 0;
    };
    if (at >= 0) fold = rate(hero) - rate([]);
  }
  return { fold, line, removed };
}
