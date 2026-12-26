import { describe, expect, it } from "vitest";
import { solve } from "@/coach/solve";
import { PAIRS, SPOTS } from "@/coach/spots";
import { situationAt } from "@/components/RecordingReview";
import { toRequest } from "@/components/Trainer";
import { Stabilizer } from "@/vision/stabilizer";
import { HandTracker } from "@/vision/hand-tracker";
import { getDiagnostics } from "@/diagnostics/store";
import { checks } from "@/diagnostics/report";
import { percentiles } from "@/shared/stats";
import type { VisionStats } from "@/vision/protocol";

describe("entrenamiento sin conocer el resultado", () => {
  const solutions = SPOTS.map(solve);
  const best = solutions.map((s) => s.lines.findIndex((l) => l.ev === s.best));
  it("distingue las dos lecturas en cada una de las doce manos", () => {
    expect(best).toEqual([1,0,1,1,0,1,2,1,1,0,0,0, 0,1,2,0,1,0,0,0,2,1,1,1]);
    PAIRS.forEach((_, i) => expect(best[i]).not.toBe(best[i + PAIRS.length]));
  });
  it("los empates, los bloqueadores y las frecuencias cambian el valor", () => {
    expect(solutions[0].target).toBeCloseTo(1/3);
    expect(solutions[0].lines[1].ev).toBeCloseTo(4);
    expect(solutions[12].lines[1].ev).toBeCloseTo(-5);
    expect(solutions[5].mass - solutions[17].mass).toBe(2);
    expect(solutions[7].equity).toBeCloseTo(0.5 * 15 / 27);
    expect(solutions[1].equity).toBeCloseTo(7 / 44);
  });
  it("mide el farol puro y el valor de pasar detrás", () => {
    expect(solutions[6].lines[2].ev).toBeCloseTo(2);
    expect(solutions[6].lines[2].foldRate).toBeCloseTo(30 / 54);
    expect(solutions[2].lines[0].ev).toBeCloseTo(18.6);
    expect(solutions[2].lines[1].ev).toBeCloseTo(23);
    expect(solutions[14].lines[2].ev).toBeCloseTo(24.6);
  });
  it("si nunca pagan gana el bote y si todos pagan conserva el riesgo", () => {
    const s = solve({ ...SPOTS[2], model: { kind:"attack", range:"88", small:"", large:"88" } });
    expect(s.lines.map((l) => l.ev)).toEqual([0,24,-24]);
  });
  it("rechaza apostar con cartas pendientes o duplicadas", () => {
    expect(() => solve({ ...SPOTS[2], board:"7c 5h 2c" })).toThrow();
    expect(() => solve({ ...SPOTS[2], hero:"Qc Ah" })).toThrow();
  });
});

describe("integridad al importar un video", () => {
  const run = (rows: [number, number | null][]) => {
    const t = new HandTracker();
    rows.forEach(([h, v], time) => t.push({ time, cards:[h, 8, null, null, null, null, null], pot:v, stack:v }));
    return t.hands;
  };
  it("100, ilegible, 100 no confirma ni el bote ni el stack", () => {
    const [hand] = run([[1,100],[1,null],[1,100]]);
    expect(hand.pots).toEqual([]);
    expect(hand.stacks).toEqual([]);
  });
  it("la mano nueva empieza sin candidatos de la anterior", () => {
    const hands = run([[1,120],[2,120],[2,120]]);
    expect(hands[1].pots).toEqual([{time:1,value:120}]);
    expect(hands[1].stacks).toEqual(hands[1].pots);
  });
  it("separa las hipótesis y evita tomar importes del futuro", () => {
    const [h] = run([[1,null],[1,200],[1,200]]);
    const s = situationAt(h,0);
    expect(s.review).toMatchObject({ confirmed:false, pot:null, stack:null });
    expect(toRequest(s,1)).toBeNull();
    const v = situationAt(run([[1,50],[1,50]])[0],0);
    expect(toRequest(v,1)).toBeNull();
    expect(toRequest({...v, review:{...v.review!,confirmed:true}},1)).toMatchObject({pot:50});
  });
  it("un fotograma ilegible interrumpe la confirmación de una carta nueva", () => {
    const s = new Stabilizer(1);
    const run = (card: number | null, time:number) => s.push([{ card, confidence:1, dimmed:false, present:true }],time)[0];
    expect([run(7,0),run(null,200),run(7,300),run(7,600)]).toEqual([null,null,null,7]);
  });
  it("el p95 del informe usa sumas emparejadas", () => {
    const stats = {speed: 1, readMs: percentiles([1,10]), analyseMs: percentiles([10,1]), readAndAnalyseMs:percentiles([11,11])} as VisionStats;
    const list = checks({...getDiagnostics(), videos:[{source:"archivo",hands:0,conflicts:0,doubts:0,score:null,stats}]});
    expect(list.find((c)=>c.name.startsWith("Copia y análisis"))).toMatchObject({value:"11 ms",ok:true});
  });
});
