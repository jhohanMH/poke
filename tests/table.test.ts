import { describe, expect, it } from "vitest";
import { CLASS_NAMES } from "@/gto/hand-index";
import { pushFold } from "@/gto/preflop-ranges";
import { outcomes, playedShare, preflopEquity, solveTable } from "@/gto/table-push-fold";

describe("all-in o fold con posiciones", () => {
  it("la equity preflop guardada es la conocida", () => {
    const at = (n: string) => CLASS_NAMES.indexOf(n);
    expect(preflopEquity(at("AA"), at("KK"))).toBeCloseTo(0.82, 2);
    expect(preflopEquity(at("AKs"), at("QQ"))).toBeCloseTo(0.46, 2);
    expect(preflopEquity(at("72o"), at("AA")) + preflopEquity(at("AA"), at("72o"))).toBeCloseTo(1, 9);
  });
  it("las fichas no aparecen ni desaparecen", () => {
    const input = { stacks: [12, 7, 3, 20], ante: 0.125 };
    const total = 42;
    const { steal, showdown } = outcomes(input);
    const sum = (x: number[]) => x.reduce((s, v) => s + v, 0);
    for (let i = 0; i < 4; i++) expect(sum(steal(i))).toBeCloseTo(total, 9);
    for (const w of [0, 2]) expect(sum(showdown(0, 2, w))).toBeCloseTo(total, 9);
    // Quien tiene 3 solo puede doblar lo suyo, más los antes y las ciegas de los demás.
    expect(showdown(0, 2, 2)[2]).toBeCloseTo(2 * 2.875 + 0.5 + 1, 9);
    expect(showdown(0, 2, 0)[2]).toBe(0);
  });
  it.each([5, 10, 20])("mano a mano con %d ciegas reproduce la solución ya contrastada", (stack) => {
    const known = pushFold(stack)!;
    const got = solveTable({ stacks: [stack, stack], ante: 0 }, { iterations: 200 });
    expect(playedShare(got.push[0]!)).toBeCloseTo(playedShare(known.push), 2);
    expect(playedShare(got.call[1][0]!)).toBeCloseTo(playedShare(known.call), 2);
    expect(got.gain).toBeLessThan(2e-4);
  });
  it("cuanto más tarde se habla, con más manos se empuja, y el ante lo ensancha todo", () => {
    const share = (ante: number) => solveTable({ stacks: Array<number>(6).fill(10), ante }, { iterations: 150 }).push.slice(0, 5).map((p) => playedShare(p!));
    const [plain, extra] = [share(0), share(0.125)];
    for (let i = 1; i < 5; i++) expect(plain[i]).toBeGreaterThan(plain[i - 1]);
    plain.forEach((x, i) => expect(extra[i]).toBeGreaterThan(x));
  });
  it("en la burbuja se paga con menos manos, y con un solo premio no cambia nada", () => {
    const stacks = [10, 10, 10, 10];
    const call = (prizes?: number[]) => playedShare(solveTable({ stacks, ante: 0, prizes }, { iterations: 200 }).call[3][2]!);
    expect(call([50, 30, 20])).toBeLessThan(call() / 2);
    expect(call([100])).toBeCloseTo(call(), 2);
  });
});
