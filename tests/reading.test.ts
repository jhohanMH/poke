import { describe, expect, it } from "vitest";
import { expandClasses } from "@/gto/hand-index";
import { topRange } from "@/gto/preflop-ranges";
import { parseCombos } from "@/gto/range-parser";
import { parseCards, type Card } from "@/shared/cards";
import { analyseSpot } from "@/strategy/analyse-spot";
import { ASSUMPTIONS } from "@/strategy/assumptions";
import type { Move } from "@/strategy/betting";
import { readHand } from "@/strategy/hand-reading";
import { icm } from "@/strategy/icm";
import { compatible, toHands } from "@/strategy/matchup";
import { drop, effectOf, Evaluator, EXACT, groupCards, HumanModel, READING } from "@/strategy/play-tree";
import { act, NEUTRAL, type NodePolicy } from "@/strategy/policy";
import { EFFORT } from "@/strategy/read-line";
import { Solver, type DecisionNode } from "@/strategy/solver";
import { prizeUtility, type SpotInput } from "@/strategy/spot";
import { nextHand, observe, observeCount, observeEntry, shownBets, stranger, tally, trend, versions, widthFrom, type Beliefs } from "@/strategy/tendencies";
import { readTexture } from "@/strategy/texture";

const two = (t: string) => parseCards(t) as [Card, Card];
const move = (kind: Move["kind"], to = 0): Move => ({ kind, to, allIn: false });
const band = (from: number, to: number) => {
  const low = topRange(from);
  return expandClasses(topRange(to).map((x, i) => x - low[i]));
};
const LIGHT = { ...EFFORT, sample: [3, 2] as const, variants: 1, iterations: { 3: 12, 4: 25, 5: 120 }, past: { 3: 10, 4: 15, 5: 60 }, versions: { 3: 16, 4: 16, 5: 16 } };

describe("lectura de una mano en la mesa", () => {
  it.each([
    ["Kd Js", "Kh 9d 4s", "topPair", null, 0],
    ["Ah 5h", "Kh 9h 4s", "aceHigh", "nut", 0],
    ["Qh 5h", "Kh 9h 4s", "highCard", "draw", 0],
    ["Jh Th", "Kh 9h 4s", "highCard", "draw", 1],
    ["9c 8c", "Jh Th 4s", "highCard", null, 2],
    ["Ts 9s", "Tc 9d 4h", "twoPair", null, 0],
    ["4c 4d", "Kh 9h 4s", "set", null, 0],
    ["Kc 4d", "Kh Ks 9s", "trips", null, 0],
    ["Ac Ad", "Kh Ks 9s", "overpair", null, 0],
    ["8c 8d", "Kh Ks 9s", "underpair", null, 0],
    ["9c 2d", "Kh 9s 4s", "midPair", null, 0],
    ["4c 2d", "Kh 9s 4s", "lowPair", null, 0],
    ["Qc 2d", "Kh Ks 9s 9d", "highCard", null, 0],
  ] as const)("%s en %s es %s", (hole, board, made, flushDraw, straightOuts) => {
    expect(readHand(two(hole), parseCards(board))).toMatchObject({ made, flushDraw, straightOuts });
  });
  it.each([
    ["Ac 3s", "5c 6h 7d 8s 9c", "board"],
    ["Tc 3s", "5c 6h 7d 8s 9c", "straight"],
    ["2h 3h", "Ah Kh Qh Jh 9h", "board"],
    ["Th 3c", "Ah Kh Qh Jh 9h", "straightFlush"],
    ["As 2c", "Kh Ks Kd 9s 9d", "board"],
    ["Ts Tc", "Kh Ks Kd 9s 9d", "fullHouse"],
    ["As 2c", "Kh Ks Kd Kc 9d", "quads"],
    ["8s 2c", "Kh Ks Kd Kc 9d", "board"],
  ])("en el river %s con %s es %s", (hole, board, made) => expect(readHand(two(hole), parseCards(board)).made).toBe(made));
  it("cuenta lo que puede cambiar la mesa", () => {
    expect(readTexture(parseCards("Kh Ks 9d"))).toMatchObject({ suited: 1, paired: true, straights: 0 });
    expect(readTexture(parseCards("Jh Th 9h"))).toMatchObject({ suited: 3, suit: 2, paired: false });
    const dry = readTexture(parseCards("Kh 7d 2c"));
    const wet = readTexture(parseCards("Jh Th 8c"));
    expect(wet.nutChanges).toBeGreaterThan(dry.nutChanges);
    expect(readTexture(parseCards("Kh 7d 2c 3s 9h"))).toMatchObject({ nextCards: 0, nutChanges: 0 });
  });
  it("agrupa todas las cartas por venir sin perder ni repetir ninguna", () => {
    const [hero, board] = [two("Ah 5h"), parseCards("Kh 9h 4s")];
    expect(effectOf(board, hero, parseCards("2h")[0]).effect).toBe("mejora");
    expect(effectOf(board, hero, parseCards("9c")[0]).effect).toBe("empareja");
    for (const size of [2, 4, 9]) {
      const groups = groupCards(board, hero, size);
      expect(groups).toHaveLength(size);
      expect(new Set(groups.flatMap((g) => g.cards)).size).toBe(47);
      for (const g of groups) expect(g.cards).toContain(g.sample);
    }
    // Los nueve corazones que me dan color pesan exactamente nueve, además de las parejas de as y cinco.
    expect(groupCards(board, hero, 6).filter((g) => g.effect === "mejora").reduce((s, g) => s + g.cards.length, 0)).toBe(9 + 6);
  });
});

describe("reparto de premios por fichas", () => {
  it("coincide con el cálculo a mano", () => {
    // 50 fichas de 100: 50 % primero, 0,3·50/70 + 0,2·50/80 segundo y el resto tercero.
    const [a, b, c] = icm([50, 30, 20], [50, 30, 20]);
    expect(a).toBeCloseTo(38.392857, 5);
    expect(a + b + c).toBeCloseTo(100, 9);
    expect(b).toBeGreaterThan(c);
  });
  it("con un solo premio cada ficha vale lo mismo y el eliminado cobra su puesto", () => {
    expect(icm([70, 20, 10], [100])).toEqual([70, 20, 10].map((x) => expect.closeTo(x, 9)));
    expect(icm([60, 40, 0], [50, 30, 20])[2]).toBe(20);
  });
  it("arriesgar las fichas cuesta más de lo que vale ganarlas", () => {
    const u = prizeUtility({ stacks: [10, 10, 10, 10], prizes: [50, 30, 20] }, 0);
    expect(u(10) - u(0)).toBeLessThan(u(0) - u(-10));
  });
});

describe("rival humano sobre el equilibrio", () => {
  const board = parseCards("Kh 9d 4s 7c 2h");
  const hands = [toHands(band(0.05, 0.4), board), toHands(band(0, 0.3), board)] as const;
  const menu = { bets: [0.5, 1], raises: [0.75], maxRaises: 1, shove: 2 };
  const solver = new Solver({ board, hands, pot: 20, stack: 60, menus: [menu] }).run({ iterations: 150 });
  const model = new HumanModel(solver);
  const reach = [hands[0].w, hands[1].w] as const;

  it("sin imprecisión, mi mejor respuesta vale lo mismo que en el solver", () => {
    const out = new Float64Array(1400);
    solver.value(solver.root, 1, hands[0].w, solver.average, null, out);
    const all = compatible(hands[1], hands[0], solver.twin[1], hands[0].w);
    const eva = new Evaluator(hands[0], 20);
    for (let i = 0; i < hands[1].n; i += 17) {
      const cards: [Card, Card] = [hands[1].a[i], hands[1].b[i]];
      const tree = model.tree(solver.root, board, 1, cards, reach, EXACT);
      expect(eva.mean(tree, drop(hands[0].w, hands[0], ...cards))).toBeCloseTo(out[i] / all[i], 6);
    }
  });
  it("conserva las frecuencias del equilibrio y las tendencias las mueven", () => {
    const node = solver.root.next[0] as DecisionNode;
    const policy = model.policy(node, board, reach, READING);
    const shares = (tilt = NEUTRAL) => {
      const probs = node.moves.map(() => new Float64Array(hands[1].n));
      act(policy, tilt, probs);
      return probs.map((p) => p.reduce((s, x, i) => s + x * hands[1].w[i], 0) / hands[1].w.reduce((s, x) => s + x, 0));
    };
    const exact = node.moves.map(() => new Float64Array(hands[1].n));
    solver.average(node, hands[1].w, exact);
    shares().forEach((x, m) => expect(x).toBeCloseTo(exact[m].reduce((s, p, i) => s + p * hands[1].w[i], 0) / hands[1].w.reduce((s, w) => s + w, 0), 1));
    const bets = (s: number[]) => 1 - s[0];
    expect(bets(shares({ ...NEUTRAL, bluff: 1.5 }))).toBeGreaterThan(bets(shares()) + 0.05);
    expect(bets(shares({ ...NEUTRAL, bluff: -3, value: -3 }))).toBeLessThan(bets(shares()) / 2);
  });
});

describe("tendencias que cambian con la evidencia", () => {
  // Diez manos iguales que se retiran, pagan o suben con las mismas probabilidades.
  const facing: NodePolicy = {
    moves: [move("fold"), move("call", 5), move("raise", 20)], n: 10, strong: new Uint8Array(10),
    odds: Float64Array.from({ length: 30 }, (_, i) => [0.4, 0.5, 0.1][Math.floor(i / 10)]),
  };
  const reach = new Float64Array(10).fill(1);
  const see = (b: Beliefs, moves: number[]) => moves.reduce((x, m) => observe(x, { policy: facing, reach, move: m, street: 4 }), b);

  it("empieza sin inclinarse a ningún lado", () => {
    const t = trend(stranger(), "fold");
    expect(t.mean).toBeCloseTo(0, 9);
    expect(t.more).toBeCloseTo(0.5, 9);
    expect(t.high).toBeCloseTo(1.28 * ASSUMPTIONS.spread, 1);
  });
  it("coincide con la regla de Bayes calculada aparte", () => {
    // Una sola tendencia: P(retirarse) = 0,4·e^x / (0,4·e^x + 0,6), con previa normal de 0,8.
    const got = trend(see(stranger(), [0, 0, 0, 1]), "fold").mean;
    let [num, den] = [0, 0];
    for (let x = -2.4; x <= 2.41; x += 0.2)
      for (let y = -2.4; y <= 2.41; y += 0.2) {
        const [f, r] = [0.4 * Math.exp(x), 0.1 * Math.exp(y)];
        const w = Math.exp(-(x * x + y * y) / 2 / 0.64) * (f / (f + 0.5 + r)) ** 3 * (0.5 / (f + 0.5 + r));
        num += w * x;
        den += w;
      }
    expect(got).toBeCloseTo(num / den, 9);
  });
  it("se estrecha con más muestra y olvida si el rival cambia", () => {
    const few = see(stranger(), [0, 0, 0]);
    const many = see(stranger(), Array<number>(20).fill(0));
    const width = (b: Beliefs) => trend(b, "fold").high - trend(b, "fold").low;
    expect(width(many)).toBeLessThan(width(few));
    expect(trend(many, "fold").more).toBeGreaterThan(0.99);
    let b = many;
    for (let i = 0; i < 12; i++) b = observe(nextHand(b), { policy: facing, reach, move: 1, street: 4 });
    const stubborn = see(many, Array<number>(12).fill(1));
    expect(trend(b, "fold").mean).toBeLessThan(trend(stubborn, "fold").mean);
  });
  it("una mano enseñada separa el farol del valor", () => {
    const betting: NodePolicy = {
      moves: [move("check"), move("bet", 5)], n: 2, strong: Uint8Array.of(0, 1), odds: Float64Array.of(0.8, 0.2, 0.2, 0.8),
    };
    const o = { policy: betting, reach: Float64Array.of(1, 1), move: 1, street: 5 };
    const hidden = observe(stranger(), o);
    const bluff = observe(stranger(), { ...o, shown: 0 });
    expect(trend(bluff, "bluff").mean).toBeGreaterThan(trend(hidden, "bluff").mean);
    expect(trend(bluff, "value").mean).toBeCloseTo(0, 9);
    expect(shownBets(bluff)).toEqual({ value: 0, bluff: 1 });
  });
  it("lleva la cuenta frente a lo esperable y admite recuentos sueltos", () => {
    const b = see(stranger(), [0, 0, 1]);
    expect(tally(b, "fold")).toMatchObject({ chances: 3, times: 2 });
    expect(tally(b, "fold").expected).toBeCloseTo(1.2, 9);
    const counted = observeCount(stranger(), "fold", 10, 9, 0.4);
    expect(tally(counted, "fold")).toMatchObject({ chances: 10, times: 9 });
    expect(trend(counted, "fold").more).toBeGreaterThan(0.98);
    expect(() => observeCount(stranger(), "fold", 3, 4, 0.4)).toThrow(/imposible/);
    let w = stranger();
    for (let i = 0; i < 8; i++) w = observeEntry(w, true);
    expect(widthFrom(w, 0.3)).toBeCloseTo((0.3 * 8 + 8) / 16, 9);
  });
  it("las versiones del rival siguen la distribución y son siempre las mismas", () => {
    const b = see(stranger(), Array<number>(8).fill(0));
    const v = versions(b, 400);
    expect(v).toEqual(versions(b, 400));
    expect(v.reduce((s, t) => s + t.fold, 0) / 400).toBeCloseTo(trend(b, "fold").mean, 1);
    expect(v.reduce((s, t) => s + t.bluff, 0) / 400).toBeCloseTo(0, 1);
  });
});

describe("análisis de una decisión", () => {
  const base: SpotInput = {
    hero: two("Kd Ts"), seat: 1, board: parseCards("Kh 9d 4s 7c 2h"), from: 5, ranges: [band(0.03, 0.35), band(0, 0.3)],
    pot: 20, stack: 40, line: [[move("bet", 20)]], beliefs: stranger(),
  };
  const run = (patch: Partial<SpotInput>) => analyseSpot({ ...base, ...patch }, LIGHT).analysis;
  const ev = (a: ReturnType<typeof run>, kind: Move["kind"]) => Math.max(...a.lines.filter((l) => l.move.kind === kind).map((l) => l.ev));

  it("retirarse vale cero y las ramas suman el EV que se enseña", () => {
    const a = run({ line: [[move("check")]] });
    for (const l of a.lines) {
      expect(l.low).toBeLessThanOrEqual(l.ev + 1e-9);
      expect(l.high).toBeGreaterThanOrEqual(l.ev - 1e-9);
      if (!l.responses.length) continue;
      expect(l.responses.reduce((s, r) => s + r.probability, 0)).toBeCloseTo(1, 6);
      expect(l.responses.reduce((s, r) => s + r.probability * r.ev, 0)).toBeCloseTo(l.ev, 6);
    }
    expect(ev(run({}), "fold")).toBe(0);
  });
  it("en el river, pagar vale exactamente lo que dicen la equity y el precio", () => {
    const a = run({});
    expect([a.pot, a.toCall]).toEqual([40, 20]);
    expect(a.needed).toBeCloseTo(1 / 3, 9);
    // La equity, el rango enseñado y el EV salen de las mismas manos: la cuenta cuadra con cualquier lectura.
    for (const beliefs of [stranger(), observeCount(stranger(), "bluff", 10, 9, 0.4), observeCount(stranger(), "bluff", 12, 1, 0.4)]) {
      const x = run({ beliefs });
      expect(ev(x, "call")).toBeCloseTo(x.equity * 60 - 20, 6);
    }
  });
  it("si nunca farolea, pagar vale menos; si farolea de más, vale más", () => {
    const [no, some, often] = [observeCount(stranger(), "bluff", 20, 0, 0.35), stranger(), observeCount(stranger(), "bluff", 20, 17, 0.35)].map((beliefs) => run({ beliefs }));
    expect(ev(no, "call")).toBeLessThan(ev(some, "call"));
    expect(ev(often, "call")).toBeGreaterThan(ev(some, "call"));
    expect(no.bluffs!).toBeLessThan(often.bluffs!);
  });
  it("si se retira de más, los faroles suben y el cambio de plan pide evidencia", () => {
    const air = { hero: two("Jh Th"), line: [[move("check")]] };
    const unknown = run(air);
    const folder = run({ ...air, beliefs: observeCount(stranger(), "fold", 20, 18, 0.45) });
    expect(ev(folder, "bet")).toBeGreaterThan(ev(unknown, "bet") + 1);
    expect(unknown.plan.switched).toBe(false);
    for (const a of [unknown, folder]) if (a.plan.switched) expect(a.plan.confidence).toBeGreaterThanOrEqual(ASSUMPTIONS.switchAt);
    const best = folder.lines[folder.plan.best];
    expect(best.purpose).toBe("bluff");
    expect(best.breakEven).toBeCloseTo(best.move.to / (best.move.to + 20), 9);
  });
  it("mis cartas quitan combinaciones suyas y eso cambia lo que vale la jugada", () => {
    // Con la dama de corazones le quito colores; con la de tréboles, no.
    const flush = { board: parseCards("Kh 9h 4s 7h 2c"), ranges: [parseCombos("AhQh,AhJh,QhJh,QhTh,KQs,KJs,A9s,88"), band(0, 0.3)] as const, line: [[move("bet", 20)]] };
    const blocker = run({ ...flush, hero: two("Kc Qh") });
    const clean = run({ ...flush, hero: two("Kc Qd") });
    const lost = (a: typeof blocker) => a.blockers.removed.find((r) => r.made === "flush");
    // De sus cuatro colores posibles solo queda AhJh.
    expect(lost(blocker)!.after / lost(blocker)!.before).toBeGreaterThan(0.15);
    expect(lost(blocker)!.after / lost(blocker)!.before).toBeLessThan(0.4);
    expect(lost(clean)).toBeUndefined();
    expect(blocker.equity).toBeGreaterThan(clean.equity);
    expect(blocker.blockers.worth!).toBeGreaterThan(0);
  });
  it("contra un desconocido no farolea donde el equilibrio se retira siempre", () => {
    // Nada en la mano, me apuestan tres cuartos y queda mucho detrás: subir sería contar con un error suyo.
    const a = run({ hero: two("Qs Js"), pot: 20, stack: 90, line: [[move("bet", 15)]] });
    const pick = a.lines[a.plan.pick];
    expect(pick.move.kind).toBe("fold");
    expect(Math.max(...a.lines.filter((l) => l.move.kind === "raise").map((l) => l.theory))).toBeLessThan(0);
    // Quien apuesta tres cuartos de bote puede llevar cerca de un 30 % de faroles, no la mitad.
    expect(a.bluffs!).toBeGreaterThan(0.15);
    expect(a.bluffs!).toBeLessThan(0.42);
  });
  it("los premios encarecen pagar", () => {
    const chips = run({});
    const bubble = run({ tournament: { stacks: [40, 40, 40, 5], prizes: [50, 30, 20] } });
    expect(bubble.unit).toBe("prize");
    expect(bubble.neededChips).toBeCloseTo(chips.needed!, 9);
    expect(bubble.needed!).toBeGreaterThan(chips.needed! + 0.05);
  });
  it("lee la línea calle a calle: seguir pagando concentra su rango", () => {
    const a = run({
      hero: two("Ah Qh"), board: parseCards("Kh 9h 4s 7c"), from: 3, pot: 6, stack: 97,
      line: [[move("check"), move("bet", 3), move("call", 3)], [move("check")]],
    });
    expect(a.readings.map((r) => [r.street, r.mine, r.move.kind])).toEqual([[3, false, "check"], [3, true, "bet"], [3, false, "call"], [4, false, "check"]]);
    const call = a.readings[2];
    expect(call.after.air).toBeLessThan(0.6 * call.before.air);
    expect(call.byGroup.top!).toBeGreaterThan(call.byGroup.air!);
    expect(a.pot).toBe(12);
    expect(a.lines[a.plan.pick].move.kind).toBe("bet");
    expect(a.lines[a.plan.pick].purpose).toBe("semibluff");
    expect(a.stats.map((s) => [s.street, s.sampled])).toEqual([[3, true], [4, false]]);
  });
  it("rechaza líneas y cartas imposibles", () => {
    expect(() => run({ line: [[]] })).toThrow(/no me toca/);
    expect(() => run({ line: [[move("check"), move("check")]] })).toThrow();
    expect(() => run({ hero: two("Kh Ts") })).toThrow(/repetidas/);
    expect(() => run({ line: [[move("raise", 5)]] })).toThrow(/no es posible/);
    expect(() => run({ ranges: [parseCombos("KdTs"), band(0, 0.3)] })).toThrow(/ninguna mano/);
  });
});
