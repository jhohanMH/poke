import { describe, expect, it } from "vitest";
import { parseCombos } from "@/gto/range-parser";
import { parseCards } from "@/shared/cards";
import { effortFor } from "@/solver/effort";
import { AVERAGE } from "@/solver/engine";
import type { Menu, Situation, Solution } from "@/solver/situation";
import { LocalArm, solve, split, type Arm, type Load, type Step } from "@/solver/solve";
import { Thinker } from "@/solver/thinker";
import { follow, judge } from "@/solver/verdict";
import { toHands } from "@/strategy/matchup";
import { comboIndex } from "@/worker/equity";
import { Solver } from "./reference-solver";

const menu = (bets: number[], raises: number[] = [], shove = 0): Menu => ({ bets, raises, maxRaises: raises.length ? 1 : 0, shove });
const arms = (n: number): Arm[] => Array.from({ length: n }, () => new LocalArm());
const situation = (board: string, a: string, b: string, pot: number, stack: number, menus: Menu[], extra: Partial<Situation> = {}): Situation => ({
  board: parseCards(board), ranges: [parseCombos(a), parseCombos(b)], pot, stack, menus: menus.map((m) => [m, m]), ...extra,
});
/** Valor medio de la situación para quien actúa primero, según la estrategia media. */
function value(s: Solution): number {
  const root = s.decisions.get(0)!;
  let [sum, all] = [0, 0];
  root.id.forEach((_, i) => {
    const w = root.reach[i] * root.against[i];
    all += w;
    root.moves.forEach((_, m) => (sum += w * root.play[m][i] * root.ev[m][i]));
  });
  return sum / all;
}
const at = (s: Solution, node: number, cards: string) => {
  const [x, y] = parseCards(cards);
  return s.decisions.get(node)!.id.indexOf(comboIndex(x, y));
};

describe("motor en WebAssembly", () => {
  it("reproduce la solución exacta del juego polarizado: faroles y pagos en su proporción", async () => {
    // Uno tiene la mejor mano o nada; el otro, solo parejas que ganan a los faroles. Sin cartas en común.
    const s = await solve(arms(1), situation("8s 8d 7h 3c 2s", "7s7d,7s7c,7d7c,QsJs,QdJd,QcJc,QhJh,Ts9s,Td9d,Tc9c,Th9h", "AA", 100, 100, [menu([1])]), { iterations: 2000 });
    const root = s.decisions.get(0)!;
    const bet = root.moves.findIndex((m) => m.kind === "bet");
    for (const h of ["7s 7d", "7s 7c", "7d 7c"]) expect(root.play[bet][at(s, 0, h)]).toBeGreaterThan(0.99);
    const bluffs = root.id.reduce((t, _, i) => t + root.play[bet][i], 0) - 3;
    // Apostando el bote, un farol por cada dos manos de valor: 1,5 combinaciones de 8.
    expect(bluffs).toBeCloseTo(1.5, 1);
    const facing = s.decisions.get(root.next[bet])!;
    const call = facing.moves.findIndex((m) => m.kind === "call");
    expect(facing.play[call].reduce((a, b) => a + b, 0) / facing.id.length).toBeCloseTo(0.5, 1);
    // Las 3 de 11 manos buenas cobran bote y media apuesta de media; los faroles, cero.
    expect(value(s)).toBeCloseTo((3 / 11) * 150, 0);
    expect(s.error).toBeLessThan(0.001);
  });

  it.each([
    ["Ks 7d 2c 4h 9s", "KQ,KJ,99,T8s,A5s,QJs,JTs", "AK,KT,A9s,JTs,44,88,QTs", 12, 40, 1500],
    ["Kh 9d 4s 7c", "KQ,KJ,99,T8s,86s,AQs,JTs", "AK,KT,A9s,65s,JTs,44,QTs", 10, 30, 400],
  ] as const)("en %s vale lo mismo que el solver en TypeScript, que es otro programa", async (board, a, b, pot, stack, iterations) => {
    const menus = Array.from({ length: 6 - board.split(" ").length }, () => menu([0.5, 1], [0.75], 1.5));
    const input = situation(board, a, b, pot, stack, menus);
    const s = await solve(arms(1), input, { iterations });
    const ts = new Solver({ board: input.board, hands: [toHands(input.ranges[0], input.board), toHands(input.ranges[1], input.board)], pot, stack, menus }).run({ iterations: 300 });
    expect(s.error).toBeLessThan(0.002);
    expect(ts.exploitability()).toBeLessThan(0.005);
    expect(Math.abs(value(s) - ts.gameValue()[0]) / pot).toBeLessThan(0.004);
  }, 30_000);

  it("un flop entero, sin muestra ni grupos, también coincide con él", async () => {
    // Rangos cortos: el otro solver recorre las 49 × 48 cartas en JavaScript.
    const [a, b] = ["KdKc,AhQh,Jh9h,8h7h,5s5c", "AdKs,ThTs,Qd9d,AcAs,6h5h"];
    const menus = [menu([0.75]), menu([0.75]), menu([0.75])];
    const input = situation("Kh 9s 4h", a, b, 10, 30, menus);
    const s = await solve(arms(2), input, { iterations: 200 });
    const ts = new Solver({
      board: input.board, hands: [toHands(input.ranges[0], input.board), toHands(input.ranges[1], input.board)], pot: 10, stack: 30, menus,
      deal: (known) => ({ cards: Array.from({ length: 52 }, (_, c) => c).filter((c) => !known.includes(c)), count: Array<number>(52 - known.length).fill(1) }),
    }).run({ iterations: 60 });
    expect(Math.abs(value(s) - ts.gameValue()[0]) / 10).toBeLessThan(0.02);
    // Con la muestra corregida y manos agrupadas, el valor apenas se mueve.
    const fast = await solve(arms(1), { ...input, rivers: 16, buckets: 64 }, { iterations: 200 });
    expect(Math.abs(value(fast) - value(s)) / 10).toBeLessThan(0.01);
  }, 60_000);

  it("repartido entre los que sea da lo mismo, bit a bit", async () => {
    // Si no, lo que comprueba el arnés con cuatro workers no sería lo que calcula un móvil con tres.
    const turn = situation("Kh 9h 4s 7c", "KQ,KJ,99,T8s,86s,AQs", "AK,KT,A9s,65s,JTs,44", 10, 30, [menu([0.66]), menu([0.66])]);
    const flop = { ...situation("Kh 9h 4s", "KQ,KJ,99,T8s,86s,AQs", "AK,KT,A9s,65s,JTs,44", 1234.5, 5000, [menu([0.66]), menu([0.66]), menu([0.66])]), rivers: 4, buckets: 16 };
    for (const [input, iterations] of [[turn, 40], [flop, 20]] as const) {
      const one = await solve(arms(1), input, { iterations });
      for (const n of [2, 3, 4, 7]) {
        const many = await solve(arms(n), input, { iterations });
        expect(many.error).toBe(one.error);
        for (const [node, d] of one.decisions) {
          const other = many.decisions.get(node)!;
          expect([other.play, other.ev, other.doubt, other.reach]).toEqual([d.play, d.ev, d.doubt, d.reach]);
        }
      }
    }
  }, 30_000);

  it("reparte según la velocidad de cada worker, y el resultado no cambia", async () => {
    class Lame extends LocalArm {
      parts: number[] = [];
      constructor(private readonly times: number) {
        super();
      }
      override async load(job: Load) {
        this.parts.push(job.to - job.from);
        return super.load(job);
      }
      override async step(step: Step) {
        const r = await super.step(step);
        // Como si todos hicieran el mismo trabajo por ms, salvo el lento.
        return { ...r, ms: 100 * this.times * this.parts.at(-1)! };
      }
    }
    const input = situation("Kh 9h 4s 7c", "KQ,KJ,99,T8s,86s,AQs", "AK,KT,A9s,65s,JTs,44", 10, 30, [menu([0.66]), menu([0.66])]);
    const one = await solve(arms(1), input, { iterations: 40 });
    const team = [new Lame(1), new Lame(4), new Lame(1)];
    const many = await solve(team, input, { iterations: 40 });
    expect(team.map((a) => a.parts[0])).toEqual([expect.closeTo(1 / 3, 9), expect.closeTo(1 / 3, 9), expect.closeTo(1 / 3, 9)]);
    // Cuatro veces más lento: un cuarto del trabajo que los otros. Y lo recuerda para la próxima.
    expect(team.map((a) => a.parts[1])).toEqual([expect.closeTo(4 / 9, 9), expect.closeTo(1 / 9, 9), expect.closeTo(4 / 9, 9)]);
    expect(team.map((a) => a.speed)).toEqual([1, 0.25, 1].map((x) => expect.closeTo(x, 9)));
    expect(many.error).toBe(one.error);
    for (const [node, d] of one.decisions) expect(many.decisions.get(node)!.ev).toEqual(d.ev);
    await solve(team, input, { iterations: 40 });
    expect(team.map((a) => a.parts.length)).toEqual([3, 3, 3]);
    expect(split(team).map(({ from, to }) => to - from)).toEqual([4 / 9, 1 / 9, 4 / 9].map((x) => expect.closeTo(x, 9)));
  });

  it("mete en el árbol el importe exacto que se apostó y respeta quién llevaba la iniciativa", async () => {
    const line = [{ kind: "check", to: 0, allIn: false }, { kind: "bet", to: 7.3, allIn: false }] as const;
    const s = await solve(arms(1), { ...situation("Kh 9h 4s 7c 2d", "KQ,99", "AK,JTs", 10, 60, [menu([0.5])]), menus: [[{ ...menu([0.5]), donks: [] }, menu([0.5])]], initiative: 1, observed: line }, { iterations: 30 });
    expect(s.decisions.get(0)!.moves.map((m) => m.kind)).toEqual(["check"]);
    const { node, path } = follow(s, line);
    expect(path.map(({ decision, move }) => decision.moves[move].to)).toEqual([0, expect.closeTo(7.3, 5)]);
    expect(s.decisions.get(node)!.player).toBe(0);
  });

  it("explica por qué no puede con una situación imposible", async () => {
    await expect(solve(arms(1), situation("Kh 9h 4s 7c 2d", "KhKs", "AK", 10, 60, [menu([0.5])]), { iterations: 5 })).rejects.toThrow(/sin manos posibles/);
  });

  it("no repite una situación que ya resolvió", async () => {
    let steps = 0;
    class Counted extends LocalArm {
      override step(...args: Parameters<LocalArm["step"]>) {
        steps++;
        return super.step(...args);
      }
    }
    const t = new Thinker(() => [new Counted()]);
    const input = situation("Kh 9h 4s 7c 2d", "KQ,99", "AK,JTs", 10, 60, [menu([0.5])]);
    const first = await t.solve(input, { iterations: 20 });
    const done = steps;
    expect(await t.solve({ ...input, ranges: [parseCombos("KQ,99"), parseCombos("AK,JTs")] }, { iterations: 20 })).toBe(first);
    expect(steps).toBe(done);
    await t.solve({ ...input, pot: 11 }, { iterations: 20 });
    expect(steps).toBeGreaterThan(done);
    expect(AVERAGE).toBe(1);
  });
});

describe("cuándo se enseña una cifra", () => {
  const spot = situation("Ks 7d 2c 4h 9s", "KQ,KJ,99,T8s,A5s,QJs,JTs,QTs,A7s", "AK,KT,A9s,JTs,44,88,QTs,A3s", 12, 90, [menu([0.75, 5], [0.75])]);
  it("la da en lo que el equilibrio juega a menudo y la niega en lo que casi nunca hace", async () => {
    const s = await solve(arms(1), spot, { iterations: 800 });
    const [x, y] = parseCards("Kd Qd");
    const j = judge(s, 0, comboIndex(x, y));
    expect(j.rival).toBeCloseTo(1, 5);
    expect(j.mine).toBeCloseTo(1, 5);
    expect(j.pot).toBe(12);
    for (const o of j.options) {
      if (o.usage < 0.1) expect(o.ev).toBeNull();
      if (o.ev !== null) expect(o.doubt).toBeNull();
      expect(o.frequency).toBeGreaterThanOrEqual(0);
    }
    expect(j.options.some((o) => o.ev !== null)).toBe(true);
    expect(j.options.reduce((t, o) => t + o.usage, 0)).toBeCloseTo(1, 4);
  });
  it("con pocas vueltas se calla más que con muchas", async () => {
    const shown = async (iterations: number) => {
      const s = await solve(arms(1), spot, { iterations });
      return [...s.decisions].reduce((t, [node, d]) => t + d.id.reduce((u, id) => u + judge(s, node, id).options.filter((o) => o.ev !== null && o.move.kind !== "fold").length, 0), 0);
    };
    expect(await shown(30)).toBeLessThan(await shown(800));
  });
  it("un cálculo cortado antes de tiempo no enseña cifras en el river, y uno entero sí", async () => {
    const effort = effortFor(spot);
    expect(effort.stress).toBe(true);
    const figures = (s: Solution) => [...s.decisions].reduce((t, [node, d]) => t + d.id.reduce((u, id) => u + judge(s, node, id).options.filter((o) => o.ev !== null && o.move.kind !== "fold").length, 0), 0);
    const whole = await solve(arms(1), spot, effort);
    const cut = await solve(arms(1), spot, { ...effort, most: 300 });
    expect([whole.cut, whole.stress, cut.cut]).toEqual([false, true, true]);
    expect(figures(whole)).toBeGreaterThan(100);
    expect(figures(cut)).toBe(0);
  });
  it("calla la cifra que no aguanta un cambio pequeño en los rangos", async () => {
    const s = await solve(arms(1), spot, { iterations: 800 });
    const [node, d] = [...s.decisions][0];
    const h = d.id.findIndex((id) => judge(s, node, id).options.some((o) => o.ev !== null));
    const m = judge(s, node, d.id[h]).options.findIndex((o) => o.ev !== null);
    d.sway[m][h] = 1;
    expect(judge(s, node, d.id[h]).options[m]).toMatchObject({ ev: null, doubt: "fragile" });
  });
  it("antes del river, se calla si a un rango le quedan pocas manos", async () => {
    const turn = situation("Ks 7d 2c 4h", "QQ+,AKs", "22+,A2s+,KTs+,QTs+,ATo+,KJo+", 30, 60, [menu([0.75]), menu([0.75])]);
    const s = await solve(arms(1), turn, { iterations: 30 });
    for (const [node, d] of s.decisions) for (const o of judge(s, node, d.id[0]).options) if (o.move.kind !== "fold") expect(o.doubt).toBe("narrow");
  });
  it("retirarse vale cero y no necesita cálculo", async () => {
    const s = await solve(arms(1), { ...spot, observed: [{ kind: "bet", to: 9, allIn: false }] }, { iterations: 200 });
    const { node } = follow(s, [{ kind: "bet", to: 9, allIn: false }]);
    const d = s.decisions.get(node)!;
    const fold = judge(s, node, d.id[0]).options.find((o) => o.move.kind === "fold")!;
    expect([fold.ev, fold.doubt]).toEqual([0, null]);
  });
});
