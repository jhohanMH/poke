import { expect, it } from "vitest";
import { readingAt } from "@/components/HandPlayer";
import { situationAt } from "@/components/RecordingReview";
import { draftFrom, toQuery } from "@/components/strategy/SpotAnalyzer";
import { DEMO_HANDS, DEMO_STEPS, demoScene, scoreDemo } from "@/demo/scenario";
import { buildReport, checks } from "@/diagnostics/report";
import { getDiagnostics, reportError, sanitise } from "@/diagnostics/store";
import { parseCards } from "@/shared/cards";
import { percentiles, Samples } from "@/shared/stats";
import type { SpotQuery } from "@/strategy/protocol";
import { decisionsOf, type PlayedDecision } from "@/vision/decisions";
import { RecordingAnalyzer } from "@/vision/recording-analyzer";
import { drawFrame, toAtlas, toSeats } from "./synthetic";

it("la demostración se lee entera y acompaña al video en cada momento", () => {
  const analyzer = new RecordingAnalyzer();
  let start = 0;
  let next = 0;
  for (const step of DEMO_STEPS) {
    const frame = drawFrame(demoScene(step));
    const [px, seats] = [toAtlas(frame), toSeats(frame)];
    for (start += step.seconds; next / 10 < start - 1e-9; next++) analyzer.push(px, next / 10, next % 2 ? null : seats);
  }
  const hands = analyzer.finish();
  const score = scoreDemo(hands);
  expect(score).toEqual({ hands: 4, expectedHands: 4, cardsCorrect: score.cardsExpected, cardsExpected: 7 + 2 + 6 + 7, actionsCorrect: 11, actionsExpected: 11 });
  expect(hands[0].table).toMatchObject({ dealer: 0, ante: 0, blind: 300, problems: [], winners: [{ seat: 0, amount: 8050 }], shown: [{ seat: 5, cards: parseCards("Jh 8h") }] });
  expect(hands[0].table!.streets.map((s) => [s.street, s.pot])).toEqual([[3, 1650], [4, 3450], [5, 3450]]);
  // Cada decisión propia sale lista para analizar, sin nada de lo que pasó después.
  const decisions = decisionsOf(hands[0]) as PlayedDecision[];
  expect(decisions.map((d) => [d.street, d.played.kind, d.played.to])).toEqual([[3, "bet", 3], [4, "check", 0], [5, "call", 7.67]]);
  expect(decisions[2].told).toBe("Tu puesto: botón. Preflop: CO se retira, tú subes a 2,5, Ciega pequeña se retira, Ciega grande paga 2,5. Flop: Ciega grande pasa, tú apuestas 3, Ciega grande paga 3. Turn: Ciega grande pasa, tú pasas. River: Ciega grande apuesta 7,7.");
  const river = toQuery(draftFrom(decisions[2], situationAt(hands[0], 5).cards)) as SpotQuery;
  expect(river).toMatchObject({ seat: 1, from: 3, pot: 5.5, stack: 28.5, line: [[{ kind: "check" }, { kind: "bet", to: 3 }, { kind: "call", to: 3 }], [{ kind: "check" }, { kind: "check" }], [{ kind: "bet", to: 7.67 }]] });
  expect(decisionsOf(hands[1])).toMatch(/No se pudo seguir/);
  expect(readingAt(hands, 0)).toBeNull();
  expect(readingAt(hands, 7.6)).toMatchObject({ board: parseCards("Kh Qd 9h"), pot: 1650 });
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
