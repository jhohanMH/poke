import { beforeEach, describe, expect, it } from "vitest";
import { CLASS_NAMES, handClass } from "@/gto/hand-index";
import { askFor, judgePreflop, preflopPlayed, tableFor, tableOf, tableRanges, tableSeat } from "@/gto/preflop-video";
import { solvePreflop } from "@/gto/preflop-solver";
import { shareOf, spotKey, type PreflopAct, type PreflopMove, type PreflopSpot, type PreflopTable } from "@/gto/preflop-tables";
import { closestOption, judged, ledBy, spotOf, type Judged, type SpotKind } from "@/leaks/record";
import { habitText, reportOf, SESSION_GAP } from "@/leaks/report";
import { forget, judgedList, note } from "@/leaks/store";
import { parseCards } from "@/shared/cards";
import type { Analysis } from "@/strategy/analyse-spot";
import type { Move } from "@/strategy/betting";
import type { TableAction, TableHand } from "@/vision/table-line";

const move = (kind: Move["kind"], to = 0): Move => ({ kind, to, allIn: false });
const analysis = (evs: [Move, number | null][], extra: Partial<Analysis> = {}) => {
  const options = evs.map(([m, ev]) => ({ move: m, ev }));
  const base = options.reduce((b, o, i) => ((o.ev ?? -Infinity) > (options[b].ev ?? -Infinity) ? i : b), 0);
  return { options, verdict: { kind: "number", base }, pot: 10, margin: 0.2, street: 4, toCall: 0, readings: [], ...extra } as unknown as Analysis;
};
let n = 0;
const entry = (spot: SpotKind, lost: number | null, at: number, did: Judged["did"] = "call", best: Judged["best"] = "fold"): Judged => ({ id: `x${n++}`, at, source: "rival", spot, lost, did, best, hand: [0, 1], board: [] });

describe("anotar una decisión", () => {
  it("solo cuenta como error lo que pasa del 3 % del bote, y sin cifra no cuenta", () => {
    const a = analysis([[move("check"), 0.86], [move("bet", 3), 1.15], [move("bet", 8), 0.84]]);
    const info = { source: "rival" as const, hand: [0, 1], board: [], initiative: true };
    expect(judged(a, 0, info)).toMatchObject({ lost: 0, did: "check", best: "bet", spot: "turn-lead" });
    expect(judged(a, 2, info).lost).toBeCloseTo(0.31, 9);
    expect(judged(analysis([[move("check"), 1], [move("bet", 3), null]]), 1, info).lost).toBeNull();
  });
  it("distingue iniciativa, apuesta y resubida", () => {
    const facing = analysis([[move("fold"), 0]], { toCall: 5 });
    const mine = { street: 4, mine: true, move: move("bet", 3) } as Analysis["readings"][number];
    expect(spotOf(facing, true)).toBe("turn-bet");
    expect(spotOf({ ...facing, readings: [mine] }, true)).toBe("turn-raise");
    expect(spotOf({ ...facing, toCall: 0, street: 5 }, false)).toBe("river-follow");
    // Lleva la iniciativa quien apostó en la calle anterior; si se pasó, nadie.
    const flop = (own: boolean, m: Move) => ({ street: 3, mine: own, move: m }) as Analysis["readings"][number];
    expect(ledBy({ street: 4, readings: [flop(true, move("bet", 2)), flop(false, move("call", 2))] }, 1, 0)).toBe(true);
    expect(ledBy({ street: 4, readings: [flop(true, move("check")), flop(false, move("check"))] }, 1, 1)).toBe(false);
    expect(ledBy({ street: 3, readings: [] }, 1, 1)).toBe(true);
  });
  it("compara con el tamaño estudiado más parecido", () => {
    const { options } = analysis([[move("check"), 0], [move("bet", 3), 0], [move("bet", 8), 0]]);
    expect(closestOption(options, move("bet", 5))).toBe(1);
    expect(closestOption(options, move("bet", 6))).toBe(2);
    expect(closestOption(options, move("raise", 6))).toBeNull();
  });
});

describe("informe de fugas", () => {
  const hour = 3_600_000;
  it("ordena por ciegas perdidas y no por número de errores", () => {
    const list = [entry("river-bet", 5, 0), entry("turn-lead", 1, 1, "check", "bet"), entry("turn-lead", 1, 2, "check", "bet"), entry("turn-lead", 1, 3, "bet", "check"), entry("flop-bet", 0, 4), entry("flop-bet", null, 5)];
    const r = reportOf(list, 5);
    expect(r.leaks.map((l) => [l.spot, l.lost, l.mistakes, l.decisions])).toEqual([["river-bet", 5, 1, 1], ["turn-lead", 3, 3, 3]]);
    expect([r.decisions, r.unsure, r.mistakes, r.lost]).toEqual([5, 1, 4, 8]);
    expect(r.leaks[1].habit).toEqual({ did: "check", best: "bet", times: 2 });
    expect(habitText(r.leaks[1])).toBe("En 2 de 3 errores pasas cuando tocaba apostar.");
    expect(habitText(r.leaks[0])).toMatch(/^Un solo error: pagas cuando tocaba retirarte\./);
  });
  it("parte por sesiones y mira solo las últimas", () => {
    const list = [entry("river-bet", 9, 0), entry("flop-bet", 2, SESSION_GAP + hour), entry("flop-bet", 1, SESSION_GAP + 2 * hour), entry("turn-bet", 4, 9 * SESSION_GAP)];
    expect(reportOf(list, 1).leaks.map((l) => l.spot)).toEqual(["turn-bet"]);
    expect(reportOf(list, 2).leaks.map((l) => l.spot)).toEqual(["turn-bet", "flop-bet"]);
    expect(reportOf(list, 99).sessions.map((s) => [s.decisions, s.lost])).toEqual([[1, 9], [2, 3], [1, 4]]);
  });
});

describe("registro", () => {
  beforeEach(forget);
  it("la misma decisión analizada dos veces cuenta una, con su fecha original", () => {
    note({ ...entry("flop-bet", 1, 100), id: "a" });
    note({ ...entry("flop-bet", 2, 999), id: "a" }, { ...entry("flop-bet", 3, 50), id: "b" });
    expect(judgedList().map((d) => [d.id, d.at, d.lost])).toEqual([["b", 50, 3], ["a", 100, 2]]);
  });
});

/** Mesa de seis: botón en 3, ciegas en 4 y 5, y yo en 0 (el primero en hablar). */
const act = (seat: number, kind: TableAction["kind"], to: number, allIn = false): TableAction => ({ street: 0, seat, kind, to, allIn, time: 0, inferred: false });
const table6 = (actions: TableAction[], extra: Partial<TableHand> = {}): TableHand => ({
  dealer: 3, ante: 25, blind: 200, players: [[4, 1], [5, 2], [0, 3], [1, 4], [2, 5], [3, 0]].map(([seat, place]) => ({ seat, place, stack: 8000 })),
  actions, streets: [], shown: [], winners: [], problems: [], ...extra,
});
const spot = (player: number, moves: PreflopMove[], ev: number[]): PreflopSpot => ({ player, moves, play: moves.map((_, m) => new Float32Array(169).fill(m === 1 ? 1 : 0)), ev: ev.map((x) => new Float32Array(169).fill(x)) });
const raise: PreflopAct = { player: 2, kind: "raise" };
const tiny: PreflopTable = {
  id: "x", format: "torneo", players: 8, stack: 40, ante: 0.125, open: 2.1, gain: 0, shares: new Map(),
  spots: new Map([
    [spotKey(2, []), spot(2, [{ kind: "fold", to: 0 }, { kind: "raise", to: 2.1 }], [0, 0.5])],
    [spotKey(5, [raise]), spot(5, [{ kind: "fold", to: 0 }, { kind: "call", to: 2.1 }, { kind: "raise", to: 6.3 }], [0, 0.8, 0.75])],
  ]),
};

describe("preflop de una grabación", () => {
  it("cuenta los puestos desde el botón, como las tablas de ocho", () => {
    const t = table6([]);
    expect([4, 5, 0, 1, 2, 3].map((s) => tableSeat(t, s))).toEqual([6, 7, 2, 3, 4, 5]);
  });
  it("traduce lo que pasó y lo compara con la tabla", () => {
    const hand = parseCards("Ah Jd") as [number, number];
    expect(CLASS_NAMES[handClass(...hand)]).toBe("AJo");
    const [open] = preflopPlayed(table6([act(0, "raise", 440)]));
    expect(open).toMatchObject({ seat: 2, line: [], did: "raise", to: 2.2 });
    expect(judgePreflop(tiny, open, hand, 0.15)).toMatchObject({ spot: "pre-open", lost: 0, did: "raise", best: "raise", detail: { did: 1, best: 1, played: { kind: "raise", to: 2.2 } } });
    const [fold] = preflopPlayed(table6([act(0, "fold", 0)]));
    expect(judgePreflop(tiny, fold, hand, 0.15)).toMatchObject({ spot: "pre-open", lost: 0.5, did: "fold", best: "raise", detail: { did: 0, best: 1 } });
  });
  it("no pone cifra si los tamaños o la línea no son los de la tabla", () => {
    const hand = parseCards("Ah Jd") as [number, number];
    // Aquí soy el botón: el asiento 0 pasa a ser el 3 de la mesa.
    const seats = table6([]).players.map((p) => ({ ...p, seat: ({ 0: 9, 3: 0 } as Record<number, number>)[p.seat] ?? p.seat }));
    const from = (to: number) => preflopPlayed(table6([act(9, "raise", to), act(0, "call", to)], { players: seats }))[0];
    expect(judgePreflop(tiny, from(420), hand, 0.15)).toMatchObject({ spot: "pre-cold", lost: 0, did: "call", best: "call", detail: { toCall: 2.1 } });
    const far = judgePreflop(tiny, from(800), hand, 0.15);
    expect([far.lost, far.detail]).toEqual([null, undefined]);
  });
  it("elige la tabla por formato y stack efectivo, y avisa si ninguna sirve", () => {
    expect(tableFor(table6([]))).toBe("torneo-40");
    expect(tableFor(table6([], { players: table6([]).players.map((p) => ({ ...p, stack: 90_000 })) }))).toBeNull();
    expect(tableFor(table6([], { players: table6([]).players.slice(0, 3) }))).toBeNull();
  });
  it("un all-in más grande que mi stack son mis fichas", () => {
    const [p] = preflopPlayed(table6([act(1, "raise", 60_000, true), act(0, "fold", 0)]));
    expect(p).toMatchObject({ line: [{ player: 3, kind: "allin" }], sizes: [40] });
  });
  it("prepara la mesa de verdad cuando ninguna tabla se parece, y la descarta si alguien entró pagando", () => {
    const big = table6([act(0, "raise", 1000), act(3, "call", 1000)], { players: table6([]).players.map((p) => ({ ...p, stack: p.seat === 0 ? 5000 : 8000 })) });
    // Del primero en hablar a la ciega grande, con el ante y la ciega que ya habían puesto.
    expect(askFor(big)).toEqual({ stacks: [25.125, 40.125, 40.125, 40.125, 40.625, 41.125], ante: 0.125, open: 5 });
    expect(askFor(table6([act(0, "call", 200), act(3, "raise", 1000)]))).toBeNull();
    expect(askFor(table6([act(0, "raise", 2000)]))).toBeNull();
  });
  it("resuelve a medida solo si hace falta", async () => {
    const asks: unknown[] = [];
    const solve = async (ask: Parameters<typeof solvePreflop>[0]) => (asks.push(ask), { ...tiny, id: "mesa" });
    expect(await tableOf(table6([act(0, "raise", 420)]), async () => tiny, solve)).toMatchObject({ custom: false });
    expect(asks).toHaveLength(0);
    expect(await tableOf(table6([act(0, "raise", 1000)]), async () => tiny, solve)).toMatchObject({ custom: true });
    expect(asks).toHaveLength(1);
    expect(await tableOf(table6([act(0, "call", 200)]), async () => tiny, solve)).toMatchObject({ custom: false });
  });
  it("contra una subida grande se paga con menos manos que contra una pequeña", async () => {
    const players = table6([]).players.map((p) => ({ ...p, stack: 10_000 }));
    // Sube el primero y pago yo, que ahora soy la ciega grande.
    const seats = players.map((p) => ({ ...p, seat: ({ 0: 5, 5: 0 } as Record<number, number>)[p.seat] ?? p.seat }));
    const range = async (to: number) => {
      const t = table6([act(5, "raise", to), act(0, "call", to)], { players: seats });
      const table = await solvePreflop(askFor(t)!);
      const r = tableRanges(table, t, [0, 5])!;
      expect(r.map((x) => x.kind === "table" && x.name)).toEqual(["Ciega grande, mesa resuelta a medida", "LJ, mesa resuelta a medida"]);
      return shareOf(Float32Array.from((r[0] as { weights: ArrayLike<number> }).weights));
    };
    expect(await range(1000)).toBeLessThan(0.5 * (await range(500)));
  }, 60_000);
  it("lleva a los dos al flop con los rangos de la tabla", () => {
    const r = tableRanges(tiny, table6([act(0, "raise", 420), act(1, "fold", 0), act(3, "call", 420)]), [0, 3]);
    expect(r?.map((x) => x.kind === "table" && x.name)).toEqual(["LJ, tabla de torneo a 40", "Botón, tabla de torneo a 40"]);
    expect(tableRanges(tiny, table6([act(1, "raise", 420), act(3, "call", 420)]), [1, 3])).toBeNull();
  });
});
