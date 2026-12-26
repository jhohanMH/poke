import type { Card } from "@/shared/cards";
import { ASSUMPTIONS } from "./assumptions";
import type { Move, MoveKind } from "./betting";
import { groupOf, readHand, type Group, type HandReading, type Made } from "./hand-reading";
import { handEquity, Runouts, type Hands } from "./matchup";
import { CHIPS, Evaluator, mass, type PlayNode, type Utility } from "./play-tree";
import { act, logistic, logit, NEUTRAL, type NodePolicy, type Tilt } from "./policy";
import { EFFORT, groupsFor, mixOf, rangeUnder, readLine, type ActionReading, type Effort, type Mix, type Progress, type Reading, type SolverStats } from "./read-line";
import { prizeUtility, type SpotInput } from "./spot";
import { meanTilt, versions, withoutEvidence, type TrendKey } from "./tendencies";
import { readTexture, type Texture } from "./texture";

export type Purpose = "value" | "semibluff" | "bluff" | "none";

export interface Response {
  kind: MoveKind;
  to: number;
  probability: number;
  /** Lo que gano de media cuando responde así, con retirarme ahora como cero. */
  ev: number;
  /** Mi equity contra las manos que responden así. */
  equity: number;
}

export interface LineReport {
  move: Move;
  /** Fichas (o premio) que gano de media respecto a retirarme ahora. */
  ev: number;
  /** Intervalo del 80 % según cómo pueda ser el rival. */
  low: number;
  high: number;
  /** Lo que gano si juega exactamente como la referencia. */
  reference: number;
  /** Cuántas veces elige esto mi mano en el equilibrio calculado. */
  frequency: number;
  /** Lo que hace el rival justo después; vacío si con mi jugada termina la calle. */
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
  /** Fichas que valen mis bloqueadores en la jugada elegida. Solo en el river. */
  worth: number | null;
}

export interface Plan {
  /** Posición en `lines` de lo que haría. */
  pick: number;
  /** Lo que haría sin saber nada del rival: de lo que usa el equilibrio, lo que más gana. */
  base: number;
  /** Lo que más gana de media con lo que se sabe. */
  best: number;
  /** Probabilidad de que `best` supere a `base` con lo visto, y la que tendría sin conocerlo. */
  confidence: number;
  prior: number;
  switched: boolean;
  /** Su última acción es tan rara en la referencia que mi lectura de su rango vale poco. */
  rare: boolean;
  /** Segunda opción y lo que se pierde al elegirla. */
  runnerUp: number;
  gap: number;
  /** Error de cálculo de esa diferencia. */
  gapError: number;
  /** Lo que tendría que ver, y cuántas veces, para pasar de `pick` a `best`. */
  needs: { key: TrendKey; more: boolean; times: number } | null;
}

/** Punto en el que cambiaría de opinión al mover una sola tendencia. */
export interface Flip {
  key: TrendKey;
  /** Frecuencia de esa conducta aquí, y a partir de cuál cambia la jugada. */
  now: number;
  at: number;
  to: number;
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
  /** Lo que haría falta para pagar sin apuestas posteriores; con premios incluye la presión del ICM. */
  needed: number | null;
  /** La misma cuenta solo en fichas. */
  neededChips: number | null;
  /** Equity de mi rango entero y parte de cada rango que gana casi siempre. */
  rangeEquity: number;
  nuts: { mine: number; his: number };
  readings: ActionReading[];
  mix: { mine: Mix; his: Mix };
  /** Parte de su apuesta que va de farol, si me ha apostado. */
  bluffs: number | null;
  /** Combinaciones que le quedan, contando cada una por su peso. */
  combos: number;
  lines: LineReport[];
  plan: Plan;
  blockers: BlockerReport;
  flips: Flip[];
  stats: SolverStats[];
  /** Error de cálculo: distancia al equilibrio y, en el flop, lo que cambia con otra muestra de cartas. */
  error: number;
  unit: "chips" | "prize";
  /** Peso final de cada combinación, para dibujar los rangos. */
  ranges: { mine: Float32Array; his: Float32Array };
}

const isAggressive = (m: Move) => m.kind === "bet" || m.kind === "raise";
const reply = (n: PlayNode) => (n.type === "his" ? n : null);

export function analyseSpot(input: SpotInput, effort: Effort = EFFORT, progress?: Progress): { analysis: Analysis; reading: Reading } {
  const { hero, seat, beliefs } = input;
  const villain = (1 - seat) as 0 | 1;
  const mean = meanTilt(beliefs);
  const reading = readLine(input, effort, mean, progress);
  const { stages } = reading;
  const [stage] = stages;
  const { board, node, hands } = stage;
  const his = hands[villain];
  const { moves } = node;
  const street = board.length;
  const invested = node.invested[seat];
  const toCall = Math.max(0, node.invested[villain] - invested);
  const pot = stage.pot + node.invested[0] + node.invested[1];

  const utility: Utility = input.tournament
    ? prizeUtility({ ...input.tournament, stacks: input.tournament.stacks.map((s, i) => (i < 2 ? s - stage.sunk : s)) }, stage.pot)
    : CHIPS;
  const zero = utility(-invested);
  const equity = handEquity(board, hero, his);
  const eva = new Evaluator(his, stage.pot, NEUTRAL, utility);
  const probs = Array.from({ length: 8 }, () => new Float64Array(his.n));
  const part = new Float64Array(his.n);
  progress?.({ label: "comparar", street, done: 0 });
  const trees = stages.map((s) => (s.model.tree(s.node, board, seat, hero, s.reach) as Extract<PlayNode, { type: "mine" }>).next);

  /** Rama a rama, lo que pasa tras mi jugada `m` contra una versión del rival con el rango `from`. */
  const branches = (v: number, m: number, tilt: Tilt, from: Float64Array): Response[] => {
    eva.tilt = tilt;
    const next = trees[v][m];
    const r = reply(next);
    if (!r) return [{ kind: moves[m].kind, to: moves[m].to, probability: 1, ev: eva.mean(next, from) - zero, equity: 0 }];
    act(r.policy, tilt, probs);
    const total = mass(from);
    return r.next.map((n, k) => {
      let got = 0;
      let eq = 0;
      for (let i = 0; i < his.n; i++) {
        const x = (part[i] = from[i] * probs[k][i]);
        got += x;
        eq += x * equity[i];
      }
      const { kind, to } = r.policy.moves[k];
      return { kind, to, probability: got / total, ev: got > 0 ? eva.value(n, part) / got - zero : 0, equity: got > 0 ? eq / got : 0 };
    });
  };
  const total = (list: readonly Response[]) => list.reduce((s, b) => s + b.probability * b.ev, 0);
  const under = (tilt: Tilt) => stages.map((s) => rangeUnder(tilt, s, reading, villain, hero));
  /** EV de cada jugada contra una versión del rival, promediando las muestras de cartas. */
  const evaluate = (tilt: Tilt) => {
    const ranges = under(tilt);
    return moves.map((_, m) => stages.reduce((s, _x, v) => s + total(branches(v, m, tilt, ranges[v].reach)), 0) / stages.length);
  };

  // Cada versión compatible con el historial pesa según lo bien que explica también esta mano.
  const tilts = versions(beliefs, effort.versions);
  const table = moves.map(() => new Float64Array(tilts.length));
  const weights = new Float64Array(tilts.length);
  const detail = moves.map((): Response[] => []);
  const samples = moves.map(() => new Float64Array(stages.length));
  tilts.forEach((tilt, t) => {
    const ranges = under(tilt);
    weights[t] = ranges.reduce((s, r) => s + r.likelihood, 0) / stages.length;
    for (let v = 0; v < stages.length; v++)
      moves.forEach((_, m) => {
        const list = branches(v, m, tilt, ranges[v].reach);
        const ev = total(list);
        table[m][t] += ev / stages.length;
        samples[m][v] += ev * weights[t];
        list.forEach((b, k) => {
          const d = (detail[m][k] ??= { ...b, probability: 0, ev: 0, equity: 0 });
          const w = (b.probability * weights[t]) / stages.length;
          d.probability += w;
          d.ev += w * b.ev;
          d.equity += w * b.equity;
        });
      });
    progress?.({ label: "comparar", street, done: (t + 1) / tilts.length });
  });
  const evidence = weights.reduce((s, w) => s + w, 0);
  const reference = evaluate(NEUTRAL);

  const from = under(mean)[0].reach;
  const weight = mass(from);
  const raw = from.reduce((s, x, i) => s + x * equity[i], 0) / weight;

  const at = Array.from({ length: hands[seat].n }, (_, i) => i).find((i) => hero.includes(hands[seat].a[i]) && hero.includes(hands[seat].b[i]))!;
  const frequency = moves.map(() => 0);
  for (const s of stages) {
    const out = moves.map(() => new Float64Array(hands[seat].n));
    s.solver.average(s.node, s.reach[seat], out);
    out.forEach((p, m) => (frequency[m] += p[at] / stages.length));
  }

  /** Quién se retira y quién sigue ante mi jugada. */
  const split = (m: number, tilt: Tilt, w: Float64Array) => {
    const out = { fold: 0, betterFolds: 0, worseContinues: 0, continues: 0, equity: 0 };
    const r = reply(trees[0][m]);
    if (!r) return out;
    act(r.policy, tilt, probs);
    const k = r.policy.moves.findIndex((x) => x.kind === "fold");
    const all = mass(w);
    for (let i = 0; i < his.n; i++) {
      const x = w[i] / all;
      const f = k < 0 ? 0 : x * probs[k][i];
      out.fold += f;
      out.continues += x - f;
      out.equity += (x - f) * equity[i];
      if (equity[i] < 0.5) out.betterFolds += f;
      if (equity[i] > 0.5) out.worseContinues += x - f;
    }
    if (out.continues > 0) out.equity /= out.continues;
    return out;
  };

  const lines = moves.map((move, m): LineReport => {
    const order = Array.from(tilts, (_, t) => t).sort((x, y) => table[m][x] - table[m][y]);
    const quantile = (q: number) => {
      let sum = 0;
      for (const t of order) if ((sum += weights[t]) >= q * evidence) return table[m][t];
      return table[m][order[order.length - 1]];
    };
    const ev = table[m].reduce((s, x, t) => s + x * weights[t], 0) / evidence;
    const s = split(m, mean, from);
    const risk = move.to - invested;
    const purpose: Purpose | null = !isAggressive(move) ? null
      : s.equity >= 0.5 ? "value"
      : street < 5 && s.equity >= 0.2 && raw < 0.6 ? "semibluff"
      : s.betterFolds >= 0.03 ? "bluff" : "none";
    const share = move.kind === "check" ? raw * pot : move.kind === "call" ? raw * (pot + toCall) : 0;
    return {
      move, ev, low: quantile(0.1), high: quantile(0.9), reference: reference[m], frequency: frequency[m],
      responses: reply(trees[0][m])
        ? detail[m].map((b) => ({ kind: b.kind, to: b.to, probability: b.probability / evidence, ev: b.probability > 0 ? b.ev / b.probability : 0, equity: b.probability > 0 ? b.equity / b.probability : 0 }))
        : [],
      purpose, betterFolds: s.betterFolds, worseContinues: s.worseContinues,
      breakEven: isAggressive(move) ? risk / (risk + pot) : null,
      realization: share > 0 && !input.tournament ? (move.kind === "call" ? ev + toCall : ev) / share : null,
    };
  });

  const lastBet = [...reading.past, ...stage.decisions].at(-1);
  const facing = toCall > 0 && lastBet ? lastBet : null;
  const conduct = (key: TrendKey, tilt: Tilt, pick: number) => frequencyOf(key, tilt, { facing, trees: trees[0], pick, from, his, start: () => under(tilt)[0].reach });

  const plan = decide(lines, table, weights, tilts, (key) => conduct(key, NEUTRAL, 0), {
    // Tras una acción que casi nadie haría no se construyen planes finos.
    rare: reading.readings.some((r) => !r.mine && r.share < ASSUMPTIONS.rare),
    enough: beliefs.seen.length >= ASSUMPTIONS.minEvidence,
    blind: withoutEvidence(beliefs, tilts),
  });
  const runouts = new Runouts(board, hands, street === 3 ? 6 : 1);
  const both = [runouts.equity(0, stage.reach[1]), runouts.equity(1, stage.reach[0])];
  const winners = (who: 0 | 1) => both[who].reduce((s, x, i) => s + (x >= 0.8 ? stage.reach[who][i] : 0), 0) / mass(stage.reach[who]);
  const own = stage.reach[seat];
  /** Error típico de una media sobre pocas muestras de cartas. */
  const standardError = (s: Float64Array) => {
    if (s.length < 2) return 0;
    const avg = s.reduce((a, x) => a + x, 0) / s.length;
    return Math.sqrt(s.reduce((a, x) => a + (x - avg) ** 2, 0) / (s.length - 1) / s.length) / evidence;
  };
  const slack = (reading.stats[reading.stats.length - 1].exploitability ?? 0) * stage.pot;
  plan.gapError = standardError(samples[plan.pick].map((x, v) => x - samples[plan.runnerUp][v])) + slack;
  const hand = readHand(hero, board);
  const top = Math.max(...from);
  const spread = (w: ArrayLike<number>, h: Hands) => {
    const out = new Float32Array(1326);
    h.id.forEach((c, i) => (out[c] = w[i]));
    return out;
  };
  const price = (u: Utility) => (u(-invested) - u(-invested - toCall)) / (u(stage.pot + invested + toCall) - u(-invested - toCall));

  const analysis: Analysis = {
    street, seat, hand, group: groupOf(hand), texture: readTexture(board), pot, toCall, behind: stage.stack - invested,
    equity: raw, needed: toCall > 0 ? price(utility) : null, neededChips: toCall > 0 ? price(CHIPS) : null,
    rangeEquity: own.reduce((s, x, i) => s + x * both[seat][i], 0) / mass(own),
    nuts: { mine: winners(seat), his: winners(villain) },
    readings: reading.readings,
    mix: { mine: mixOf(groupsFor(hands[seat], board), own), his: mixOf(groupsFor(his, board), from) },
    bluffs: facing && facing.policy.moves[facing.move].kind === "bet" ? conduct("bluff", mean, 0) : null,
    combos: weight / top, lines, plan,
    blockers: blockers(),
    flips: flips(),
    stats: reading.stats,
    error: Math.max(...samples.map(standardError)) + slack,
    unit: input.tournament ? "prize" : "chips",
    ranges: { mine: spread(own, hands[seat]), his: spread(from, his) },
  };
  return { analysis, reading };

  /** Compara el rango visto desde mis cartas con el que tendría si no las tuviera yo. */
  function blockers(): BlockerReport {
    const free = rangeUnder(mean, stage, reading, villain, []).reach;
    const bets = lines.map((_, i) => i).filter((i) => isAggressive(lines[i].move)).sort((a, b) => lines[b].ev - lines[a].ev);
    const line = isAggressive(lines[plan.pick].move) ? plan.pick : (bets[0] ?? null);
    const count = new Map<Made, { before: number; after: number }>();
    for (let i = 0; i < his.n; i++) {
      const { made } = readHand([his.a[i], his.b[i]], board);
      const c = count.get(made) ?? { before: 0, after: 0 };
      c.before += free[i] / top;
      c.after += from[i] / top;
      count.set(made, c);
    }
    const removed = [...count].map(([made, c]) => ({ made, ...c }))
      .filter((c) => c.before - c.after > 0.25)
      .sort((x, y) => (y.before - y.after) / y.before - (x.before - x.after) / x.before);
    let worth: number | null = null;
    if (street === 5) {
      eva.tilt = mean;
      worth = eva.mean(trees[0][plan.pick], from) - eva.mean(trees[0][plan.pick], free);
    }
    return { fold: line === null ? 0 : split(line, mean, from).fold - split(line, mean, free).fold, line, removed, worth };
  }

  /** Para cada tendencia, hasta dónde tendría que moverse para que otra jugada fuese mejor. */
  function flips(): Flip[] {
    const out: Flip[] = [];
    // Solo interesan los cambios: lo que ya valía más con la lectura actual no cuenta como giro.
    const today = evaluate(mean);
    const settled = today.map((x, m) => m !== plan.pick && x > today[plan.pick]);
    const strongest = (evs: readonly number[]) => evs.reduce((b, x, m) => (settled[m] || x <= evs[b] ? b : m), plan.pick);
    const margin = 0.005 * pot * (input.tournament ? Math.abs(utility(pot / 2) - utility(-pot / 2)) / pot : 1);
    for (const key of ["fold", "raise", "bluff", "value"] as const) {
      let found: Flip | null = null;
      // Primero hacia el lado más cercano: se prueban pasos iguales en ambos sentidos.
      const previous = { 1: mean[key], [-1]: mean[key] } as Record<1 | -1, number>;
      for (let step = 1; step <= 4 && !found; step++)
        for (const dir of [1, -1] as const) {
          const x = mean[key] + dir * step * 0.6;
          const evs = evaluate({ ...mean, [key]: x });
          const better = strongest(evs);
          if (better !== plan.pick && evs[better] - evs[plan.pick] > margin) {
            let [a, b] = [previous[dir], x];
            for (let i = 0; i < 4; i++) {
              const c = (a + b) / 2;
              const mid = evaluate({ ...mean, [key]: c });
              if (mid[better] > mid[plan.pick]) b = c;
              else a = c;
            }
            const [now, at] = [conduct(key, mean, plan.pick), conduct(key, { ...mean, [key]: b }, plan.pick)];
            if (now !== null && at !== null) found = { key, now, at, to: better };
            break;
          }
          previous[dir] = x;
        }
      if (found) out.push(found);
    }
    return out;
  }
}

/** Lo elegido, lo que elegiría sin información y qué haría falta para cambiar. */
function decide(
  lines: readonly LineReport[], table: readonly Float64Array[], weights: Float64Array, tilts: readonly Tilt[],
  typical: (key: TrendKey) => number | null, seen: { rare: boolean; enough: boolean; blind: readonly number[] },
): Plan {
  const order = lines.map((_, i) => i).sort((a, b) => lines[b].ev - lines[a].ev);
  const best = order[0];
  // El equilibrio puede mezclar varias jugadas que valen lo mismo: entre ellas, la que más gana
  // contra un rival de referencia.
  const top = Math.max(...lines.map((l) => l.frequency));
  const base = order.filter((i) => lines[i].frequency >= Math.min(ASSUMPTIONS.rare, top)).reduce((a, b) => (lines[b].reference > lines[a].reference ? b : a));
  const wins = (extra?: ArrayLike<number>) => {
    let sum = 0;
    let all = 0;
    for (let t = 0; t < tilts.length; t++) {
      const w = weights[t] * (extra ? extra[t] : 1);
      all += w;
      if (table[best][t] > table[base][t]) sum += w;
    }
    return all > 0 ? sum / all : 0;
  };
  const confidence = best === base ? 1 : wins();
  // Lo observado tiene que ser lo que inclina la balanza: si daría igual sin haberlo visto, la
  // diferencia es del modelo y no de este rival.
  const prior = best === base ? 1 : wins(seen.blind);
  const switched = best !== base && !seen.rare && seen.enough && confidence >= ASSUMPTIONS.switchAt && confidence > prior + 0.02;
  const pick = switched ? best : base;
  const runnerUp = order.find((i) => i !== pick) ?? pick;

  let needs: Plan["needs"] = null;
  if (best !== pick && confidence < ASSUMPTIONS.switchAt) {
    // La tendencia que más mueve la diferencia entre los dos planes.
    const diff = Float64Array.from(tilts, (_, t) => table[best][t] - table[base][t]);
    let strongest = 0;
    for (const key of ["fold", "raise", "bluff", "value"] as const) {
      const c = correlation(tilts.map((x) => x[key]), diff, weights);
      const reference = typical(key);
      if (Math.abs(c) <= Math.max(strongest, 0.15) || reference === null) continue;
      strongest = Math.abs(c);
      needs = null;
      for (let times = 1; times <= 25 && !needs; times++) {
        const w = tilts.map((x) => {
          const p = logistic(logit(Math.min(0.95, Math.max(0.05, reference))) + x[key]);
          return (c > 0 ? p : 1 - p) ** times;
        });
        if (wins(w) >= ASSUMPTIONS.switchAt) needs = { key, more: c > 0, times };
      }
    }
  }
  return { pick, base, best, confidence, prior, switched, rare: seen.rare, runnerUp, gap: lines[pick].ev - lines[runnerUp].ev, gapError: 0, needs };
}

function correlation(x: ArrayLike<number>, y: ArrayLike<number>, w: ArrayLike<number>): number {
  let [sw, sx, sy] = [0, 0, 0];
  for (let i = 0; i < w.length; i++) {
    sw += w[i];
    sx += w[i] * x[i];
    sy += w[i] * y[i];
  }
  let [cov, vx, vy] = [0, 0, 0];
  for (let i = 0; i < w.length; i++) {
    const [dx, dy] = [x[i] - sx / sw, y[i] - sy / sw];
    cov += w[i] * dx * dy;
    vx += w[i] * dx * dx;
    vy += w[i] * dy * dy;
  }
  return vx > 0 && vy > 0 ? cov / Math.sqrt(vx * vy) : 0;
}

interface Conduct {
  /** Última acción del rival, si me ha apostado. */
  facing: { policy: NodePolicy; reach: Float64Array; move: number } | null;
  trees: readonly PlayNode[];
  pick: number;
  from: Float64Array;
  his: Hands;
  start: () => Float64Array;
}

/**
 * Una tendencia traducida a algo que se puede observar en esta mano: cuánto se retira ante mi
 * apuesta, qué parte de las suyas va de farol, cuánto sube. null si aquí no interviene.
 */
function frequencyOf(key: TrendKey, tilt: Tilt, { facing, trees, pick, from }: Conduct): number | null {
  const rate = (policy: NodePolicy, reach: Float64Array, kind: MoveKind, only: 0 | 1 | null) => {
    const probs = policy.moves.map(() => new Float64Array(policy.n));
    act(policy, tilt, probs);
    let all = 0;
    let did = 0;
    for (let i = 0; i < policy.n; i++) {
      if (only !== null && policy.strong[i] !== only) continue;
      all += reach[i];
      policy.moves.forEach((m, k) => {
        if (m.kind === kind) did += reach[i] * probs[k][i];
      });
    }
    return all > 0 ? did / all : null;
  };
  if (facing && (key === "bluff" || key === "value")) {
    const { policy, reach, move } = facing;
    if (policy.moves[move].kind !== "bet") return null;
    if (key === "value") return rate(policy, reach, "bet", 1);
    const probs = policy.moves.map(() => new Float64Array(policy.n));
    act(policy, tilt, probs);
    let all = 0;
    let bluff = 0;
    for (let i = 0; i < policy.n; i++) {
      const x = reach[i] * probs[move][i];
      all += x;
      if (!policy.strong[i]) bluff += x;
    }
    return all > 0 ? bluff / all : null;
  }
  if (facing && key === "raise" && facing.policy.moves[facing.move].kind === "raise") return rate(facing.policy, facing.reach, "raise", null);
  const kind: MoveKind = key === "fold" ? "fold" : key === "raise" ? "raise" : "bet";
  for (const n of [trees[pick], ...trees]) {
    const r = reply(n);
    if (r && r.policy.moves.some((m) => m.kind === kind)) return rate(r.policy, from, kind, key === "bluff" ? 0 : key === "value" ? 1 : null);
  }
  return null;
}

export type { Card };
