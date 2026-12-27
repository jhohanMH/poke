import { describe, expect, it } from "vitest";
import { parseCombos } from "@/gto/range-parser";
import { parseCards, type Card } from "@/shared/cards";
import { effortFor, situationFor } from "@/solver/effort";
import { Aborted, LocalArm } from "@/solver/solve";
import { thin } from "@/solver/thin";
import { Thinker } from "@/solver/thinker";
import { judge, TOLERANCE } from "@/solver/verdict";
import { closings, planFrom, type PlanStep } from "@/strategy/plan";
import { readLine } from "@/strategy/read-line";
import { stranger } from "@/strategy/tendencies";
import { COMBO_A, COMBO_B, comboIndex } from "@/worker/equity";

const combo = (text: string) => {
  const [a, b] = parseCards(text);
  return comboIndex(a, b);
};
const sum = (x: ArrayLike<number>) => Array.from(x).reduce((s, v) => s + v, 0);
const wide = parseCombos("22+,A2+,K5+,Q8+,J8+,T8+,97s+,87s,76s,65s,54s");
const open = () => [new LocalArm()];

describe("manos agrupadas para el veredicto rápido", () => {
  const board = parseCards("Kd 8c 3s");
  const hero = combo("As 9h");
  const { ranges, reps } = thin({ board, ranges: [wide, wide] }, 1, hero);
  it("conserva el peso de cada rango y deja mi mano aparte", () => {
    const free = (c: number, dead: readonly Card[]) => !dead.includes(COMBO_A[c]) && !dead.includes(COMBO_B[c]);
    expect(sum(ranges[1])).toBeCloseTo(sum(wide.filter((_, c) => free(c, board))), 6);
    // Las del rival que usan mis cartas no pueden darse: no cuentan ni antes de agrupar.
    expect(sum(ranges[0])).toBeCloseTo(sum(wide.filter((_, c) => free(c, [...board, ...parseCards("As 9h")]))), 6);
    expect(ranges[1][hero]).toBe(1);
    expect(reps[1].filter((r) => r === hero)).toHaveLength(1);
  });
  it("en una mesa arcoíris queda una por valores, y otra si aún puede ligar color", () => {
    const n = ranges[0].filter((w) => w > 0).length;
    expect(n).toBeLessThan(sum(wide) / 3);
    expect(reps[0][combo("Ad 7h")]).toBe(reps[0][combo("Ac 7d")]);
    expect(reps[0][combo("Ah 7h")]).not.toBe(reps[0][combo("Ad 7d")]);
    expect(reps[0][combo("As 7s")]).toBe(-1);
  });
  it("separa proyectos de color, también con una sola carta si ya hay tres en la mesa", () => {
    const two = thin({ board: parseCards("Kd 8d 3s"), ranges: [wide, wide] }, 0, hero).reps[1];
    expect(two[combo("Ad 7d")]).not.toBe(two[combo("Ac 7c")]);
    expect(two[combo("Ad 7h")]).toBe(two[combo("Ac 7h")]);
    const three = thin({ board: parseCards("Kd 8d 3d"), ranges: [wide, wide] }, 0, hero).reps[1];
    expect(three[combo("Ad 7h")]).not.toBe(three[combo("Ac 7h")]);
    expect(three[combo("Ac 7d")]).not.toBe(three[combo("Ad 7c")]);
  });
  it("en el turn elige lo mismo, o algo que vale lo mismo, que la solución con todas las manos", async () => {
    const thinker = new Thinker(open);
    const base = { board: parseCards("Kd 8c 3s 2h"), ranges: [parseCombos("22+,A2s+,K9s+,QTs+,J9s+,T9s,98s,ATo+,KTo+"), parseCombos("22+,A2s+,K8s+,Q9s+,J9s+,T8s+,97s+,87s,A8o+,KTo+,QJo")] as const, pot: 8, stack: 30, observed: [{ kind: "check" as const, to: 0, allIn: false }], initiative: 1 as const };
    const full = situationFor(base);
    const exact = await thinker.solve(full, { ...effortFor(full), stress: false });
    const quick = situationFor({ ...base, pace: "rough" });
    for (const cards of ["As Kh", "Jh Th", "8s 8h", "Ac 5c"]) {
      const id = combo(cards);
      const s = await thinker.solve(quick, { ...effortFor(quick, "rough"), thin: { seat: 1, hero: id } });
      const [mine, best] = [judge(s, s.decisions.get(0)!.next[0], id), judge(exact, exact.decisions.get(0)!.next[0], id)];
      expect(mine.options.every((o) => o.move.kind === "fold" || (o.ev === null && o.doubt === "early"))).toBe(true);
      expect(best.options[best.pick].raw - best.options[mine.pick].raw, cards).toBeLessThan(TOLERANCE * best.pot);
    }
  }, 60_000);
});

describe("pensador", () => {
  const small = situationFor({ board: parseCards("Ks 7d 2c 4h"), ranges: [parseCombos("KQ,KJ,99,T8s,A5s"), parseCombos("AK,KT,A9s,JTs,44")], pot: 10, stack: 30, observed: [], initiative: 1 });
  it("deja a medias lo que ya no hace falta y conserva lo resuelto", async () => {
    const thinker = new Thinker(open);
    const done = await thinker.solve(small, { iterations: 20 });
    const slow = thinker.solve({ ...small, pot: 11 }, { iterations: 5000 });
    thinker.abort();
    await expect(slow).rejects.toBeInstanceOf(Aborted);
    expect(await thinker.solve(small, { iterations: 20 })).toBe(done);
  });
  it("relee la calle con la solución que ya tiene si recoge esa línea", async () => {
    const thinker = new Thinker(open);
    const done = await thinker.solve(small, { iterations: 20 });
    const bet = done.decisions.get(0)!.moves.find((m) => m.kind === "check")!;
    expect(thinker.recall(small, [bet], 0)).toBe(done);
    expect(thinker.recall(small, [{ kind: "bet", to: 3.21, allIn: false }], 0)).toBeNull();
    expect(thinker.recall({ ...small, pot: 12 }, [bet], 0)).toBeNull();
  });
});

describe("plan de la calle en vivo", () => {
  const hero = parseCards("Ah Kd") as [number, number];
  const spot = {
    hero, board: parseCards("Kc 8d 3s 2h"), from: 4 as const, pot: 6, stack: 30, initiative: 1 as const, beliefs: stranger(),
    ranges: [parseCombos("22+,A2s+,K9s+,QTs+,J9s+,T9s,98s,ATo+,KTo+"), parseCombos("22+,A2s+,K8s+,Q9s+,J9s+,T8s+,97s+,87s,A8o+,KTo+,QJo")] as const,
  };
  const check = { kind: "check" as const, to: 0, allIn: false };
  it("si hablo después, dice qué hago si pasa y qué hago con cada apuesta suya", async () => {
    const set = parseCards("8s 8h") as [number, number];
    const { solution, stack } = await readLine({ ...spot, hero: set, seat: 1, line: [[check]] }, new Thinker(open, 150));
    const plan = planFrom(solution, 1, set);
    expect(plan[0].after?.kind).toBe("check");
    expect(plan[0].move.kind).toBe("bet");
    // Tras mi apuesta, lo que haría si sube; y también si es él quien apuesta de salida.
    expect(plan[0].then.every((s) => s.after?.kind === "raise")).toBe(true);
    const ends = closings(solution, stack);
    expect(ends.some((c) => c.line.every((m) => m.kind === "check"))).toBe(true);
    expect(ends.reduce((s, c) => s + c.share, 0)).toBeLessThanOrEqual(1);
    for (const c of ends) expect(c.put).toBeLessThan(stack);
  }, 60_000);
  it("mantiene lo que dijo primero si vale lo mismo, y avisa si cambia", async () => {
    const { solution } = await readLine({ ...spot, seat: 1, line: [[check]] }, new Thinker(open, 150));
    const [now] = planFrom(solution, 1, hero);
    const said = (move: PlanStep["move"]): PlanStep[] => [{ ...now, move, then: [] }];
    expect(planFrom(solution, 1, hero, said(now.move))[0]).toMatchObject({ move: now.move, changed: false });
    const j = judge(solution, solution.decisions.get(0)!.next[0], comboIndex(hero[0], hero[1]));
    for (const o of j.options) {
      const [again] = planFrom(solution, 1, hero, said(o.move));
      const close = j.options[j.pick].raw - o.raw < TOLERANCE * j.pot;
      expect(again.move).toEqual(close ? o.move : now.move);
      expect(again.changed).toBe(!close);
    }
  }, 60_000);
});
