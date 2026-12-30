import {test,expect} from "vitest";
import {splitPots} from "@/strategy/pots";
import {icm} from "@/strategy/icm";

test("tres botes, un retirado, antes y devolución de exceso",()=>{
  expect(splitPots([100,300,500,700,300],[4],50)).toEqual({
    layers:[{amount:550,eligible:[0,1,2,3]},{amount:800,eligible:[1,2,3]},{amount:400,eligible:[2,3]}],
    refunds:[0,0,0,200,0]
  });
});

test("conservación y límite elegible para cada jugador",()=>{
  for(let i=1;i<=1000;i++){
    const chips=[i%17+1,i%37+1,i%13+1,i%19+1];
    const {layers,refunds}=splitPots(chips,[3],8);
    expect(layers.reduce((s,l)=>s+l.amount,0)+refunds.reduce((a,b)=>a+b)).toBe(8+chips.reduce((a,b)=>a+b));
    for(let j=0;j<3;j++) expect(layers.reduce((s,l)=>s+(l.eligible.includes(j)?l.amount:0),refunds[j]))
      .toBe(chips.reduce((s,v)=>s+Math.min(chips[j],v),8));
  }
});

test("ICM frente a enumeración de órdenes de llegada",()=>{
  for(let i=1;i<=100;i++){
    const stacks=[i,i%13+1,i%19+1,30,50];
    const prizes=[50,30,20];
    const expected=stacks.map(()=>0);
    function visit(ids:number[],p:number,place:number){
      if(place===prizes.length)return;
      const sum=ids.reduce((s,j)=>s+stacks[j],0);
      for(const id of ids){
        const chance=p*stacks[id]/sum;
        expected[id]+=chance*prizes[place];
        visit(ids.filter(j=>j!==id),chance,place+1);
      }
    }
    visit([0,1,2,3,4],1,0);
    icm(stacks,prizes).forEach((v,j)=>expect(v).toBeCloseTo(expected[j],9));
  }
});
