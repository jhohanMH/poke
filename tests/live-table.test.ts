import { expect, test, vi } from "vitest";
import { LiveReader } from "@/components/live/Capture";
import { liveMoney, resolveTable, type Corrections } from "@/components/live/money";
import { DEMO_STEPS, demoScene } from "@/demo/scenario";
import { streetState } from "@/strategy/line";
import { AmountReader } from "@/vision/amount-reader";
import { accepted, LIVE_ZONES, readRing, RIVALS, TableReader, type LiveTable } from "@/vision/live-table";
import { compose, drawFrame } from "./synthetic";

const sample = (i: number) => {
  const frame = drawFrame(demoScene(DEMO_STEPS[i]));
  return LIVE_ZONES.map(({ roi, w: width, h: height }) =>
    compose(frame, { width, height }, [[roi, { x:0, y:0, width, height }]]));
};

test("38 recortes válidos para Android, preflop sin OCR y diagnóstico del botón ausente", () => {
  expect(LIVE_ZONES).toHaveLength(38);
  for (const { roi, w, h } of LIVE_ZONES) {
    expect(roi.x >= 0 && roi.y >= 0 && roi.x + roi.width <= 1 && roi.y + roi.height <= 1).toBe(true);
    expect(roi.width >= .01 && roi.width <= .32 && roi.height >= .01 && roi.height <= .2).toBe(true);
    expect(w <= 320 && h <= 176).toBe(true);
  }
  const table = new TableReader();
  const spy = vi.spyOn(AmountReader.prototype, "readScored");
  const px = sample(8);
  expect(table.read(px, false)).toMatchObject({ amounts: {}, rejected: [], ring: null });
  expect(spy).not.toHaveBeenCalled();
  spy.mockRestore();
  const state = table.read(px, true);
  expect(state.ring).toMatchObject({ me: 5, positions: { B: 6, E: 7, H: 4 } });
  expect(state.holding).toEqual(["E"]);
  expect(state.rejected).toContain("call=ilegible");
  expect(state.amounts.call).toBeUndefined();
});

test("el puente con RGBA y base64 solo lee importes con tres cartas comunes estables", () => {
  const live = new LiveReader();
  const encode = (step: number) => sample(step).map(px => Buffer.from(px.data).toString("base64"));
  const before = encode(6), after = encode(8);
  const decode = (crops: string[], ms: number) => live.decode({ crops, id: String(ms) });
  for (const ms of [0, 125, 250, 375]) expect(decode(before, ms).table?.rejected).toEqual([]);
  expect(decode(after, 500).table?.rejected).toEqual([]);
  decode(after, 625);
  expect(decode(after, 750).table?.rejected).toContain("call=ilegible");
  expect(() => decode([...after.slice(0, -1), "AA=="], 875)).toThrow("Tamaño incorrecto");
});

test("anillo horario de cuatro, sin inventar botón ni puestos ante evidencia contradictoria", () => {
  const seats = RIVALS.map(r => ({occupied: "AGI".includes(r), holding:r === "A", dealer:r === "G"}));
  expect(readRing(false, seats)).toEqual({me:7, positions:{A:4, G:5, I:6}});
  expect(readRing(true, seats)).toBeNull();
  seats[6].dealer = false;
  expect(readRing(false, seats)).toBeNull();
  seats[5].occupied = true;
  expect(readRing(true, seats)).toBeNull();
});

const read: LiveTable = {
  amounts: { pot: 1500, call: 500, stack: 6000, A: 2200 },
  holding: ["A"], ring: {me:7, positions:{A:4}}, rejected: [],
};
const fixed: Corrections = { amounts: { blind: 100 } };

test("90 % inclusive. Un cero requiere evidencia, y el bote debe ser positivo", () => {
  expect(accepted("pot", {value: 70, confidence: .9})).toBe(70);
  expect(accepted("pot", {value: 0, confidence: 1})).toBeUndefined();
  expect(accepted("call", {value: 0, confidence: .9})).toBe(0);
  expect(accepted("call", {value: null, confidence: 1})).toBeUndefined();
  for (const field of ["pot", "call"] as const) {
    const result = accepted(field, { value: 5, confidence: .89999 });
    const data = resolveTable({ ...read, amounts: { ...read.amounts, [field]: result } }, fixed);
    expect(liveMoney(data, 0, [])).toBe("falta bote");
  }
});

test("correcciones de la mano prevalecen incluso con cero o con otra lectura", () => {
  const override = { amounts: { blind:100, call:0, pot:1200, opponent:4000 } };
  for (const call of [500, undefined, 1000]) {
    const data = resolveTable({...read, amounts:{...read.amounts, call}}, override);
    expect(liveMoney(data, 0, [])).toEqual({pot:12, stack:40, current:[]});
  }
  expect(resolveTable(read, fixed).amounts.call).toBe(500);
  expect(liveMoney(resolveTable({...read, holding:["A","I"]},fixed), 0, [])).toBe("Falta posición");
});

test("el nodo solicitado contiene el total y el pago observados, en BB, desde ambos puestos", () => {
  for (const seat of [0, 1] as const) {
    const money = liveMoney(resolveTable(read, fixed), seat, []);
    if (typeof money === "string") throw Error(money);
    expect(money.pot).toBe(10);
    expect(money.stack).toBe(27);
    const state = streetState(money.current, money.stack);
    expect(state.player).toBe(seat);
    expect(state.toCall).toBe(5);
    expect(money.pot + state.invested[0] + state.invested[1]).toBe(15);
  }
});

test("resta aportes cerrados y reconoce subida sobre mi apuesta, sin descontar dos veces", () => {
  const data = resolveTable(read, {amounts:{blind:100,put:200}});
  const money = liveMoney(data, 1, [[{kind:"bet", to:1, allIn:false},{kind:"call",to:1,allIn:false}]]);
  if (typeof money === "string") throw Error(money);
  expect(money.pot).toBe(4);
  expect(money.stack).toBe(30);
  expect(streetState(money.current, 29)).toMatchObject({ player:1, invested:[7,2], toCall:5, raised:true });
  expect(liveMoney(resolveTable(read, {amounts:{blind:100,pot:400}}), 0, [])).toMatch(/Revisa/);
});
