import { LiveHistory } from "@/components/live/history";
import { expect, test } from "vitest";
import { blindConflict, fieldAsk, fieldOrder, fieldDecision } from "@/strategy/field";
import { mixedIndex, preflopAdvice } from "@/components/live/tournament";
import { parseCards } from "@/shared/cards";
import { loadPreflop } from "@/gto/preflop-data";
import type { LiveTable } from "@/vision/live-table";

const state = (overrides: Partial<LiveTable> = {}): LiveTable => ({
  turn:true,holding:["A","B","D","F","H","I"],rejected:[],
  ring:{me:2,positions:{A:3,B:4,D:5,F:6,H:7,I:0}},
  blinds:{format:"torneo",big:200,small:100,ante:25},setupStack:9925,
  amounts:{call:200},bets:{F:100,H:200,I:200},...overrides
});

test("22:31:45 los dorsos pendientes no son pagos",async()=>{
  const s=state();
  const ask=fieldAsk(s,parseCards("As Ad"))!;
  expect(ask).toMatchObject({kind:"limp",opponents:2,cost:200,pot:500});
  expect(preflopAdvice(await loadPreflop("torneo-60"),2,[],ask.hero,s)).toBeNull();
  expect(fieldDecision(ask).action).toBe("call");
  expect(fieldDecision(fieldAsk(s,parseCards("7d 2c"))!).action).toBe("fold");
});

test("22:50:31 no usar la ciega 800 con 500 y 1000 en las ciegas",async()=>{
  const s=state({blinds:{format:"torneo",big:800,small:400,ante:100},
    ring:{me:2,positions:{A:3,B:4,D:5,E:6,F:7,H:0}},holding:["A","B","D","E","F","H"],
    bets:{E:500,F:1000,H:2000},amounts:{call:2000},setupStack:7085});
  expect(blindConflict(s)).toBe(true);
  expect(fieldAsk(s,[0,1])).toBeNull();
  expect(preflopAdvice(await loadPreflop("torneo-10"),2,[],[0,1],s)).toBeNull();
});

test("22:37:48, la grande ya pagó 320 y tres rivales aportan 640",()=>{
  const s=state({ring:{me:7,positions:{A:0,D:2,H:6}},holding:["A","D","H"],
    blinds:{format:"torneo",big:320,small:160,ante:40},bets:{A:640,D:640,H:640},amounts:{call:320}});
  expect(fieldAsk(s,[0,1])).toMatchObject({kind:"raised",pot:2240,cost:320,opponents:3});
  expect(fieldAsk({...s,amounts:{call:160}},[0,1])).toBeNull();
});

test("22:45:44 no contar fichas de un bote lateral al igualar all-in",()=>{
  const s=state({ring:{me:7,positions:{F:4,H:5,I:6}},holding:["F","H"],control:"allin",
    blinds:{format:"torneo",big:800,small:400,ante:100},bets:{F:21280,H:9900,I:400},
    amounts:{},setupStack:8010});
  expect(fieldAsk(s,[0,1])).toMatchObject({kind:"allin",cost:8010,pot:18820,opponents:2});
});

test("retirar estimaciones ante incertidumbre, repetición o cambio de modalidad",()=>{
  for(const change of [{turn:false},{transition:true},{repeat:true},{pendingLevel:true},
    {rejected:["apuestaI=ilegible"]},{amounts:{}},{ring:null},{setupStack:0},
    {blinds:{format:"cash" as const,big:200,small:100,ante:0}}])
    expect(fieldAsk(state(change),[0,1])).toBeNull();
  expect(fieldAsk(state(),[1,1])).toBeNull();
});

test("flop multiway de torneo a precio confirmado, sin paso automático",()=>{
  const s=state({multiway:true,holding:["A","F","I"],amounts:{call:1589,pot:4469,stack:8580}});
  const cards=parseCards("Ac Ad As Ah 7s");
  const q=fieldAsk(s,cards)!;
  expect(q).toMatchObject({opponents:3,kind:"postflop",cost:1589,pot:4469});
  expect(fieldDecision(q).action).toBe("call");
  expect(fieldAsk({...s,amounts:{...s.amounts,call:0}},cards)).toBeNull();
});

test("mezclar solo dentro de 0,01 BB y según los pesos",()=>{
  const f=(n:number)=>new Float32Array([n]);
  const spot={player:2,moves:[],play:[f(.7),f(.2),f(.1)],ev:[f(0),f(.3),f(.31)]};
  expect(mixedIndex(spot,0,.1)).toBe(1);
  expect(mixedIndex(spot,0,.99)).toBe(2);
});

test("un cambio de precio multiway retira inmediatamente la simulación anterior",()=>{
  const h=new LiveHistory();
  const s=state({amounts:{call:200,pot:1000,stack:5000}});
  const ask=()=>{h.observe(s,5);return fieldAsk(s,[0,1,2,3,4]);};
  expect(ask()).toBeNull();
  expect(ask()?.cost).toBe(200);
  s.amounts.call=300;
  expect(ask()).toBeNull();
  expect(ask()?.cost).toBe(300);
  s.turn=false;
  expect(ask()).toBeNull();
});

test("los antes confirmados entran una sola vez en el coste",()=>{
  const q=fieldAsk(state({confirmedAntes:175}),[0,1])!;
  expect(q.pot).toBe(675);
  expect(fieldDecision(q).price).toBeCloseTo(200/875);
});

test("10♠ 10♣ contra tres all-ins, sin contar fichas fuera de alcance",()=>{
  const q=fieldAsk(state({ring:{me:6,positions:{A:7,B:0,D:1,E:2,F:3,H:4,I:5}},
    holding:["A","B","E","I"],control:"allin",amounts:{B:0,E:0,I:0},setupStack:9575,
    bets:{A:200,B:20220,E:9775,I:30670},confirmedAntes:200}),parseCards("Ts Tc"))!;
  expect(q).toMatchObject({kind:"allin",cost:9575,opponents:3,pot:29525});
  const result=fieldDecision(q);
  expect(result.low).toBeLessThan(result.price);
  expect(result.high).toBeGreaterThan(result.price);
  expect(fieldOrder(q,result)).toBe("fold");
  expect(fieldOrder(q,{...result,action:"call"})).toBe("call");
});
