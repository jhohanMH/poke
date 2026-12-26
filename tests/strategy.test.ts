import { describe, expect, it } from "vitest";
import { parseCombos } from "@/gto/range-parser";
import { cardName, parseCards } from "@/shared/cards";
import { buildStreet, follow } from "@/strategy/betting";
import { addShowdown, compatible, makeShowdown, Runouts, strengths, toHands, twins, type Hands } from "@/strategy/matchup";
import { Solver, type DecisionNode, type Policy } from "./reference-solver";
import { computeEquity } from "@/worker/equity";
import { evaluate7 } from "@/worker/evaluator";

const hand = (h: Hands, i: number) => cardName(h.b[i]) + cardName(h.a[i]);

describe("rango contra rango", () => {
  const board = parseCards("Kh Qd 9h Jc 2s");
  const mine = toHands(parseCombos("AA,KK,AKs,QJ:0.5,T9s,87s:0.25,AhKh"), board);
  const his = toHands(parseCombos("KK:0.3,99,AT,KQ,JTs:0.7,A5s,65s"), board);

  it("evalúa igual que el motor y descarta lo que ya está en la mesa", () => {
    const v = strengths(board, mine);
    for (let i = 0; i < mine.n; i++) expect(v[i]).toBe(evaluate7(mine.a[i], mine.b[i], board[0], board[1], board[2], board[3], board[4]));
    expect(toHands(parseCombos("KhKs,AdKd"), board).n).toBe(1);
  });

  it("el barrido coincide con comparar todas las parejas", () => {
    const reach = Float64Array.from(his.w, (w, i) => w * (0.2 + (i % 7) / 7));
    const out = new Float64Array(mine.n);
    const pair = [mine, his] as const;
    addShowdown(makeShowdown(board, pair), 0, twins(mine, his), reach, 7, 1, -3, out);
    const [v, w] = [strengths(board, mine), strengths(board, his)];
    const mass = compatible(mine, his, twins(mine, his), reach);
    for (let i = 0; i < mine.n; i++) {
      let want = 0;
      let total = 0;
      for (let j = 0; j < his.n; j++) {
        if ([his.a[j], his.b[j]].some((c) => c === mine.a[i] || c === mine.b[i])) continue;
        want += reach[j] * (v[i] > w[j] ? 7 : v[i] === w[j] ? 1 : -3);
        total += reach[j];
      }
      expect(out[i], hand(mine, i)).toBeCloseTo(want, 9);
      expect(mass[i]).toBeCloseTo(total, 9);
    }
  });

  it.each(["Kh Qd 9h", "Kh Qd 9h Jc"])("la equity en %s coincide con la enumeración del motor", (text) => {
    const cards = parseCards(text);
    const villain = parseCombos("KK:0.3,99,AT,KQ,JTs:0.7");
    const pair = [toHands(parseCombos("AsAd,KsTs,8d7d"), cards), toHands(villain, cards)] as const;
    const eq = new Runouts(cards, pair).equity(0, pair[1].w);
    for (let i = 0; i < pair[0].n; i++) {
      const exact = computeEquity({ hero: [pair[0].a[i], pair[0].b[i]], board: cards, villains: [villain] });
      expect(eq[i], hand(pair[0], i)).toBeCloseTo(exact.equity, 6);
    }
  });
});

describe("árbol de apuestas", () => {
  const menu = { bets: [0.5, 1], raises: [0.5], maxRaises: 1, shove: 0 };
  it("respeta stack, subida mínima y número de subidas", () => {
    const root = buildStreet(10, 100, menu);
    expect(root.type === "turn" && root.moves.map((m) => `${m.kind} ${m.to}`)).toEqual(["check 0", "bet 5", "bet 10"]);
    const { node } = follow(root, [{ kind: "bet", to: 5, allIn: false }]);
    // Bote 15, pagar 5: la subida de medio bote son 5 + 0,5 × 20.
    expect(node.moves.map((m) => `${m.kind} ${m.to}`)).toEqual(["fold 0", "call 5", "raise 15"]);
    expect(follow(root, [{ kind: "bet", to: 5, allIn: false }, { kind: "raise", to: 15, allIn: false }]).node.moves.map((m) => m.kind)).toEqual(["fold", "call"]);
  });
  it("con poco detrás la apuesta es all-in", () => {
    const root = buildStreet(10, 12, menu);
    expect(root.type === "turn" && root.moves.at(-1)).toEqual({ kind: "bet", to: 12, allIn: true });
  });
  it("incluye los tamaños observados y el menú ampliado donde toca decidir", () => {
    const observed = [{ kind: "check", to: 0, allIn: false }, { kind: "bet", to: 7.3, allIn: false }] as const;
    const root = buildStreet(10, 100, menu, { observed, focus: { ...menu, raises: [0.5, 1] } });
    const { node, steps } = follow(root, observed);
    expect(steps).toEqual([0, 2]);
    expect(node.player).toBe(0);
    expect(node.moves.filter((m) => m.kind === "raise")).toHaveLength(2);
    expect(() => follow(root, [{ kind: "call", to: 0, allIn: false }])).toThrow(/imposible/);
  });
});

describe("solver local", () => {
  // Uno tiene la mejor mano o nada; el otro, solo parejas que ganan a los faroles. Sin cartas en común.
  const board = parseCards("8s 8d 7h 3c 2s");
  const polar = toHands(parseCombos("7s7d,7s7c,7d7c,QsJs,QdJd,QcJc,QhJh,Ts9s,Td9d,Tc9c,Th9h"), board);
  const catchers = toHands(parseCombos("AA"), board);
  const at = (h: Hands, ...names: string[]) => Array.from({ length: h.n }, (_, i) => i).filter((i) => names.includes(cardName(h.a[i]) + cardName(h.b[i])));

  it("reproduce la solución exacta del juego polarizado: faroles y pagos en su proporción", () => {
    const only = { bets: [], raises: [], maxRaises: 0, shove: 1 };
    const s = new Solver({ board, hands: [polar, catchers], pot: 100, stack: 100, menus: [only] }).run({ iterations: 4000 });
    const n = polar.n;
    const bet = (i: number) => s.root.total[n + i] / (s.root.total[i] + s.root.total[n + i]);
    const value = at(polar, "7d7s", "7c7s", "7c7d");
    const bluffs = Array.from({ length: n }, (_, i) => i).filter((i) => !value.includes(i));
    expect(value).toHaveLength(3);
    for (const i of value) expect(bet(i)).toBeGreaterThan(0.99);
    // Apostando el bote, un farol por cada dos manos de valor: 1,5 combinaciones de 8.
    expect(bluffs.reduce((sum, i) => sum + bet(i), 0)).toBeCloseTo(1.5, 1);
    const facing = s.root.next[1] as DecisionNode;
    const call = (i: number) => facing.total[catchers.n + i] / (facing.total[i] + facing.total[catchers.n + i]);
    const calls = Array.from({ length: catchers.n }, (_, i) => call(i));
    expect(calls.reduce((a, b) => a + b, 0) / calls.length).toBeCloseTo(0.5, 1);
    // Valor: las 3 de 11 manos buenas cobran bote y media apuesta de media; los faroles, cero.
    expect(s.gameValue()[0]).toBeCloseTo((3 / 11) * 150, 0);
    expect(s.exploitability()).toBeLessThan(0.003);
  });

  it("en el turn converge, y los dos valores suman el bote", () => {
    const cards = parseCards("Kh 9d 4s 7c");
    const hands = [toHands(parseCombos("KQ,KJ,99,T8s,86s,AQs"), cards), toHands(parseCombos("AK,KT,A9s,65s,JTs,44"), cards)] as const;
    const menus = [{ bets: [0.66], raises: [], maxRaises: 1, shove: 2 }, { bets: [0.66], raises: [], maxRaises: 1, shove: 2 }];
    const s = new Solver({ board: cards, hands, pot: 10, stack: 30, menus });
    s.run({ iterations: 10 });
    const early = s.exploitability();
    s.run({ iterations: 90 });
    expect(s.exploitability()).toBeLessThan(early / 4);
    expect(s.exploitability()).toBeLessThan(0.01);
    const [x, y] = s.gameValue();
    expect(x + y).toBeCloseTo(10, 9);
    expect(x).toBeGreaterThan(0);
  });

  it("un all-in en el turn vale lo mismo que la enumeración exacta", () => {
    const cards = parseCards("Kh 9d 4s 7c");
    const hands = [toHands(parseCombos("AsKs"), cards), toHands(parseCombos("99,T8s,JTs"), cards)] as const;
    const none = { bets: [], raises: [], maxRaises: 0, shove: 9 };
    const s = new Solver({ board: cards, hands, pot: 10, stack: 20, menus: [none, none] });
    const always: Policy = (node, _r, out) => {
      // Apuesta todo y siempre paga.
      node.moves.forEach((m, k) => out[k].fill(m.kind === "bet" || m.kind === "call" ? 1 : 0));
    };
    const out = new Float64Array(20);
    s.value(s.root, 0, hands[1].w, always, always, out);
    const { equity } = computeEquity({ hero: parseCards("As Ks") as [number, number], board: cards, villains: [parseCombos("99,T8s,JTs")] });
    const mass = compatible(hands[0], hands[1], s.twin[0], hands[1].w)[0];
    expect(out[0] / mass).toBeCloseTo(equity * 50 - 20, 5);
    s.value(s.root, 1, hands[0].w, always, always, out);
    const flush = computeEquity({ hero: [hands[1].a[0], hands[1].b[0]], board: cards, villains: [parseCombos("AsKs")] });
    expect(out[0]).toBeCloseTo(flush.equity * 50 - 20, 5);
  });
});
