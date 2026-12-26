import { expect, it } from "vitest";
import { readingAt } from "@/components/HandPlayer";
import { DEMO_HANDS, DEMO_STEPS, demoCards, scoreDemo } from "@/demo/scenario";
import { buildReport, checks } from "@/diagnostics/report";
import { getDiagnostics, reportError, sanitise } from "@/diagnostics/store";
import { parseCards } from "@/shared/cards";
import { percentiles, Samples } from "@/shared/stats";
import { RecordingAnalyzer } from "@/vision/recording-analyzer";
import { drawFrame, toAtlas } from "./synthetic";

it("la demostración se lee entera y acompaña al video en cada momento", () => {
  const analyzer = new RecordingAnalyzer();
  let start = 0;
  let next = 0;
  for (const step of DEMO_STEPS) {
    const px = toAtlas(drawFrame({ cards: demoCards(step), dimmed: step.dimmed, highlighted: step.highlighted, pot: step.pot, stack: step.stack, table: true }));
    for (start += step.seconds; next / 10 < start - 1e-9; next++) analyzer.push(px, next / 10);
  }
  const score = scoreDemo(analyzer.hands);
  expect(score).toEqual({ hands: 4, expectedHands: 4, cardsCorrect: score.cardsExpected, cardsExpected: 7 + 2 + 6 + 7 });
  expect(readingAt(analyzer.hands, 0)).toBeNull();
  expect(readingAt(analyzer.hands, 4)).toMatchObject({ board: parseCards("Kh Qd 9h"), pot: 4200 });
}, 30_000);

it("puntúa las lecturas incompletas", () => {
  expect(scoreDemo([]).cardsCorrect).toBe(0);
  expect(scoreDemo([{ hero: DEMO_HANDS[0].hero, board: [] }])).toMatchObject({ hands: 1, cardsCorrect: 2 });
});

it("resume muestras y descarta las antiguas", () => {
  expect(percentiles([])).toBeNull();
  expect(percentiles([3, 1, 2])).toEqual({ n: 3, p50: 2, p95: 3, p99: 3, max: 3 });
  const s = new Samples(2);
  [100, 1, 2].forEach((x) => s.push(x));
  expect(s.summary()).toMatchObject({ n: 2, max: 2 });
});

it("el informe no arrastra direcciones ni permisos de acceso", () => {
  expect(sanitise("Falló https://x.vercel.app/a/b.js?_vercel_share=secreto#k en (blob:https://x.vercel.app/123)")).toBe("Falló /a/b.js en (/123)");
  reportError("prueba", new Error("GET https://x.vercel.app/?_vercel_share=secreto"));
  const text = JSON.stringify(buildReport(getDiagnostics(), new Date(0)));
  expect(text).not.toMatch(/secreto|vercel\.app/);
  expect(text).toContain("1970-01-01");
});

it("distingue lo no medido de lo fallido", () => {
  const list = checks(getDiagnostics());
  expect(list.find((c) => c.name.startsWith("Flop"))).toMatchObject({ ok: null, value: "sin medir" });
  expect(list.find((c) => c.name === "Errores")).toMatchObject({ ok: false, value: "1" });
});
