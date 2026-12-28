import { TableIdentity } from "@/vision/table-id";
import * as blindReader from "@/vision/blinds";
import { deflateRawSync } from "node:zlib";
import { parseBlinds } from "@/vision/blinds";
import { expect, test, vi } from "vitest";
import { LiveReader } from "@/components/live/Capture";
import { liveMoney, resolveTable, type Corrections } from "@/components/live/money";
import { DEMO_STEPS, demoScene } from "@/demo/scenario";
import { streetState } from "@/strategy/line";
import { AmountReader } from "@/vision/amount-reader";
import { accepted, defaultZones, myTurn, LIVE_ZONES, readRing, RIVALS, TableReader, type LiveTable } from "@/vision/live-table";
import { compose, drawFrame } from "./synthetic";

const sample = (i: number) => {
  const frame = drawFrame(demoScene(DEMO_STEPS[i]));
  return LIVE_ZONES.map(({ roi, w: width, h: height }) =>
    compose(frame, { width, height }, [[roi, { x:0, y:0, width, height }]]));
};

test("69 recortes válidos para Android, preflop sin OCR y diagnóstico del botón ausente", () => {
  expect(LIVE_ZONES).toHaveLength(69);
  for (const { roi, w, h } of LIVE_ZONES) {
    expect(roi.x >= 0 && roi.y >= 0 && roi.x + roi.width <= 1 && roi.y + roi.height <= 1).toBe(true);
    expect(roi.width >= .01 && roi.width <= .6 && roi.height >= .01 && roi.height <= .2).toBe(true);
    expect(w <= 540 && h <= 176).toBe(true);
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

test("el puente con RGBA y base64 lee el pago preflop y reserva el bote para tres cartas comunes estables", () => {
  const live = new LiveReader();
  const encode = (step: number) => sample(step).map((px, i) => {
    if (i === 40) for (let j=0; j<px.data.length; j+=4) px.data.set([40,174,111],j);
    return Buffer.from(px.data).toString("base64");
  });
  const before = encode(6), after = encode(8);
  const decode = (crops: string[], ms: number) => live.decode({ crops, id: String(ms) });
  for (const ms of [0, 125, 250, 375]) {
    const table = decode(before, ms).table;
    expect(table?.rejected).toContain("call=ilegible");
    expect(table?.amounts.pot).toBeUndefined();
  }
  expect(decode(after, 500).table?.amounts.pot).toBeUndefined();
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

test("niveles de torneo y cash, incluidos ante, símbolo monetario y separadores", () => {
  expect(parseBlinds("Ciega actual: 100/200(25)")).toEqual({ small:100, big:200, ante:25, format:"torneo" });
  expect(parseBlinds("Ciega: $0,02/0.05")).toEqual({ small:.02, big:.05, ante:0, format:"cash" });
  for (const text of ["Ciega: 0/0", "Ciega actual: 100/20(5)", "Total: 0.07", "Ciega: 100/200("]) {
    expect(parseBlinds(text)).toBeNull();
  }
});

test("cuatro asientos conserva las posiciones y omite las filas vacías", () => {
  const px = sample(8);
  for (const [i, alt] of [[11,41],[17,44],[21,42],[27,45],[30,43],[36,46]]) {
    px[alt] = px[i];
    px[i] = {...px[i], data:new Uint8Array(px[i].data.length)};
  }
  const reader = new TableReader();
  reader.read(px,true);
  const state = reader.read(px,true);
  expect(state.four).toBe(true);
  expect(state.ring).toMatchObject({ me:5, positions:{ B:6, E:7, H:4 } });
  expect(state.rejected.some(r => /^[ACDFGI]=/.test(r))).toBe(false);
  expect(state.failures).toContainEqual({ index:8, reason:"call=ilegible", raw:expect.any(String) });
});

test("el avatar rojo entre controles grises no activa el turno", () => {
  const px = { width:248, height:60, data:new Uint8Array(248*60*4).fill(140) };
  for (let i=0; i<px.data.length; i+=4) {
    const x = i/4 % px.width;
    if (x > 95 && x < 155) px.data.set([211,22,20],i);
  }
  expect(myTurn(px)).toBe(false);
  for (let i=0; i<px.data.length; i+=4) if (i/4 % px.width > 200) px.data.set([40,174,111],i);
  expect(myTurn(px)).toBe(true);
});

test("el diseño compacto separa los dos importes del subtítulo", () => {
  const z = defaultZones("compact");
  for (const i of [7,38]) expect((z[i].y+z[i].height)*2340).toBeLessThan(780);
  expect((z[8].x + z[8].width/2)*1080).toBeCloseTo(920);
  expect((z[9].y + z[9].height/2)*2340).toBeCloseTo(1630);
  expect(defaultZones("auto")[7]).not.toEqual(z[7]);
});

test("la entrega incremental exige un lote inicial y estabiliza recortes idénticos", () => {
  const live = new LiveReader();
  const crops = Array(69).fill(null);
  expect(() => live.decode({ crops, id:"0" })).toThrow("Falta recorte inicial");
  live.decode({crops:sample(8).map(px => Buffer.from(px.data).toString("base64")),id:"0"});
  live.decode({crops,id:"125"});
  const table = live.decode({crops,id:"250"}).table;
  expect(table?.turn).toBe(false);
  expect(table?.rejected).toEqual([]);
  expect(table?.amounts).toEqual({});
});

test("el puente descomprime DEFLATE crudo sin cambiar los píxeles ni aceptar tamaños truncados", () => {
  const reader = new LiveReader();
  const px = sample(8);
  const zip = (data: Uint8Array) => "~" + deflateRawSync(data, {level:1}).toString("base64");
  const crops = px.map(p => zip(new Uint8Array(p.data)));
  const plain = px.map(p => Buffer.from(p.data).toString("base64"));
  const reference = new LiveReader();
  for (const id of ["0","125","250"]) {
    expect(reader.decode({crops,id})).toEqual(reference.decode({crops:plain,id}));
  }
  crops[0] = zip(new Uint8Array(px[0].data.length-1));
  expect(() => reader.decode({crops,id:"375"})).toThrow("Tamaño incorrecto");
});

test("la ciega confirmada sobrevive a una animación de la misma mano, sin reutilizar el stack al cambiar de nivel", () => {
  const table = new TableReader();
  const px = sample(6);
  const level = vi.spyOn(blindReader,"readBlinds").mockReturnValue(parseBlinds("Ciega: 0.02/0.05"));
  const chips = vi.spyOn(AmountReader.prototype,"readLive").mockReturnValue({value:3.92,confidence:.96,raw:"3.92"});
  const read = () => table.read(px,false,"auto",true,true);
  try {
    expect(read().depth).toBeUndefined();
    expect(read().depth).toBeUndefined();
    level.mockReturnValue(null);
    expect(read().depth).toBeCloseTo(78.4);
    expect(chips.mock.calls.map(c => c[2])).toEqual(["white","white"]);
    level.mockReturnValue(parseBlinds("Ciega actual: 100/200(25)"));
    chips.mockReturnValue({value:6000,confidence:.96,raw:"6,000"});
    expect(read().depth).toBeUndefined();
    expect(read().depth).toBeUndefined();
    expect(read()).toMatchObject({depth:30,blinds:{ante:25,big:200,small:100},amounts:{}});
    chips.mockReturnValue({value:0,confidence:.96,raw:"0"});
    read();
    expect(read()).toMatchObject({setupStack:0,depth:undefined});
  } finally {
    chips.mockRestore();
    level.mockRestore();
  }
});

test("la ciega se conserva al repartir y se reemplaza solo al confirmar el nivel", () => {
  const reader = new TableReader(), px = sample(6);
  const mock = vi.spyOn(blindReader,"readBlinds").mockReturnValue(parseBlinds("Ciega actual: 400/800(100)"));
  const read = () => reader.read(px,false,"auto",false,true);
  try {
    read();
    expect(read().blinds?.big).toBe(800);
    mock.mockReturnValue(null);
    for (let i=0; i<5; i++) {
      reader.newHand();
      expect(read().blinds?.big).toBe(800);
    }
    mock.mockReturnValue(parseBlinds("Ciega actual: 600/1,200(150)"));
    expect(read().pendingLevel).toBe(true);
    expect(read().blinds?.big).toBe(1200);
  } finally { mock.mockRestore(); }
});

test("rótulo estable, ocultación y cambio confirmado de mesa", () => {
  const id = new TableIdentity();
  const tile = (offset:number) => {
    const data = new Uint8Array(420*38*4);
    for(let i=0;i<420*38;i++) {
      const ink = i%420 >= offset && i%420 < offset+40 && i>=420*6 && i<420*32;
      data.set([40,ink ? 154 : 110,70],i*4);
    }
    return {data,width:420,height:38};
  };
  const a=tile(30), b=tile(200), blank=tile(500);
  for (const t of [a,a,a,blank,blank,blank,b,a,b,b]) expect(id.changed(t)).toBe(false);
  expect(id.changed(b)).toBe(true);
  expect(id.changed(b)).toBe(false);
});

test("el fieltro verde no activa el botón gris central", () => {
  const data = new Uint8Array(248*60*4);
  for(let p=0;p<248*60;p++) data.set(p%248 > 190 ? [155,155,155] : [30,155,93],4*p);
  expect(myTurn({data,width:248,height:60})).toBe(false);
});

test("el nivel por apuestas sobrevive al reparto y cede al rótulo confirmado", () => {
  const reader = new TableReader(), px = sample(6);
  const mock = vi.spyOn(blindReader,"readBlinds").mockReturnValue(null);
  const read = () => reader.read(px,false,"auto",false,true);
  try {
    const state: LiveTable = {
      turn:true, rejected:[], holding:["B","D"], ring:{me:5,positions:{B:6,D:7}},
      bets:{B:1200,D:2400}, amounts:{call:2400}, setupStack:60460,
      blinds:parseBlinds("Ciega actual: 400/800(100)")!
    };
    reader.reconcile({...state},2);
    reader.reconcile({...state},2);
    reader.newHand();
    expect(read().blinds).toMatchObject({big:2400,inferred:true});
    mock.mockReturnValue(parseBlinds("Ciega actual: 1.600/3.200(400)"));
    expect(read().pendingLevel).toBe(true);
    expect(read().blinds).toEqual({big:3200,small:1600,ante:400,format:"torneo"});
  } finally { mock.mockRestore(); }
});
