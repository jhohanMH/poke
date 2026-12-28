import { expect, test } from "vitest";
import { parseBlinds } from "@/vision/blinds";
import { TableReader, type LiveTable, type Rival } from "@/vision/live-table";
import { nearest } from "@/gto/preflop-data";
import { blindConflict, fieldAsk } from "@/strategy/field";

const snapshot = (me:number, positions:Record<string,number>, holding:string, bets:Record<string,number>, call:number, stack:number):LiveTable => ({
  turn:true, blinds:parseBlinds("Ciega actual: 400/800(100)")!, rejected:[],
  ring:{me,positions}, holding:holding.split("") as Rival[], bets, amounts:{call}, setupStack:stack,
});

const cases = [
  ["00:07:19",snapshot(6,{B:7,D:1,E:2,F:3,H:4,I:5},"B",{B:2000},1000,62720),2000,30],
  ["00:07:47",snapshot(5,{B:6,D:7,E:1,F:2,H:3,I:4},"BD",{B:1200,D:2400},2400,60460),2400,30],
  ["00:10:15",snapshot(2,{A:3,B:4,D:5,E:6,F:7,H:0,I:1},"ABDEF",{E:1600,F:3200},3200,71620),3200,20],
  ["00:11:09",snapshot(1,{A:2,B:3,D:4,E:5,F:6,H:7,I:0},"ABDEFH",{F:1600,H:3200},3200,71220),3200,20],
  ["00:12:19",snapshot(0,{A:1,B:2,D:3,E:4,F:5,H:6,I:7},"ABDEFHI",{H:1600,I:3200},3200,78820),3200,30],
  ["00:17:09",snapshot(5,{A:6,B:7,D:0,E:1,F:2,H:3,I:4},"ABFH",{A:2400,B:4800,F:14400,H:14400},14400,78170),4800,15],
] as const;
for (const [time,s,big,depth] of cases) test(time+" contrasta los puestos y el pago",()=>{
  const reader = new TableReader();
  const first = {...s}, second = {...s};
  expect(blindConflict(first)).toBe(true);
  reader.reconcile(first,2);
  expect(first.pendingLevel).toBe(true);
  reader.reconcile(second,2);
  expect(second.blinds).toMatchObject({big,small:big/2,inferred:true});
  expect(blindConflict(second)).toBe(false);
  expect(nearest("torneo",second.depth!).stack).toBe(depth);
  if (big===4800) expect(fieldAsk(second,[0,1])).toMatchObject({cost:14400,opponents:2,kind:"raised"});
});

test("no inferir nivel por una subida, un all-in parcial o una posición dudosa",()=>{
  const base=cases[1][1];
  for(const s of [
    snapshot(5,{B:6,D:7,E:2,F:3,I:4},"B",{B:980},4000,86750),
    snapshot(3,{A:4,B:5,D:6,E:7,H:1,I:2},"ABDEH",{D:2400,E:820,H:4800},4800,76970),
    snapshot(2,{A:3,B:4,D:5,H:6,I:7},"ABDH",{H:6400},6400,76170),
    {...base,ring:null},{...base,turn:false},{...base,visibleLevel:true},{...base,repeat:true},
    {...base,amounts:{call:4800}},{...base,rejected:["apuestaH=ilegible"]},
    {...base,blinds:parseBlinds("Ciega: 0.02/0.05")!}
  ]) {
    const reader=new TableReader();
    for(let i=0;i<4;i++) {
      const copy={...s};
      reader.reconcile(copy,2);
      expect(copy.blinds?.inferred).toBeUndefined();
      expect(copy.pendingLevel).toBeUndefined();
    }
  }
});

test("sin arrastrar evidencia de otra mano o calle",()=>{
  const reader=new TableReader();
  const s=cases[1][1];
  reader.reconcile({...s},2);
  reader.newHand();
  reader.reconcile({...s},2);
  reader.reconcile({...s},5);
  const next={...s};
  reader.reconcile(next,2);
  expect(next.pendingLevel).toBe(true);
});

test("millares en las dos ciegas y el ante, sin aceptar grupos incompletos",()=>{
  expect(parseBlinds("Ciega actual: 4.000/8,000(1.000)")).toMatchObject({small:4000,big:8000,ante:1000});
  expect(parseBlinds("Ciega actual: 4.00/8.00(1)")).toBeNull();
});
