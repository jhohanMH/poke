import { expect, test, vi } from "vitest";
import { BarUpdates, RejectionLog, barMessage, chipOrder, correction, order } from "@/components/live/messages";
import { liveMoney, resolveTable } from "@/components/live/money";
import { AmountReader } from "@/vision/amount-reader";
import { accepted, type LiveTable } from "@/vision/live-table";
import { SURE } from "@/vision/hand-tracker";

const read: LiveTable = { turn:true, ring:null, holding:[], amounts:{}, rejected:[] };
const active = {
  read, configured:true, cards:5, doubt:null, editing:false, prompt:null, decision:"Pasar", pot:1200,
};

test("la barra usa los nombres de los botones y reserva las BB para las cantidades", () => {
  const move = {to:3, allIn:false};
  expect(order({...move,kind:"fold"},2)).toBe("Retirarse");
  expect(order({...move,kind:"check"},0)).toBe("Pasar");
  expect(order({...move,kind:"call"},2)).toBe("Igualar 2 BB");
  expect(order({...move,kind:"raise"},2)).toBe("Subir a 3 BB");
  expect(barMessage(active)).toBe("Pasar");
});

test("ni el lobby ni una preselección inactiva deben pedir ciegas ni mostrar la jugada", () => {
  expect(barMessage({...active,cards:0,configured:false})).toBe("Buscando mesa…");
  expect(barMessage({...active,configured:false,read:{...read,turn:false}})).toBe("Esperando tu turno");
  expect(barMessage({...active,configured:false})).toBe("Comprobando…");
  expect(barMessage({...active,configured:false,blind:200})).toBe("Comprobando…");
  expect(barMessage({...active,doubt:3})).toBe("Comprobando…");
});

test("pago dudoso con bote correcto pide solo el campo A pagar y retira la jugada", () => {
  const call = accepted("call", {raw:"534",value:534,confidence:.8585});
  const data = resolveTable({...read,amounts:{pot:1200,call}}, {amounts:{}});
  const block = liveMoney(data,0,[]);
  expect(block).toBe("falta bote");
  const prompt = correction(String(block),data);
  expect(barMessage({...active,prompt})).toBe("Comprobando…");
  expect(correction("falta bote",resolveTable(read,{amounts:{call:0}}))).toBe("Indica el bote");
  expect(correction("Falta posición",resolveTable(read,{me:2,amounts:{}}))).toBe("Elige rival");
});

test("dos segmentaciones contradictorias o varias copias bajo el umbral siguen rechazadas", () => {
  const reader = new AmountReader({});
  const sample = {width:1,height:1,x:0,y:0,data:new Uint8Array(4)};
  const retry = () => accepted("call",reader.readLive(sample,sample,"button",SURE));
  const low = {raw:"534",value:534,confidence:.8585};
  const high = {...low,confidence:.94};
  const mock = vi.spyOn(reader,"readScored").mockReturnValue(low);
  expect(retry()).toBeUndefined();
  mock.mockReturnValueOnce(low).mockReturnValueOnce(high).mockReturnValueOnce({...high,raw:"584",value:584});
  expect(retry()).toBeUndefined();
  mock.mockReturnValueOnce(low).mockReturnValueOnce(high);
  expect(retry()).toBe(534);
  mock.mockReturnValueOnce({raw:"4$$.70",value:null,confidence:0});
  expect(retry()).toBeUndefined();
});

test("las formas dudosas de otra app no anuncian turno ni piden configuración", () => {
  for (const turn of [true,false]) {
    expect(barMessage({...active, read:{ ...read, turn }, configured:false,
      pot:undefined, cards:0, doubt:0})).toBe("Buscando mesa…");
  }
});

test("un fotograma incompleto retira la jugada sin pedir un ajuste fugaz", () => {
  const bar = new BarUpdates();
  expect(bar.next("Igualar 0,52",0)).toBe("Igualar 0,52");
  expect(bar.next("Buscando mesa…",125)).toBe("Comprobando…");
  expect(bar.next("Buscando mesa…",2125)).toBeUndefined();
  expect(bar.next("Buscando mesa…",2126)).toBe("Buscando mesa…");
  expect(bar.next("Esperando tu turno",2200)).toBe("Esperando tu turno");
  expect(bar.next("Buscando mesa…",2250)).toBeUndefined();
  expect(bar.next("Pasar",2400)).toBe("Pasar");
});

test("solo una acción, sin abreviaturas ni cifras en BB", () => {
  const move = {to:2.8,allIn:false};
  expect(chipOrder({...move,kind:"raise"},.5,.2)).toBe("Subir a 1,4");
  expect(chipOrder({...move,kind:"call"},.05,.52)).toBe("Igualar 0,52");
  for (const decision of ["Si UTG abrió a 2 BB → Retirarse","Carta alta · Pago 800","Igualar","Subir a 2 BB"]) {
    expect(barMessage({...active,decision})).toBe("Comprobando…");
  }
});

test("0,25 con 89,81 % exige una segmentación independiente del mismo texto sobre el mínimo", () => {
  const reader = new AmountReader({});
  const px = {width:1,height:1,x:0,y:0,data:new Uint8Array(4)};
  const low = {raw:"0.25",value:.25,confidence:.8981};
  const mock = vi.spyOn(reader,"readScored").mockReturnValue(low);
  const result = () => accepted("pot",reader.readLive(px,px,"yellow",SURE));
  expect(result()).toBeUndefined();
  mock.mockImplementation((_p,_t,_c,_o,brightness) => brightness === 16 ? {...low,confidence:.92} : low);
  expect(result()).toBe(.25);
  mock.mockReturnValueOnce(low).mockReturnValueOnce({raw:"0.26",value:.26,confidence:.95});
  expect(result()).toBeUndefined();
});

test("el registro agrupa por zona, conserva cambios y cuenta repeticiones", () => {
  const log = new RejectionLog();
  const e = "E=ilegible xywh1080=460,511,160,48 bruto=1.150";
  expect(log.update([e],0)).toEqual([e]);
  for (let i=1;i<40;i++) expect(log.update([e],125*i)).toEqual([]);
  expect(log.update([e],5000)).toEqual([e+" repeticiones=39",e]);
  expect(log.update([e,"call=ilegible"],5125)).toEqual(["call=ilegible"]);
  expect(log.update([],5250)).toEqual([e+" repeticiones=1"]);
  expect(log.update([e],5375)).toEqual([e]);
});

test("un dígito contradictorio impide recuperar los millares", () => {
  const reader = new AmountReader({});
  const tile = {width:1,height:1,x:0,y:0,data:new Uint8Array(4)};
  const base = {raw:"1.150",value:null,confidence:.96};
  vi.spyOn(reader,"readScored").mockReturnValueOnce(base).mockReturnValueOnce(base)
    .mockReturnValueOnce({...base,raw:"1,140",value:1140});
  expect(reader.readLive(tile,tile,"white",SURE,true).value).toBeNull();
});

test("una espera larga avisa, acepta una decisión posterior y reinicia en el turno siguiente", () => {
  const bar = new BarUpdates();
  expect(bar.next("Comprobando…",0)).toBe("Comprobando…");
  expect(bar.next("Comprobando…",1499)).toBeUndefined();
  expect(bar.next("Comprobando…",1500)).toBe("Sin consejo · Decide tú");
  expect(bar.next("Comprobando…",14224)).toBeUndefined();
  expect(bar.next("Igualar 800",14300)).toBe("Igualar 800");
  expect(bar.next("Esperando tu turno",14400)).toBe("Esperando tu turno");
  expect(bar.next("Comprobando…",15000)).toBe("Comprobando…");
});

test("pasar gratis no implica que el motor recomiende pasar", () => {
  const s = {...active,read:{...read,amounts:{call:0}},decision:null};
  expect(barMessage(s)).toBe("Pasar disponible");
  expect(barMessage({...s,calculating:true})).toBe("Comprobando…");
  expect(barMessage({...s,decision:"Apostar 800"})).toBe("Apostar 800");
  expect(barMessage({...s,decision:"Pasar"})).toBe("Pasar");
  expect(barMessage({...s,read:{...read,amounts:{call:800}}})).toBe("Comprobando…");
});
