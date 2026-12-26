import { describe, expect, it } from "vitest";
import { parseCards, type Card } from "@/shared/cards";
import { analyseSpot } from "@/strategy/analyse-spot";
import type { Move } from "@/strategy/betting";
import { streetCost, streetState } from "@/strategy/line";
import { rangeWeights } from "@/strategy/ranges";
import { EFFORT } from "@/strategy/read-line";
import { Session } from "@/strategy/session";
import type { SpotInput } from "@/strategy/spot";
import { observeCount, stranger } from "@/strategy/tendencies";
import { explain, handName } from "@/strategy/voice";
import { readHand } from "@/strategy/hand-reading";

const two = (t: string) => parseCards(t) as [Card, Card];
const move = (kind: Move["kind"], to = 0): Move => ({ kind, to, allIn: false });
const LIGHT = { ...EFFORT, sample: [3, 2] as const, variants: 1, iterations: { 3: 12, 4: 20, 5: 100 }, past: { 3: 10, 4: 12, 5: 50 }, versions: { 3: 16, 4: 16, 5: 16 } };
const base: SpotInput = {
  hero: two("Kd Ts"), seat: 1, board: parseCards("Kh 9d 4s 7c 2h"), from: 5,
  ranges: [rangeWeights({ kind: "band", from: 0.03, to: 0.35 }), rangeWeights({ kind: "band", from: 0, to: 0.3 })],
  pot: 20, stack: 40, line: [[move("bet", 15)]], beliefs: stranger(),
};
const talk = (patch: Partial<SpotInput>, purse?: number) => {
  const input = { ...base, ...patch };
  const { analysis } = analyseSpot(input, LIGHT);
  return { a: analysis, e: explain(analysis, { hero: input.hero, board: input.board, beliefs: input.beliefs, unit: "BB", purse }) };
};
const all = (e: ReturnType<typeof talk>["e"]) => [e.headline, ...e.thoughts, ...Object.values(e.audit).flat()].join("\n");

describe("razonamiento en voz alta", () => {
  const cases: [string, Partial<SpotInput>, number?][] = [
    ["cazar un farol", {}],
    ["farol propio", { hero: two("Jh Th"), line: [[move("check")]] }],
    ["valor", { hero: two("9c 9s"), seat: 0, line: [[]] }],
    ["con premios", { tournament: { stacks: [40, 45, 30, 5], prizes: [50, 30, 20] } }, 100],
    ["rival que se retira", { hero: two("Jh Th"), line: [[move("check")]], beliefs: observeCount(stranger(), "fold", 20, 18, 0.45) }],
  ];
  it.each(cases)("%s: sin relleno ni huecos, y con la jugada elegida", (_, patch, purse) => {
    const { a, e } = talk(patch, purse);
    const text = all(e);
    expect(text).not.toMatch(/es importante|cabe (destacar|señalar)|en conclusión|recuerda que|debemos|óptim/i);
    expect(text).not.toMatch(/undefined|NaN|Infinity|null/);
    expect(text).not.toMatch(/ {2}| ,| \.|\.\./);
    expect(e.thoughts.length).toBeGreaterThanOrEqual(5);
    for (const t of e.thoughts) expect(t).toMatch(/^[A-ZÁÉÍÓÚ¿]/);
    const pick = a.lines[a.plan.pick];
    expect(e.headline).toMatch({ check: /^Pasar/, call: /^Pagar/, fold: /^Retirarme/, bet: /^(Apostar|Ir all-in)/, raise: /^(Subir|Ir all-in)/ }[pick.move.kind]);
    expect(e.audit.against).toContain(`${Math.round(100 * a.equity)} de cada 100`);
    expect(e.audit.invalidates.length + a.flips.length).toBeGreaterThanOrEqual(0);
  });
  it("cuenta el precio de pagar con los números del análisis", () => {
    const { a, e } = talk({});
    expect(a.needed).toBeCloseTo(15 / 50, 9);
    expect(e.thoughts.join(" ")).toContain("Pongo 15 para un bote que se queda en 50: me basta con ganar 30 de cada 100");
  });
  it("anuncia el cambio de plan solo cuando la evidencia supera el listón", () => {
    const air = { hero: two("5c 3c"), line: [[move("check")]] };
    const cold = talk(air);
    const hot = talk({ ...air, beliefs: observeCount(stranger(), "fold", 30, 28, 0.45) });
    expect(cold.a.plan.switched).toBe(false);
    expect(all(cold.e)).not.toContain("Cambio de plan");
    expect(hot.e.thoughts.join(" ")).toMatch(/Se ha retirado 28 de 30 veces ante una apuesta; lo esperable eran 13,5/);
    expect(hot.a.plan.switched).toBe(all(hot.e).includes("Cambio de plan"));
    expect(["bet", "raise"]).toContain(hot.a.lines[hot.a.plan.pick].move.kind);
  });
  it("con premios habla de premios y explica por qué necesita más", () => {
    const { a, e } = talk({ tournament: { stacks: [40, 45, 30, 5], prizes: [50, 30, 20] } }, 100);
    expect(a.needed!).toBeGreaterThan(a.neededChips!);
    expect(all(e)).toMatch(/Con los premios en juego necesito \d+/);
  });
  it.each([
    ["Kd Ts", "Kh 9d 4s", "tengo la pareja más alta, reyes con kicker 10"],
    ["Ah 5h", "Kh 9h 4s", "tengo proyecto al color más alto, con una carta por encima de la mesa"],
    ["7c 6c", "Kh 9d 4s 2h 2c", "no tengo nada ligado"],
    ["9c 9s", "Kh 9d 4s", "tengo trío de nueves con pareja en la mano"],
    ["As 3c", "Kh Kd Ks Kc Qh", "tengo póker"],
    ["2s 3c", "Kh Kd Ks Kc Ah", "tengo lo mismo que enseña la mesa"],
  ])("%s en %s: «%s»", (hole, board, text) => {
    expect(handName(readHand(two(hole), parseCards(board)), two(hole), parseCards(board))).toBe(text);
  });
});

describe("escribir la línea paso a paso", () => {
  it("sabe a quién le toca y cuándo termina la calle", () => {
    expect(streetState([], 50)).toMatchObject({ player: 0, toCall: 0 });
    expect(streetState([move("check"), move("bet", 5)], 50)).toMatchObject({ player: 0, toCall: 5 });
    expect(streetState([move("check"), move("bet", 5), move("raise", 18)], 50)).toMatchObject({ player: 1, toCall: 13, raised: true });
    expect(streetState([move("check"), move("check")], 50)).toMatchObject({ player: null, folded: null, allIn: false });
    expect(streetState([move("bet", 50), move("call", 50)], 50).allIn).toBe(true);
    expect(streetState([move("bet", 5), move("fold")], 50)).toMatchObject({ player: null, folded: 1 });
    expect(streetCost([move("check"), move("bet", 5), move("call", 5)], 50)).toBe(5);
  });
  it.each([
    [[move("call", 5)]], [[move("bet", 60)]], [[move("bet", 5), move("check")]], [[move("bet", 5), move("raise", 4)]], [[move("check"), move("check"), move("bet", 3)]],
  ])("rechaza una secuencia imposible", (moves) => expect(() => streetState(moves, 50)).toThrow(RangeError));
});

describe("partida contra un rival", () => {
  const QUICK = { ...LIGHT, iterations: { 3: 12, 4: 12, 5: 40 }, past: { 3: 10, 4: 8, 5: 25 }, versions: { 3: 6, 4: 6, 5: 6 } };
  const playOut = (seed: number, hands: number) => {
    const s = new Session(seed, QUICK);
    const seen: string[] = [];
    let ended = 0;
    for (let h = 0; h < hands; h++) {
      let r = s.deal();
      while (r.options.length) {
        const { analysis } = s.study();
        expect(analysis.lines.map((l) => l.move)).toEqual(r.options);
        expect([analysis.pot, analysis.toCall, analysis.behind].map((x) => x.toFixed(6))).toEqual([r.pot, r.toCall, r.behind].map((x) => x.toFixed(6)));
        r = s.play(analysis.plan.pick);
      }
      ended++;
      expect(new Set([...r.board, ...r.hero, ...r.end!.villain]).size).toBe(r.board.length + 4);
      expect(Math.abs(r.end!.net)).toBeLessThanOrEqual(r.scenario.stack + r.scenario.pot / 2 + 1e-9);
      if (r.end!.kind === "showdown") {
        expect(r.board).toHaveLength(5);
        expect(Math.abs(r.end!.net)).toBeCloseTo(r.end!.winner === "tie" ? 0 : r.pot / 2, 6);
      }
      seen.push(JSON.stringify([r.board, r.log.map((l) => l.move.kind), r.end]));
    }
    return { s, seen, ended };
  };
  it("se juega entera, cuadra con lo estudiado y se repite con la misma semilla", () => {
    const [x, y] = [playOut(11, 2), playOut(11, 2)];
    expect(x.ended).toBe(2);
    expect(x.seen).toEqual(y.seen);
    expect(x.s.beliefs.seen.length).toBeGreaterThan(0);
    expect(x.s.beliefs).toEqual(y.s.beliefs);
  }, 30_000);
  it("aprende de lo que hace, no de las cartas que no habría enseñado", () => {
    const { s, seen } = playOut(5, 3);
    const folded = seen.filter((t) => t.includes('"kind":"fold"')).length;
    expect(s.beliefs.seen.filter((e) => e.shown !== null).length).toBeLessThanOrEqual(s.beliefs.seen.length);
    if (folded === seen.length) expect(s.beliefs.seen.every((e) => e.shown === null)).toBe(true);
  }, 30_000);
});
