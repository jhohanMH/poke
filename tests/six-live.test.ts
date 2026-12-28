import { expect, test } from "vitest";
import { LiveHistory } from "@/components/live/history";
import { fieldAsk } from "@/strategy/field";
import { recoverPosition, resolveRows, RIVALS, type LiveTable } from "@/vision/live-table";
import { loadPreflop } from "@/gto/preflop-data";
import { preflopAdvice } from "@/components/live/tournament";
import { parseCards } from "@/shared/cards";

const six = (change:Partial<LiveTable>={}): LiveTable => ({
  ring:null,turn:true,visibleLevel:true,unmarkedSeats:["A","C","E","G","I"],
  blinds:{format:"torneo",small:800,big:1600,ante:200},
  holding:["A","C","E","G","I"],setupStack:22880,rejected:[],
  bets:{G:800,I:1600},amounts:{call:1600},...change
});

test("10:05:09 G/I sitúan al héroe primero en seis plazas, con cartas de prueba",async()=>{
  const s=six();
  recoverPosition(s);
  expect(s.ring).toEqual({me:2,positions:{A:3,C:4,E:5,G:6,I:7}});
  const table=await loadPreflop("torneo-15");
  const [a,b]=parseCards("As Ad");
  expect(preflopAdvice(table,2,[],[a,b],s)?.text).toBeTruthy();
});

test("10:03:51 E/G e I a 3520, y 10:06:44 con 1000 ya aportados",()=>{
  const s=six({holding:["A","E","G","I"],bets:{E:800,G:1600,I:3520},amounts:{call:3520}});
  recoverPosition(s);
  expect(s.ring?.me).toBe(3);
  expect(fieldAsk(s,[0,1])).toMatchObject({kind:"raised",cost:3520,opponents:1});
  const next=six({holding:["A","C"],bets:{A:2000,C:4000},amounts:{call:3000},
    blinds:{format:"torneo",big:2000,small:1000,ante:250}});
  recoverPosition(next);
  expect(next.ring?.me).toBe(6);
});

test("10:01:34 la diferencia acredita la BB, sin atribuir una respuesta a C ni E",()=>{
  const s=six({holding:["C","E","I"],bets:{C:4800,E:4800,I:28000},amounts:{call:26400},setupStack:28000});
  recoverPosition(s);
  expect(s.ring?.me).toBe(7);
  expect(fieldAsk(s,[0,1])).toBeNull();
});

test("no inventar posiciones con datos incompletos o contradictorios",()=>{
  for (const change of [{repeat:true},{visibleLevel:false},{transition:true},{rejected:["apuestaI=ilegible"]},
    {unmarkedSeats:["A","C","G","I"] as LiveTable["holding"]},{amounts:{call:1500}},
    {bets:{E:800,I:1600}},{bets:{G:800,I:1600,A:3200}}]) {
    const s=six(change);
    recoverPosition(s);
    expect(s.ring).toBeNull();
  }
});

test("descartar tinta en D/F solo con dorsos en C/G y sin conflicto de botón",()=>{
  const row=RIVALS.map(r=>({occupied:!"BH".includes(r),holding:"ACEGI".includes(r),dealer:false}));
  const active=()=>resolveRows(row).flatMap((s,i)=>s.occupied?[RIVALS[i]]:[]).join("");
  expect(active()).toBe("ACEGI");
  row[3].dealer=true;
  row[6].holding=false;
  expect(active()).toBe("ACDEFGI");
});

test("10:06:25 flop sin botón, confirmar precio y bloquear una segunda aportación",()=>{
  const h=new LiveHistory();
  function ask(call:number,stack=21080) {
    const s=six({holding:["C"],amounts:{stack,C:12000,pot:5200+call,call},setupStack:stack,bets:{}});
    h.observe(s,5);
    return fieldAsk(s,[0,1,2,3,4]);
  }
  expect(ask(0)).toBeNull();
  expect(ask(1716)).toBeNull();
  expect(ask(1716)).toMatchObject({kind:"postflop",cost:1716,pot:6916,opponents:1});
  expect(ask(2000)).toBeNull();
  expect(ask(2000,19364)).toBeNull();
  expect(ask(2000,19364)).toBeNull();
});
