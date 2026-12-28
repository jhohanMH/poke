import { expect, test } from "vitest";
import { LiveHistory } from "@/components/live/history";
import { customOpen, groupInfo, preflopAdvice } from "@/components/live/tournament";
import { resolveTable } from "@/components/live/money";
import { barMessage } from "@/components/live/messages";
import { loadPreflop, nearest } from "@/gto/preflop-data";
import { parseCards } from "@/shared/cards";
import { actionControl, myTurn, type LiveTable } from "@/vision/live-table";

function cash(overrides: Partial<LiveTable> = {}): LiveTable {
  return {
    ring:{ me:7, positions:{ A:4, G:5, I:6 } }, holding:["A"], turn:true,
    blinds:{ format:"cash", small:.02, big:.05, ante:0 },
    amounts:{ pot:.52, call:0, stack:2.25, A:2.11 }, rejected:[], ...overrides,
  };
}

function twice(history: LiveHistory, count: number, state: LiveTable) {
  history.observe({...state}, count);
  history.observe(state, count);
  return state;
}

test("cash, del flop al river solo con dos lecturas y cuentas coincidentes", () => {
  const h = new LiveHistory();
  twice(h,5,cash());
  const first = cash();
  h.observe(first,6);
  expect(first.closings).toBeUndefined();
  const turn = cash();
  h.observe(turn,6);
  expect(turn.closings?.[5]?.map(m => m.kind)).toEqual(["check","check"]);
  twice(h,6,cash({amounts:{pot:1.04, call:.52, stack:2.25, A:1.59}}));
  const river = twice(h,7,cash({ring:null, amounts:{pot:1.56, call:0, stack:1.73, A:1.59}}));
  expect(river.closings?.[6]?.map(m => [m.kind,m.to])).toEqual([["check",0],["bet",10.4],["call",10.4]]);
  expect(river.closings?.[5]).toHaveLength(2);
});

test("no completar la ronda si falta el pago, cambió un stack, el nivel o el rival", () => {
  for (const next of [
    cash({amounts:{ pot:.52, stack:2.25, A:2.11 }}),
    cash({amounts:{...cash().amounts,stack:2.24}}),
    cash({blinds:{format:"cash",small:.05,big:.1,ante:0}}),
    cash({holding:["G"],amounts:{...cash().amounts,G:2.11}}),
    cash({turn:false}), cash({holding:["A","I"]}),
  ]) {
    const h = new LiveHistory();
    twice(h,5,cash());
    expect(twice(h,6,next).closings?.[5]).toBeUndefined();
  }
});

test("una preselección roja sin control derecho activo no inicia el turno", () => {
  const px = { width:248, height:60, data:new Uint8Array(248*60*4).fill(140) };
  for (let i=0; i<px.data.length; i+=4) if (i/4 % px.width < 70) px.data.set([231,22,20],i);
  expect(myTurn(px)).toBe(false);
  for (let i=0; i<px.data.length; i+=4) px.data.set([245,167,42],i);
  expect(myTurn(px)).toBe(true);
  expect(actionControl(px)).toBe("allin");
});

test("si vuelve la acción preflop se retira la apertura, y la mano siguiente parte de cero", async () => {
  const h = new LiveHistory();
  const table = await loadPreflop("torneo-30");
  const me = 0;
  const state = () => cash({ ring:{me,positions:{A:7}}, bets:{A:200}, amounts:{call:200}, blinds:{small:100,big:200,ante:25,format:"torneo"} });
  const first = twice(h,2,state());
  expect(preflopAdvice(table,me,[],[0,1],first)?.when).toBe("");
  for (let i=0; i<4; i++) h.observe({...state(),turn:false},2);
  const next = twice(h,2,state());
  expect(preflopAdvice(table,me,[],[0,1],next)).toBeNull();
  expect(twice(new LiveHistory(),2,state()).repeat).toBe(false);
  expect(preflopAdvice(table,me,[],[0,1],{...next,control:"check"})?.text).toBe("Pasar");
});

test("varios rivales, informar del coste sin asumir que un pago ausente permite pasar", () => {
  const h = new LiveHistory();
  const s = twice(h,5,cash({holding:["A","I"],amounts:{pot:5440,call:0}}));
  const cards = parseCards("9h Tc Ad Kh 3h");
  expect(groupInfo(cards,resolveTable(s,{amounts:{}}),s.holding)).toBe("Carta alta · 2 rivales · Pasar gratis");
  expect(groupInfo(cards,resolveTable(cash({amounts:{pot:5440}}),{amounts:{}}),s.holding)).toBeNull();
  expect(twice(h,6,cash()).multiway).toBe(true);
});

test("3,92 a 0,05 selecciona la tabla cash y la barra distingue carga, paso y cero fichas", () => {
  const read = cash({ setupStack:3.92, depth:3.92/.05 });
  expect(nearest("cash",read.depth!).id).toBe("cash-100");
  const s = { read, cards:2, blind:.05, configured:false, editing:false, doubt:null, prompt:null, decision:null };
  expect(barMessage(s)).toBe("Comprobando…");
  expect(barMessage({...s,read:cash({control:"check"})})).toBe("Pasar disponible");
  expect(barMessage({...s,read:cash({setupStack:0})})).toBe("Comprobando…");
  expect(barMessage({...s,configured:true,read:cash({transition:true}),decision:"Retirarse"})).toBe("Comprobando…");
});

test("si baja mi stack en la misma ronda, no tratar la resubida como primera apuesta", () => {
  const h = new LiveHistory();
  twice(h,7,cash({amounts:{pot:1.56,call:0,stack:1.73,A:1.59}}));
  const raised = cash({amounts:{pot:4.32,call:.42,stack:.56,A:0}});
  h.observe(raised,7);
  expect(raised.needsPut).toBe(true);
});

test("apertura medida, ciegas descontadas y falta de evidencia", async () => {
  const table = await loadPreflop("torneo-20");
  const s = cash({ring:{me:6,positions:{A:0,I:7}},holding:["A","I"],bets:{A:960,I:480},
    amounts:{call:720},blinds:{big:480,small:240,ante:60,format:"torneo"}});
  const result = (data:LiveTable) => preflopAdvice(table,6,[],parseCards("7d 2c") as [number,number],data);
  expect(result(s)).toMatchObject({when:"",text:"Retirarse"});
  expect(result({...s,bets:{I:480}})).toBeNull();
  expect(result({...s,amounts:{call:960}})).toBeNull();
  expect(result({...s,amounts:{}})).toBeNull();
  const wide = cash({ring:{me:7,positions:{A:4,G:5,I:6}},amounts:{call:.2,A:2.38,I:4.44,G:7},setupStack:2.45,bets:{A:.25,I:.02}});
  expect(customOpen(wide,await loadPreflop("cash-50"))?.open).toBe(5);
});
