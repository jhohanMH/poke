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
import { LocalArm } from "@/solver/solve";
import { Thinker } from "@/solver/thinker";
import { act, NEUTRAL, type NodePolicy } from "@/strategy/policy";
import { readLine } from "@/strategy/read-line";
import { policyOf } from "@/strategy/rival";
import { prizeUtility, type SpotInput } from "@/strategy/spot";
import { beyond, nextHand, observe, observeCount, observeEntry, shownBets, stranger, tally, trend, versions, widthFrom, type Beliefs } from "@/strategy/tendencies";
import { readTexture } from "@/strategy/texture";

const two = (t: string) => parseCards(t) as [Card, Card];
const move = (kind: Move["kind"], to = 0): Move => ({ kind, to, allIn: false });
const band = (from: number, to: number) => {
  const low = topRange(from);
  return expandClasses(topRange(to).map((x, i) => x - low[i]));
};
const thinker = new Thinker(() => [new LocalArm()]);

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

describe("rival con tendencias sobre la solución", () => {
  it("sin tendencias juega como la solución, y cada tendencia mueve su frecuencia", async () => {
    const board = parseCards("Kh 9d 4s 7c 2h");
    const reading = await readLine({
      hero: two("Kd Ts"), seat: 0, board, from: 5, ranges: [band(0.05, 0.4), band(0, 0.3)], pot: 20, stack: 60, line: [[move("check")]], beliefs: stranger(),
    }, thinker, { quick: true });
    const decision = reading.solution.decisions.get(reading.node!)!;
    expect(decision.player).toBe(1);
    const policy = policyOf(decision, board, reading.weights);
    const all = policy.reach.reduce((t, x) => t + x, 0);
    const shares = (tilt = NEUTRAL) => {
      const probs = decision.moves.map(() => new Float64Array(policy.n));
      act(policy, tilt, probs);
      return probs.map((p) => p.reduce((t, x, i) => t + x * policy.reach[i], 0) / all);
    };
    const exact = decision.play.map((p) => p.reduce((t, x, i) => t + x * policy.reach[i], 0) / all);
    shares().forEach((x, m) => expect(x).toBeCloseTo(exact[m], 2));
    const bets = (x: number[]) => 1 - x[0];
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
  it("dice con qué probabilidad ha pasado de un umbral, y se calla si no ha visto nada", () => {
    expect(beyond(stranger(), "fold", 0, true)).toBeNull();
    const b = see(stranger(), Array<number>(8).fill(0));
    expect(beyond(b, "fold", -9, true)).toBeCloseTo(1, 6);
    expect(beyond(b, "fold", 0.5, true)! + beyond(b, "fold", 0.5, false)!).toBeCloseTo(1, 9);
    expect(beyond(b, "fold", 0.5, true)!).toBeGreaterThan(beyond(b, "fold", 1.5, true)!);
    expect(beyond(b, "fold", 0, true)!).toBeCloseTo(trend(b, "fold").more, 6);
    // Haber respondido a apuestas no dice nada de cuánto farolea.
    expect(beyond(b, "bluff", 0, true)).toBeNull();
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
    pot: 20, stack: 40, line: [[move("bet", 15)]], beliefs: stranger(),
  };
  const run = async (patch: Partial<SpotInput> = {}) => (await analyseSpot({ ...base, ...patch }, thinker)).analysis;
  type Result = Awaited<ReturnType<typeof run>>;
  const option = (a: Result, kind: Move["kind"]) => a.options.find((o) => o.move.kind === kind)!;

  it("la cifra sale de la solución: en el river, pagar vale lo que dicen la equity y el precio", async () => {
    const a = await run();
    expect([a.pot, a.toCall]).toEqual([35, 15]);
    expect(a.needed).toBeCloseTo(15 / 50, 9);
    expect(a.verdict.kind).toBe("number");
    expect(option(a, "fold").ev).toBe(0);
    // El rango que se enseña añade un 2 % de acciones fuera de guion; de ahí el margen.
    expect(Math.abs(option(a, "call").ev! - (a.equity * 50 - 15)) / a.pot).toBeLessThan(0.03);
    expect(a.stats[0].error).toBeLessThan(0.001);
  });
  it("las respuestas del rival suman uno y un farol necesita lo que dice la aritmética", async () => {
    const a = await run({ hero: two("Jh Th"), line: [[move("check")]] });
    for (const o of a.options) {
      if (o.responses.length) expect(o.responses.reduce((t, r) => t + r.probability, 0)).toBeCloseTo(1, 5);
      if (o.move.kind === "bet") expect(o.breakEven).toBeCloseTo(o.move.to / (o.move.to + 20), 6);
    }
    const bet = a.options.find((o) => o.move.kind === "bet" && o.ev !== null)!;
    expect(bet.purpose).toBe("bluff");
    expect(bet.betterFolds).toBeGreaterThan(0.1);
  });
  it("lo visto del rival no cambia ninguna cifra, solo la jugada, y a partir de un umbral con evidencia", async () => {
    const air = { hero: two("5c 3c"), line: [[move("check")]] };
    const cold = await run(air);
    const hot = await run({ ...air, beliefs: observeCount(stranger(), "fold", 40, 39, 0.45) });
    const shy = await run({ ...air, beliefs: observeCount(stranger(), "fold", 2, 2, 0.45) });
    expect(hot.options.map((o) => o.ev)).toEqual(cold.options.map((o) => o.ev));
    expect(cold.verdict.switched).toBeNull();
    expect(shy.verdict.switched).toBeNull();
    for (const t of cold.thresholds) expect(t.sure).toBeNull();
    for (const t of hot.thresholds.filter((x) => x.key === "fold")) expect(t.sure).not.toBeNull();
    if (hot.verdict.switched) {
      expect(hot.verdict.kind).toBe("lean");
      const t = hot.thresholds.find((x) => x.to === hot.verdict.pick)!;
      expect(t.sure!).toBeGreaterThanOrEqual(ASSUMPTIONS.switchAt);
    } else for (const t of hot.thresholds) if (t.sure !== null) expect(t.sure).toBeLessThan(ASSUMPTIONS.switchAt);
  });
  it("el umbral de abandonos es justo donde las dos jugadas valen lo mismo", async () => {
    const a = await run({ hero: two("Jh Th"), line: [[move("check")]] });
    const t = a.thresholds.find((x) => x.key === "fold")!;
    const pick = a.options[a.verdict.pick!];
    const [bet, calm] = pick.move.kind === "bet" ? [pick, a.options[t.to]] : [a.options[t.to], pick];
    const folds = bet.responses.find((r) => r.kind === "fold")!.probability;
    const rest = (bet.raw - folds * a.pot) / (1 - folds);
    expect(t.now).toBeCloseTo(folds, 6);
    expect(t.at * a.pot + (1 - t.at) * rest).toBeCloseTo(calm.raw, 6);
  });
  it("se abstiene cuando la línea casi no existe en el equilibrio", async () => {
    // Un all-in de quince botes con un rango normal: el equilibrio no lo hace nunca.
    const a = await run({ pot: 6, stack: 90, line: [[move("bet", 90)]] });
    expect(a.reached).toBeLessThan(ASSUMPTIONS.rare);
    expect(option(a, "call").ev).toBeNull();
    expect(a.verdict.kind).not.toBe("number");
    if (a.reached < ASSUMPTIONS.unknown) expect(a.verdict).toMatchObject({ kind: "none", pick: null, why: "line" });
    // Aun sin cifra, lo que es aritmética se sigue diciendo.
    expect(a.needed).toBeCloseTo(90 / 186, 6);
    expect(a.equity).toBeGreaterThan(0);
  });
  it("mis cartas quitan combinaciones suyas y eso cambia mi equity", async () => {
    // Con la dama de corazones le quito colores; con la de tréboles, no.
    const flush = { board: parseCards("Kh 9h 4s 7h 2c"), ranges: [parseCombos("AhQh,AhJh,QhJh,QhTh,KQs,KJs,A9s,88"), band(0, 0.3)] as const, line: [[move("bet", 15)]] };
    const blocker = await run({ ...flush, hero: two("Kc Qh") });
    const clean = await run({ ...flush, hero: two("Kc Qd") });
    const lost = (a: Result) => a.blockers.removed.find((r) => r.made === "flush");
    // De sus cuatro colores posibles solo queda AhJh.
    expect(lost(blocker)!.after / lost(blocker)!.before).toBeGreaterThan(0.05);
    expect(lost(blocker)!.after / lost(blocker)!.before).toBeLessThan(0.4);
    expect(lost(clean)).toBeUndefined();
    expect(blocker.equity).toBeGreaterThan(clean.equity);
  });
  it("contra un desconocido no farolea donde el equilibrio se retira", async () => {
    // Nada en la mano, me apuestan tres cuartos y queda mucho detrás: subir sería contar con un error suyo.
    const a = await run({ hero: two("Qs Js"), pot: 20, stack: 90 });
    expect(a.options[a.verdict.pick!].move.kind).toBe("fold");
  });
  it("los premios encarecen pagar y pueden dar la vuelta a la jugada, sin inventar otra cifra", async () => {
    const chips = await run();
    const bubble = await run({ tournament: { stacks: [40, 40, 40, 5], prizes: [50, 30, 20] } });
    expect(bubble.neededChips).toBeCloseTo(chips.needed!, 9);
    expect(bubble.needed!).toBeGreaterThan(chips.needed! + 0.05);
    expect(bubble.options.map((o) => o.ev)).toEqual(chips.options.map((o) => o.ev));
    if (bubble.equity < bubble.needed!) expect(bubble.verdict).toMatchObject({ kind: "lean", switched: "prizes" });
  });
  it("lee la línea calle a calle: seguir pagando concentra su rango", async () => {
    const a = await run({
      hero: two("Ah Qh"), board: parseCards("Kh 9h 4s 7c 2d"), from: 4, pot: 12, stack: 60, ranges: [band(0.05, 0.25), band(0, 0.25)],
      line: [[move("check"), move("bet", 8), move("call", 8)], [move("check")]],
    });
    expect(a.readings.map((r) => [r.street, r.mine, r.move.kind])).toEqual([[4, false, "check"], [4, true, "bet"], [4, false, "call"], [5, false, "check"]]);
    const call = a.readings[2];
    expect(call.after.air).toBeLessThan(0.6 * call.before.air);
    expect(call.byGroup.top!).toBeGreaterThan(call.byGroup.air!);
    expect(a.pot).toBe(28);
    expect(a.stats.map((s) => s.street)).toEqual([4, 5]);
  }, 30_000);
  it("rechaza líneas y cartas imposibles", async () => {
    await expect(run({ line: [[]] })).rejects.toThrow(/no me toca/);
    await expect(run({ line: [[move("check"), move("check")]] })).rejects.toThrow();
    await expect(run({ hero: two("Kh Ts") })).rejects.toThrow(/repetidas/);
    await expect(run({ line: [[move("raise", 5)]] })).rejects.toThrow(/no es posible/);
    await expect(run({ ranges: [parseCombos("KdTs"), band(0, 0.3)] })).rejects.toThrow(/ninguna mano/);
  });
});
