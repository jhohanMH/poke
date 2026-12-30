import { expect, test } from "vitest";
import { LiveReader } from "@/components/live/Capture";
import { EMPTY } from "@/vision/card-reader";

function frame(count: number, confidence = 1) {
  return Array.from({ length: 7 }, (_, card) => card < count
    ? { card, present: true, confidence, dimmed: false }
    : EMPTY);
}

test("espera votos, marca lecturas débiles y reinicia al desaparecer el tablero estable", () => {
  const reader = new LiveReader();
  for (let t = 0; t < 1500; t += 125) reader.push(frame(5), t);
  expect(reader.push(frame(5), 1500)?.[0]).toEqual({ card: 0, uncertain: false, confidence: 1 });
  expect(reader.push(frame(5, 0.89), 1625)?.[0].uncertain).toBe(true);
  expect(reader.push(frame(2), 1750)).not.toBeNull();
  expect(reader.push(frame(2), 2000)).toBeNull();
  expect(reader.push(frame(2), 2125)?.[0].card).toBeNull();
});

test("el puente rechaza fotogramas y tamaños distintos del perfil de recortes", () => {
  const reader = new LiveReader();
  expect(() => reader.decode({ id: "1", crops: [""] })).toThrow();
  expect(() => reader.decode({ id: "2", crops: Array(7).fill("") })).toThrow();
});

test("el flop apilado no confirma una carta transitoria de 375 ms",()=>{
  const reader=new LiveReader();
  for(let t=0;t<500;t+=125) expect(reader.push(frame(5),t)?.[2].card).toBeNull();
  const final=frame(5);
  final[2]={...final[2],card:20};
  for(let t=500;t<1000;t+=125) expect(reader.push(final,t)?.[2].card).toBeNull();
  expect(reader.push(final,1000)?.[2].card).toBe(20);
});
