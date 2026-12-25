import { describe, expect, it } from "vitest";
import { parseCards } from "@/shared/cards";
import { analyse } from "@/worker/analyse";
import { computeEquity, monteCarlo } from "@/worker/equity";
import { categoryOf, describe as describeHand, evaluate7 } from "@/worker/evaluator";
import { breakEvenFold, evCall, potOdds, spr } from "@/worker/odds";
import { createRng } from "@/worker/rng";
import { expandClasses, handClass, CLASS_COMBOS, CLASS_NAMES, coverage } from "@/gto/hand-index";
import { parseRange } from "@/gto/range-parser";
import { PUSH_FOLD_STACKS, pushFold, topRange } from "@/gto/preflop-ranges";
import { decide } from "@/gto/decision";
import { compare, reference7 } from "./reference";

const hand = (t: string) => evaluate7(...(parseCards(t) as [number, number, number, number, number, number, number]));
const hero = (t: string) => parseCards(t) as [number, number];

describe("evaluador", () => {
  it("coincide con el evaluador de referencia en 20.000 comparaciones", () => {
    const next = createRng(42);
    const deal = () => {
      const s = new Set<number>();
      while (s.size < 7) s.add(next() % 52);
      return [...s] as [number, number, number, number, number, number, number];
    };
    for (let i = 0; i < 20_000; i++) {
      const [a, b] = [deal(), deal()];
      expect(Math.sign(evaluate7(...a) - evaluate7(...b))).toBe(compare(reference7(a), reference7(b)));
    }
  });
  it.each([
    ["As Ks Qs Js Ts 2c 3d", "straightFlush"],
    ["5h 4h 3h 2h Ah Kd Kc", "straightFlush"],
    ["9c 9d 9h 9s Kc Kd Kh", "quads"],
    ["9c 9d 9h Ks Kc Kd 2h", "fullHouse"],
    ["2c 7c 9c Jc Kc Kd Kh", "flush"],
    ["Ac 2d 3h 4s 5c Kd Kh", "straight"],
    ["Qc Kd Ah 2s 3c 7d 8h", "highCard"],
  ])("%s es %s", (cards, category) => expect(categoryOf(hand(cards))).toBe(category));
  it("reparte el bote con tablero que juega", () =>
    expect(hand("2c 3d As Ks Qs Js Ts")).toBe(hand("4c 5d As Ks Qs Js Ts")));
  it("describe manos parciales", () => {
    expect(describeHand(parseCards("9h Th"))).toBe("highCard");
    expect(describeHand(parseCards("9h Th 9c Td 2s"))).toBe("twoPair");
  });
});

describe("equity", () => {
  const vs = (h: string, range: string, board = "", extra = {}) =>
    computeEquity({ hero: hero(h), board: parseCards(board), villains: [expandClasses(parseRange(range))], timeBudgetMs: 1e9, ...extra });

  it("Monte Carlo reproduce valores exactos conocidos preflop", () => {
    // AA contra KK 81,9 %; AKs contra QQ 46,0 % (valores habituales de enumeración completa).
    expect(vs("As Ah", "KK", "", { targetStdError: 0.0015 }).equity).toBeCloseTo(0.82, 2);
    expect(Math.abs(vs("As Ks", "QQ", "", { targetStdError: 0.0015 }).equity - 0.46)).toBeLessThan(0.008);
  });
  it("exacta y Monte Carlo coinciden dentro del error declarado", () => {
    const input = { hero: hero("As Kh"), board: parseCards("2c 7d Ts"), villains: [expandClasses(parseRange("22+,A2s+:0.5,KTo+"))], timeBudgetMs: 1e9, targetStdError: 0.001 };
    const exact = computeEquity(input);
    const sampled = monteCarlo(input);
    expect([exact.method, sampled.method]).toEqual(["exact", "monte-carlo"]);
    expect(Math.abs(exact.equity - sampled.equity)).toBeLessThan(4 * sampled.stdError);
    const river = vs("As Kh", "QQ", "2c 7d Ts 3h 9c");
    expect(river.equity).toBe(0);
    expect(river.samples).toBe(6);
  });
  it("enumera todos los repartos del flop contra una mano cualquiera", () => {
    const r = computeEquity({ hero: hero("As Kh"), board: parseCards("2c 7d Ts"), villains: [null] });
    expect(r.samples).toBe(1_070_190);
    expect(r.stdError).toBe(0);
  });
  it("los rangos ponderados desplazan el resultado de forma exacta", () => {
    const [aa, kk] = [vs("Qs Qh", "AA", "2c 7d Ts 3h 9c"), vs("Qs Qh", "JJ", "2c 7d Ts 3h 9c")];
    expect([aa.equity, kk.equity]).toEqual([0, 1]);
    expect(vs("Qs Qh", "AA,JJ:0.5", "2c 7d Ts 3h 9c").equity).toBeCloseTo(1 / 3, 10);
  });
  it("varios rivales: rango AA y aleatorio frente a AA imposible de repartir dos veces", () => {
    const r = computeEquity({ hero: hero("Ks Kh"), board: [], villains: [null, null], timeBudgetMs: 1e9 });
    expect(Math.abs(r.equity - 0.689)).toBeLessThan(0.01);
    const aa = expandClasses(parseRange("AA"));
    expect(() => computeEquity({ hero: hero("As Kh"), board: [], villains: [aa, aa] })).toThrow(/incompatibles/);
  });
  it("es reproducible con la misma semilla", () => {
    const run = () => computeEquity({ hero: hero("9h Tc"), board: [], villains: [null], seed: 5, minSamples: 10_000, maxSamples: 10_000 });
    expect(run()).toEqual(run());
  });
  it("rechaza entradas imposibles", () => {
    expect(() => vs("As As", "KK")).toThrow(/repetidas/);
    expect(() => vs("As Ah", "KK", "2c")).toThrow(/tablero/);
    expect(() => vs("As Ah", "AA", "Ac Ad 2c")).toThrow(/combinaciones/);
  });
});

describe("rangos", () => {
  it("tiene 169 clases y 1326 combinaciones", () => {
    expect(new Set(CLASS_NAMES).size).toBe(169);
    expect(CLASS_COMBOS.reduce((a, b) => a + b, 0)).toBe(1326);
    expect(CLASS_NAMES[handClass(...hero("Th 9h"))]).toBe("T9s");
    expect(CLASS_NAMES[handClass(...hero("2c Ad"))]).toBe("A2o");
  });
  it.each([
    ["22+", 78], ["A2s+", 48], ["KTo+", 36], ["AK", 16], ["99-66", 24], ["A5s-A2s", 16], ["AJo:0.5", 6],
  ])("%s cubre %d combinaciones", (t, n) => expect(coverage(parseRange(t)) * 1326).toBeCloseTo(n, 6));
  it.each(["AAs", "A", "KTo-Q9o", "AK:2", "A5s-A2o"])("rechaza %s", (t) => expect(() => parseRange(t)).toThrow());
  it("el rango por porcentaje cubre lo pedido y empieza por AA", () => {
    for (const f of [0.05, 0.2, 0.55, 1]) expect(coverage(topRange(f))).toBeCloseTo(f, 5);
    expect(topRange(0.004)[CLASS_NAMES.indexOf("AA")]).toBeCloseTo(0.884, 2);
  });
});

describe("push/fold", () => {
  const freq = (kind: "push" | "call", name: string, stack: number) => pushFold(stack)![kind][CLASS_NAMES.indexOf(name)];
  // Stack máximo publicado en https://www.holdemresources.net/hune (sin ante), consultado el 25-12-2026.
  it.each([
    ["push", "J8o", 13.3], ["push", "Q7o", 10.3], ["push", "K2o", 11.6], ["push", "Q2s", 12.7], ["push", "T6o", 5.7],
    ["push", "J3s", 10.6], ["push", "95s", 14.4], ["call", "K8o", 13.8], ["call", "QJo", 20], ["call", "J8s", 10.6],
    ["call", "T9o", 8.4], ["call", "A2o", 15.8], ["call", "K2s", 10.7], ["call", "Q9o", 11.7], ["call", "98s", 8.2],
  ] as const)("%s %s hasta %d ciegas", (kind, name, max) => {
    const below = PUSH_FOLD_STACKS.filter((s) => s <= max * 0.93);
    const above = PUSH_FOLD_STACKS.filter((s) => s >= max * 1.07);
    if (below.length) expect(freq(kind, name, below[below.length - 1])).toBeGreaterThan(0.9);
    if (above.length) expect(freq(kind, name, above[0])).toBeLessThan(0.1);
  });
  it("cada solución es casi inexplotable y no se extrapola", () => {
    for (const s of PUSH_FOLD_STACKS) expect(pushFold(s)!.exploitabilityBb).toBeLessThan(2.1e-4);
    expect(pushFold(1)).toBeNull();
    expect(pushFold(40)).toBeNull();
    expect(pushFold(NaN)).toBeNull();
  });
});

describe("decisión", () => {
  const spot = { pot: 150, toCall: 50, effectiveStack: 600 };
  it("pot odds, SPR, EV y farol", () => {
    expect(potOdds(spot)).toBe(0.25);
    expect(spr(spot)).toBe(4);
    expect(evCall(0.25, spot)).toBe(0);
    expect(breakEvenFold(50, 100)).toBeCloseTo(1 / 3);
    expect(spr({ ...spot, pot: 0 })).toBe(Infinity);
  });
  it("no finge certeza cuando el error de muestreo cubre la diferencia", () => {
    expect(decide(0.4, 0.002, spot).verdict).toBe("call");
    expect(decide(0.1, 0.002, spot).verdict).toBe("fold");
    expect(decide(0.251, 0.002, spot).verdict).toBe("close");
    expect(decide(0.1, 0, { ...spot, toCall: 0 }).verdict).toBe("free");
  });
  it("integra petición, rangos y EV", () => {
    const r = analyse({ type: "equity", id: 3, hero: hero("9d Ad"), board: parseCards("Kh Qd 9h"), villains: [{ kind: "range", text: "ATs" }], pot: 100, toCall: 50, effectiveStack: 200 });
    expect(r).toMatchObject({ id: 3, method: "exact", hand: "pair", spr: 2 });
    expect(r.decision.evCall).toBeCloseTo(r.equity * 150 - 50, 10);
  });
});

it("cumple el presupuesto de 40 ms para 10.000 iteraciones contra 8 rivales", () => {
  const times = Array.from({ length: 40 }, (_, seed) => {
    const start = performance.now();
    computeEquity({ hero: hero("As Kh"), board: [], villains: Array(8).fill(null), seed, minSamples: 10_000, maxSamples: 10_000 });
    return performance.now() - start;
  }).sort((a, b) => a - b);
  expect(times[37]).toBeLessThan(40);
});
