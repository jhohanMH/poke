import { describe, expect, it } from "vitest";
import { CLASS_NAMES } from "@/gto/hand-index";
import { loadPreflop, nearest, PREFLOP } from "@/gto/preflop-data";
import { solvePreflop } from "@/gto/preflop-solver";
import { arrive, bestMove, rangeAfter, seatName, shareOf, spotKey, trusted, type PreflopAct, type PreflopTable } from "@/gto/preflop-tables";
import { lineText, linesFor } from "@/components/preflop/TableView";

const at = (name: string) => CLASS_NAMES.indexOf(name);
const act = (player: number, kind: PreflopAct["kind"]): PreflopAct => ({ player, kind });
/** Parte de las manos que hacen algo distinto de retirarse. */
const enters = (t: PreflopTable, player: number, line: PreflopAct[] = []) => {
  const s = t.spots.get(spotKey(player, line))!;
  return 1 - shareOf(s.play[s.moves.findIndex((m) => m.kind === "fold")]);
};

describe.each(PREFLOP.map((t) => [t.id] as const))("tabla %s", (id) => {
  it("está completa: abrir, responder a cada subida, a cada resubida y a cada cuarta apuesta", async () => {
    const t = await loadPreflop(id);
    for (let me = 0; me < 7; me++) expect(t.spots.has(spotKey(me, []))).toBe(true);
    for (let i = 0; i < 7; i++)
      for (let j = i + 1; j < 8; j++) {
        const open = t.spots.get(spotKey(i, []))!.moves.filter((m) => m.kind === "raise" || m.kind === "allin");
        for (const { kind } of open) {
          const facing = t.spots.get(spotKey(j, [act(i, kind as "raise")]));
          expect(facing, `${id}: ${seatName(j)} ante ${kind} de ${seatName(i)}`).toBeDefined();
          for (const again of facing!.moves.filter((m) => m.kind === "raise" || m.kind === "allin")) {
            const back = t.spots.get(spotKey(i, [act(i, kind as "raise"), act(j, again.kind as "raise")]));
            expect(back, `${id}: ${seatName(i)} ante la resubida de ${seatName(j)}`).toBeDefined();
          }
        }
      }
  });
  it("reparte cada mano entre sus jugadas y no tira los ases", async () => {
    const t = await loadPreflop(id);
    for (const [key, s] of t.spots) {
      for (let c = 0; c < 169; c++) expect(s.play.reduce((x, p) => x + p[c], 0)).toBeCloseTo(1, 5);
      const fold = s.moves.findIndex((m) => m.kind === "fold");
      if (fold >= 0) expect(s.play[fold][at("AA")], key).toBeLessThan(0.02);
    }
    // Repartir entre lo que vale casi lo mismo cuesta alguna milésima.
    expect(t.gain).toBeLessThan(0.015);
  });
  it("se abre más cuanto menos gente queda por hablar, y las peores manos se tiran", async () => {
    const t = await loadPreflop(id);
    const open = [0, 1, 2, 3, 4, 5].map((p) => enters(t, p));
    // Entre dos puestos vecinos, las manos que valen casi cero pueden caer a un lado o a otro.
    for (let p = 1; p < open.length; p++) expect(open[p], `${seatName(p)}: ${open.map((x) => x.toFixed(3)).join(" ")}`).toBeGreaterThan(open[p - 1] - 0.02);
    expect(open[5]).toBeGreaterThan(1.7 * open[0]);
    for (let p = 0; p < 4; p++) expect(t.spots.get(spotKey(p, []))!.play[0][at("72o")]).toBe(1);
    // La ciega grande defiende más contra quien abre más. Con menos de veinte ciegas quien sube poco solo lleva manos fuertes.
    if (t.stack >= 20) expect(enters(t, 7, [act(5, "raise")])).toBeGreaterThan(enters(t, 7, [act(0, "raise")]));
  });
  it("lo que vale lo mismo se reparte, y lo que vale mucho menos no se juega", async () => {
    const t = await loadPreflop(id);
    let [close, far] = [0, 0];
    for (const [key, s] of t.spots) {
      const path = key.split("|")[1];
      if (path.includes(",") || s.moves.length < 3) continue;
      for (let c = 0; c < 169; c++) {
        const order = s.ev.map((row, m) => [row[c], s.play[m][c]] as const).sort((a, b) => b[0] - a[0]);
        if (order[0][0] - order[1][0] < 0.01 && order[1][0] - order[2][0] > 0.6) close = Math.max(close, Math.abs(order[0][1] - order[1][1]));
        if (order[0][0] - order[1][0] > 1) far = Math.max(far, order[1][1]);
      }
    }
    expect(close).toBeLessThan(0.9);
    expect(far).toBeLessThan(0.05);
  });
});

describe("tablas preflop", () => {
  it("no pone cifra a lo que casi nadie hace en ese puesto", async () => {
    const t = await loadPreflop("torneo-20");
    // Con veinte ciegas nadie abre all-in desde el primer puesto.
    const spot = t.spots.get(spotKey(0, []))!;
    const sure = trusted(t, 0, []);
    expect(spot.moves.map((m, i) => [m.kind, sure[i]])).toEqual([["fold", true], ["raise", true], ["allin", false]]);
    expect(spot.moves[bestMove(spot, sure, at("AA"))].kind).toBe("raise");
    expect(spot.moves[bestMove(spot, sure, at("72o"))].kind).toBe("fold");
  });
  it("ante una cuarta apuesta con mucho detrás enseña qué se hace, pero no cuánto vale", async () => {
    const line = [act(5, "raise"), act(7, "raise"), act(5, "raise")];
    const deep = await loadPreflop("torneo-100");
    const spot = deep.spots.get(spotKey(7, line))!;
    const sure = trusted(deep, 7, line);
    expect(sure).toEqual(spot.moves.map(() => false));
    expect(spot.moves[bestMove(spot, sure, at("AA"))].kind).not.toBe("fold");
    expect(trusted(deep, 5, line.slice(0, 2)).includes(true)).toBe(true);
  });
  it("elige la tabla con el stack más parecido", () => {
    expect(nearest("torneo", 1000).stack).toBe(100);
    expect(nearest("torneo", 1).stack).toBe(Math.min(...PREFLOP.filter((t) => t.format === "torneo").map((t) => t.stack)));
  });
  it("dice la línea como en la mesa", () => {
    expect(lineText(5, [], 8)).toBe("Nadie ha entrado");
    expect(lineText(7, [act(5, "raise")], 8)).toBe("Sube el botón");
    expect(lineText(7, [act(4, "allin")], 8)).toBe("CO va all-in");
    expect(lineText(5, [act(5, "raise"), act(7, "raise")], 8)).toBe("Subo y resube la ciega grande");
    expect(lineText(7, [act(2, "raise"), act(5, "call")], 8)).toBe("Sube LJ y paga el botón");
    expect(lineText(7, [act(6, "call")], 8)).toBe("La pequeña solo completa");
  });
  it("lleva a los dos al flop con el bote, el stack y los rangos que tocan", async () => {
    const t = await loadPreflop("torneo-100");
    const line = [act(5, "raise"), act(7, "call")];
    const a = arrive(t, line)!;
    // Ante de una ciega, la pequeña que se fue y dos aperturas.
    expect(a.pot).toBeCloseTo(1 + 0.5 + 2 * t.open, 9);
    expect(a.stack).toBeCloseTo(100 - 0.125 - t.open, 9);
    expect([a.seats, a.initiative]).toEqual([[7, 5], 1]);
    expect(shareOf(a.ranges[1])).toBeCloseTo(shareOf(rangeAfter(t, 5, line)!), 9);
    // Quien resube los ases no llega con ellos a un bote en el que solo pagó.
    expect(a.ranges[0][at("AA")]).toBeLessThan(0.05);
    expect(arrive(t, [act(6, "call")])).toMatchObject({ seats: [6, 7], initiative: null });
    expect(arrive(t, [act(5, "raise")])).toBeNull();
    expect(linesFor(t, 7).length).toBeGreaterThan(8);
  });
});

describe("mi mesa, resuelta en el dispositivo", () => {
  it("mano a mano a 10 ciegas y con todo en juego, se parece a la solución conocida de all-in o fold", async () => {
    const t = await solvePreflop({ stacks: [10, 10], ante: 0 });
    const s = t.spots.get(spotKey(0, []))!;
    // Aquí además se puede completar y subir menos: se juega más que el 58 % que solo empuja o tira.
    expect(1 - shareOf(s.play[0])).toBeGreaterThan(0.58);
    for (const play of s.play) expect(play.every((x) => x >= 0 && x <= 1)).toBe(true);
  }, 30_000);
  it("con premios, pagar un all-in pide manos mucho mejores cuando hay uno a punto de caer", async () => {
    // De uno en uno: el motor guarda una sola mesa.
    const stacks = [15, 15, 15, 3];
    const chips = await solvePreflop({ stacks, ante: 0.125 });
    const icm = await solvePreflop({ stacks, ante: 0.125, prizes: [50, 30, 20] });
    const pressure = await solvePreflop({ stacks, ante: 0.125, loss: 2 });
    const call = (t: PreflopTable) => enters(t, 1, [act(0, "allin")]);
    expect(call(icm)).toBeLessThan(0.75 * call(chips));
    expect(call(pressure)).toBeLessThan(0.75 * call(chips));
    // Quien va primero lo aprovecha: los demás no pueden pagarle.
    expect(enters(icm, 0)).toBeGreaterThan(0.8 * enters(chips, 0));
  }, 60_000);
  it("rechaza mesas imposibles", async () => {
    await expect(solvePreflop({ stacks: [10], ante: 0 })).rejects.toThrow(/2 a 9/);
    await expect(solvePreflop({ stacks: [10, 0.5], ante: 0 })).rejects.toThrow(/pasar del ante/);
    await expect(solvePreflop({ stacks: [10, 10], ante: 0, prizes: [Number.NaN] })).rejects.toThrow(/premios/);
  });
});
