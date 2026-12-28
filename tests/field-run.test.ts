import { expect, test } from "vitest";
import { FieldRun } from "@/components/live/field-run";
import { fieldAsk, fieldDecision, type FieldAsk } from "@/strategy/field";
import { BarUpdates, foldContext } from "@/components/live/messages";
import { customOpen } from "@/components/live/tournament";
import { loadPreflop } from "@/gto/preflop-data";
import { recoverPosition, type LiveTable } from "@/vision/live-table";

const base: LiveTable = {
  turn:true,ring:{me:3,positions:{A:4,B:5,D:6,E:7,F:0,H:1,I:2}},
  blinds:{small:160,big:320,ante:40,format:"torneo"},setupStack:9895,
  holding:["A","B","D","E","H","I"],rejected:[],
  amounts:{call:1280},bets:{D:160,E:320,H:320,I:1280}
};

test("08:06:48 entrada y subida de 4 BB, sin completar la apuesta de H",async()=>{
  const s={...base,amounts:{...base.amounts,A:8000,B:8000,D:8000,E:8000,F:8000,H:8000,I:8000}};
  expect(customOpen(s,await loadPreflop("torneo-30"))).toBeNull();
  expect(fieldAsk(s,[0,1])).toMatchObject({kind:"raised",opponents:2,pot:2080,cost:1280});
  expect(fieldAsk({...s,bets:{...s.bets,H:160}},[0,1])).toBeNull();
  expect(fieldAsk({...s,bets:{...s.bets,H:1280,I:320}},[0,1])).toBeNull();
});

const jobs: FieldAsk[] = [
  {kind:"postflop",pot:8160,cost:1280,opponents:4,hero:[48,49],board:[2,10,19]},
  {kind:"limp",pot:800,cost:320,opponents:2,hero:[0,21],board:[]},
  {kind:"raised",pot:6895,cost:6415,opponents:1,hero:[48,49],board:[]},
  {kind:"limp",pot:2160,cost:480,opponents:4,hero:[0,21],board:[]}
];
for (const job of jobs) test("fotogramas sin worker, mismas muestras "+job.cost,()=>{
  const run=new FieldRun();
  let ms=0;
  const now=()=>++ms;
  let response;
  for(let i=0;i<15 && !response;i++) response=run.advance(job,now);
  expect(response?.frames).toBeGreaterThan(1);
  expect(response?.result).toEqual(fieldDecision(job));
  expect(run.advance(job,now)).toBeUndefined();
});

test("abandonar trabajo incompleto ante cambio de pago, cartas o fin de turno",()=>{
  const run=new FieldRun();
  let ms=0;
  const now=()=>ms+=15;
  for (const job of [jobs[0],{...jobs[0],cost:2400},null,jobs[1]]) expect(run.advance(job,now)).toBeUndefined();
  expect(run.advance(jobs[2],now)).toBeUndefined();
  expect(run.advance(jobs[2],now)?.result).toEqual(fieldDecision(jobs[2]));
});

test("08:05:14 un parpadeo de la BB no retira el fold, pero sí un precio nuevo",()=>{
  const s: LiveTable={...base,ring:{me:5,positions:{A:6,B:7,D:4}},holding:["A","B"],
    blinds:{small:100,big:200,ante:25,format:"torneo"},bets:{A:100,B:200},observedCall:200,amounts:{call:200}};
  const bar=new BarUpdates(), key=foldContext(s,[1,2]);
  expect(key).toBeTruthy();
  expect(bar.next("Retirarse",0,key)).toBe("Retirarse");
  const brief=foldContext({...s,holding:[],bets:{A:100},rejected:["apuestaB=ilegible"]},[1,2]);
  expect(bar.next("Comprobando…",165,brief)).toBeUndefined();
  expect(bar.next("Comprobando…",426,brief)).toBe("Comprobando…");
  bar.next("Retirarse",600,key);
  expect(bar.next("Comprobando…",650,foldContext({...s,observedCall:500},[1,2]))).toBe("Comprobando…");
  expect(foldContext({...s,holding:["D"]},[1,2])).toBe("");
  expect(foldContext({...s,observedCall:undefined},[1,2])).toBe("");
  expect(foldContext(s,[1,3])).not.toBe(key);
});

test("08:06:01 con ocho puestos confirmados y sin botón, B y D fijan las ciegas",()=>{
  const s: LiveTable={...base,ring:null,visibleLevel:true,unmarkedSeats:["A","B","D","E","F","H","I"],
    holding:["B","D","E","H"],amounts:{call:320},bets:{B:160,D:320,E:320,H:320},setupStack:9935};
  for (const change of [{repeat:true},{visibleLevel:false},{unmarkedSeats:undefined},
    {bets:{B:160,D:320,E:320,H:640}},{amounts:{call:640}},{bets:{B:160,E:320,H:320}}]) {
    const copy={...s,...change};
    recoverPosition(copy);
    expect(copy.ring).toBeNull();
  }
  recoverPosition(s);
  expect(s.ring).toEqual({me:4,positions:{A:5,B:6,D:7,E:0,F:1,H:2,I:3}});
  expect(fieldAsk(s,[0,1])).toMatchObject({cost:320,pot:1120,opponents:3});
});
