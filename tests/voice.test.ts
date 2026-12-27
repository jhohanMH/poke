import { describe, expect, it } from "vitest";
import { parseCards, type Card } from "@/shared/cards";
import { LocalArm } from "@/solver/solve";
import { Thinker } from "@/solver/thinker";
import { analyseSpot } from "@/strategy/analyse-spot";
import type { Move } from "@/strategy/betting";
import { streetCost, streetState } from "@/strategy/line";
import { rangeWeights } from "@/strategy/ranges";
import { Session } from "@/strategy/session";
import type { SpotInput } from "@/strategy/spot";
import { observeCount, stranger } from "@/strategy/tendencies";
import { explain, handName } from "@/strategy/voice";
import { readHand } from "@/strategy/hand-reading";

const two = (t: string) => parseCards(t) as [Card, Card];
const move = (kind: Move["kind"], to = 0): Move => ({ kind, to, allIn: false });
const thinker = new Thinker(() => [new LocalArm()]);
const base: SpotInput = {
  hero: two("Kd Ts"), seat: 1, board: parseCards("Kh 9d 4s 7c 2h"), from: 5,
  ranges: [rangeWeights({ kind: "band", from: 0.03, to: 0.35 }), rangeWeights({ kind: "band", from: 0, to: 0.3 })],
  pot: 20, stack: 40, line: [[move("bet", 15)]], beliefs: stranger(),
};
const talk = async (patch: Partial<SpotInput>) => {
  const input = { ...base, ...patch };
  const { analysis } = await analyseSpot(input, thinker);
  return { a: analysis, e: explain(analysis, { hero: input.hero, board: input.board, beliefs: input.beliefs, unit: "BB" }) };
};
type Said = Awaited<ReturnType<typeof talk>>;
const all = (e: Said["e"]) => [e.headline, ...e.thoughts, ...Object.values(e.audit).flat()].join("\n");
const spanish = (x: number) => new Intl.NumberFormat("es", { maximumFractionDigits: 1 }).format(Math.abs(x) < 0.05 ? 0 : x);

describe("razonamiento en voz alta", () => {
  const cases: [string, Partial<SpotInput>][] = [
    ["cazar un farol", {}],
    ["farol propio", { hero: two("Jh Th"), line: [[move("check")]] }],
    ["valor", { hero: two("9c 9s"), seat: 0, line: [[]] }],
    ["con premios", { tournament: { stacks: [40, 45, 30, 5], prizes: [50, 30, 20] } }],
    ["rival que se retira", { hero: two("Jh Th"), line: [[move("check")]], beliefs: observeCount(stranger(), "fold", 20, 18, 0.45) }],
    ["línea que no existe", { pot: 6, stack: 90, line: [[move("bet", 90)]] }],
    ["alternativa sin cifra", {
      hero: two("Ts Ac"), seat: 0, board: parseCards("3d Kh 2s Kd"), from: 4, pot: 20.5, stack: 90, line: [[]],
      ranges: [rangeWeights({ kind: "band", from: 0, to: 0.1 }), rangeWeights({ kind: "band", from: 0.04, to: 0.2 })],
    }],
  ];
  it.each(cases)("%s: sin relleno ni huecos, y con la jugada elegida o el silencio explicado", async (_, patch) => {
    const { a, e } = await talk(patch);
    const text = all(e);
    expect(text).not.toMatch(/es importante|cabe (destacar|señalar)|en conclusión|recuerda que|debemos|óptim/i);
    expect(text).not.toMatch(/undefined|NaN|Infinity|null/);
    expect(text).not.toMatch(/ {2}| ,| \.|\.\./);
    expect(e.thoughts.length).toBeGreaterThanOrEqual(4);
    for (const t of e.thoughts) expect(t).toMatch(/^[A-ZÁÉÍÓÚ¿]/);
    if (a.verdict.pick === null) expect(e.headline).toMatch(/^Sin cifra/);
    else {
      const name = { check: "pasar", call: "pagar", fold: "retirarme", bet: "(apostar|ir all-in)", raise: "(subir|ir all-in)" }[a.options[a.verdict.pick].move.kind];
      expect(e.headline).toMatch(new RegExp(a.verdict.kind === "number" ? `^${name}` : `^Me inclino por ${name}`, "i"));
    }
    expect(e.audit.against).toContain(`${Math.round(100 * a.equity)} de cada 100`);
    expect(e.audit.invalidates.length).toBeGreaterThan(0);
  });
  it.each(cases)("%s: nunca se cuela una cifra que el análisis ha negado", async (_, patch) => {
    const { a, e } = await talk(patch);
    const text = all(e);
    // Ni dicha a través de otra: comparaciones, respuestas del rival y umbrales salen solo de jugadas con cifra.
    const muted = (i: number) => a.options[i].ev === null;
    if (muted(a.verdict.runnerUp) || muted(a.verdict.base)) {
      expect(a.verdict).toMatchObject({ gap: null, even: false });
      expect(text).not.toContain("margen de error");
    }
    for (const o of a.options) if (o.ev === null && o.doubt !== "huge") expect(o).toMatchObject({ responses: [], purpose: null, realization: null });
    for (const t of a.thresholds) if (t.key === "fold") expect(muted(t.to) || muted(a.verdict.base)).toBe(false);
    const known = new Set(a.options.filter((o) => o.ev !== null).map((o) => spanish(o.ev!)));
    for (const o of a.options) {
      if (o.ev !== null) continue;
      const hidden = spanish(o.raw);
      if (known.has(hidden) || hidden === "0") continue;
      expect(text, `${o.move.kind} ${o.move.to}`).not.toMatch(new RegExp(`da [+]?${hidden.replace("-", "[-−]")} BB`));
    }
    if (a.verdict.kind !== "number") expect(e.audit.value).toMatch(/^No hay cifra/);
  });
  it("cuenta el precio de pagar con los números del análisis", async () => {
    const { a, e } = await talk({});
    expect(a.needed).toBeCloseTo(15 / 50, 9);
    expect(e.thoughts.join(" ")).toContain("Pongo 15 para un bote que se queda en 50: me basta con ganar 30 de cada 100");
  });
  it("anuncia el cambio de plan solo cuando la evidencia supera el listón", async () => {
    const air = { hero: two("5c 3c"), line: [[move("check")]] };
    const cold = await talk(air);
    const hot = await talk({ ...air, beliefs: observeCount(stranger(), "fold", 40, 39, 0.45) });
    expect(all(cold.e)).not.toContain("cambio de plan");
    expect(hot.e.thoughts.join(" ")).toMatch(/Se ha retirado 39 de 40 veces ante una apuesta; lo esperable eran 18/);
    expect(hot.a.verdict.switched === "read").toBe(all(hot.e).includes("cambio de plan"));
    expect(["bet", "raise"]).toContain(hot.a.options[hot.a.verdict.pick!].move.kind);
  });
  it("con premios explica por qué necesita más", async () => {
    const { a, e } = await talk({ tournament: { stacks: [40, 45, 30, 5], prizes: [50, 30, 20] } });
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
  // Aquí se comprueba que la partida cuadra, no las cifras: basta con pocas vueltas.
  const hasty = new Thinker(() => [new LocalArm()], 60);
  const playOut = async (seed: number, hands: number) => {
    const s = new Session(seed, hasty);
    const seen: string[] = [];
    let ended = 0;
    for (let h = 0; h < hands; h++) {
      let r = await s.deal();
      while (r.options.length) {
        const { analysis } = await s.study();
        expect(analysis.options.map((o) => o.move.kind)).toEqual(r.options.map((m) => m.kind));
        analysis.options.forEach((o, i) => expect(o.move.to).toBeCloseTo(r.options[i].to, 2));
        [analysis.pot, analysis.toCall, analysis.behind].forEach((x, i) => expect(x).toBeCloseTo([r.pot, r.toCall, r.behind][i], 2));
        r = await s.play(analysis.verdict.pick ?? analysis.verdict.base);
      }
      ended++;
      expect(new Set([...r.board, ...r.hero, ...r.end!.villain]).size).toBe(r.board.length + 4);
      expect(Math.abs(r.end!.net)).toBeLessThanOrEqual(r.scenario.stack + r.scenario.pot / 2 + 1e-9);
      if (r.end!.kind === "showdown") {
        expect(r.board).toHaveLength(5);
        expect(Math.abs(r.end!.net)).toBeCloseTo(r.end!.winner === "tie" ? 0 : r.pot / 2, 4);
      }
      seen.push(JSON.stringify([r.board, r.log.map((l) => l.move.kind), r.end]));
    }
    return { s, seen, ended };
  };
  it("se juega entera, cuadra con lo estudiado y se repite con la misma semilla", async () => {
    const x = await playOut(11, 1);
    const y = await playOut(11, 1);
    expect(x.ended).toBe(1);
    expect(x.seen).toEqual(y.seen);
    expect(x.s.beliefs.seen.length).toBeGreaterThan(0);
    expect(x.s.beliefs).toEqual(y.s.beliefs);
  }, 90_000);
  it("aprende de lo que hace, no de las cartas que no habría enseñado", async () => {
    const { s, seen } = await playOut(5, 2);
    const folded = seen.filter((t) => t.includes('"kind":"fold"')).length;
    if (folded === seen.length) expect(s.beliefs.seen.every((e) => e.shown === null)).toBe(true);
    else expect(s.beliefs.seen.length).toBeGreaterThan(0);
  }, 90_000);
});
