import { expect, test } from "vitest";
import { LiveHistory } from "@/components/live/history";
import { fieldAsk, blindConflict } from "@/strategy/field";
import type { LiveTable } from "@/vision/live-table";

function turn(change: Partial<LiveTable> = {}): LiveTable {
  return {turn:true,ring:{me:2,positions:{A:3,B:4,D:5,E:6,F:7,H:0,I:1}},
    holding:["A","B","D","E","F","I"],rejected:[],setupStack:35700,
    blinds:{format:"torneo",big:4800,small:2400,ante:600},
    amounts:{call:4800},bets:{E:2400,F:4800,I:4800},...change};
}
function back(first: LiveTable, second: LiveTable) {
  const h=new LiveHistory();
  h.observe(first,2);
  for(let i=0;i<5;i++) h.observe({...first,turn:false},2);
  h.observe(second,2);
  return fieldAsk(second,[0,1]);
}
test("23:18:38 el all-in cubre solo hasta 35700 y conserva el dinero muerto",()=>{
  const s=turn({setupStack:26100,holding:["A"],control:"allin",amounts:{},bets:{A:41440,E:2400,F:4800,I:4800}});
  expect(back(turn(),s)).toMatchObject({cost:26100,pot:57300,kind:"allin",opponents:1});
  expect(s.paid).toBe(9600);
});
test("pagar 3200 aunque la sugerencia fuese 3260 exige que cuadren stack y precio",()=>{
  const blinds={format:"torneo" as const,big:1600,small:800,ante:200};
  const first=turn({blinds,amounts:{call:1600},bets:{E:800,F:1600},setupStack:20000});
  const s=turn({blinds,setupStack:16800,holding:["A"],amounts:{call:6400},bets:{A:9600,E:800,F:1600}});
  expect(back(first,s)).toMatchObject({cost:6400,pot:15200});
  expect(s.paid).toBe(3200);
  expect(back(first,{...s,setupStack:16740})).toBeNull();
});
test("23:17:39 ciega parcial solo con evidencia adicional",()=>{
  const s=turn({ring:{me:3,positions:{A:4,B:5,D:6,E:7}},holding:["A","B","D","E"],bets:{D:2400,E:1520}});
  expect(blindConflict(s)).toBe(true);
  expect(fieldAsk({...s,short:["E"],amounts:{call:4800,E:0}},[0,1])).toMatchObject({pot:3920,contested:4560});
});
test("23:13:17 tras pasar contra tres queda un rival y el precio explica el cambio de bote",()=>{
  const h=new LiveHistory();
  const s=turn({setupStack:47670,holding:["B","D","F"],amounts:{stack:47670,call:0,pot:15600}});
  const next=()=>{h.observe(s,5);return fieldAsk(s,[0,1,2,3,4]);};
  next();next();
  s.holding=["B"];
  s.amounts={stack:47670,call:11700,pot:27300};
  expect(next()).toBeNull();
  expect(next()?.cost).toBe(11700);
  s.amounts.pot=27400;
  next();expect(next()).toBeNull();
});

test("vídeo 2, 14 s. Las centésimas de K no sustituyen al precio exacto",()=>{
  const base={ring:null,visibleLevel:true,roundedStack:true,blinds:{format:"torneo" as const,big:1000,small:500,ante:125}};
  const first=turn({...base,setupStack:50070,holding:["B","D","H","I"],bets:{H:1000,I:4938},amounts:{call:4938}});
  const second=turn({...base,setupStack:45130,holding:["D","I"],bets:{D:8375,H:1000,I:8375},amounts:{call:3437}});
  expect(back(first,second)).toMatchObject({pot:22688,cost:3437,opponents:2});
  expect(second.paid).toBe(4938);
  expect(back(first,{...second,paid:undefined,pricePre:false,roundedStack:false})).toBeNull();
});

test("vídeo 1, 92 s. Cuatro rivales, uno no llega a cubrir el all-in",()=>{
  const blinds={format:"torneo" as const,big:800,small:400,ante:100};
  const first=turn({blinds,setupStack:9900,amounts:{call:800},bets:{E:400,F:800,I:800}});
  const second=turn({blinds,setupStack:9100,holding:["A","E","F","I"],control:"allin",
    amounts:{A:0,F:0},bets:{A:9900,E:11500,F:9800,I:11500}});
  expect(back(first,second)).toMatchObject({pot:40300,cost:9100,opponents:4,contested:49000});
  expect(back(first,{...second,amounts:{}})).toBeNull();
});

test("vídeo 3, 38 s. Dos all-ins y una entrada pendiente, sin contar el exceso",()=>{
  const s=turn({ring:{me:5,positions:{B:6,D:7,E:1,F:2,H:3}},holding:["B","D","E","F","H"],
    blinds:{format:"torneo",big:1000,small:500,ante:125},setupStack:7775,control:"allin",
    amounts:{F:0,H:0},bets:{B:500,D:1000,E:1000,F:32310,H:18470}});
  expect(fieldAsk(s,[43,30])).toMatchObject({cost:7775,pot:18050,opponents:3});
  expect(fieldAsk({...s,amounts:{F:0}},[43,30])).toBeNull();
});

test("vídeo 4, sin coste, exigir importes confirmados para evaluar pasar",()=>{
  const s=turn({multiway:true,holding:["E","H","I"],setupStack:6125,
    amounts:{stack:6125,pot:5850,call:0,E:47470,H:42650,I:4145}});
  expect(fieldAsk(s,[50,31,21,33,7])).toMatchObject({cost:0,opponents:3});
  expect(fieldAsk({...s,fieldPending:true},[50,31,21,33,7])).toBeNull();
});
