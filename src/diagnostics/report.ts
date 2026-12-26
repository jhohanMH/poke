import { BUDGET } from "@/strategy/protocol";
import { samples, type Diagnostics } from "./store";

export interface Check {
  name: string;
  ok: boolean | null;
  value: string;
}

const ms = (x: number | undefined) => (x === undefined ? "sin medir" : `${x.toLocaleString("es", { maximumFractionDigits: 1 })} ms`);

/** Presupuestos de CLAUDE.md aplicados a lo medido. `null` = todavía sin medir. */
export function checks(d: Diagnostics): Check[] {
  const c = d.capabilities;
  const demo = d.videos.findLast((v) => v.source === "demo");
  const last = d.videos[d.videos.length - 1];
  const under = (value: number | undefined, limit: number) => (value === undefined ? null : value <= limit);
  const decision = samples.decision.summary();
  const frame = last?.stats.readAndAnalyseMs?.p95;
  return [
    { name: "Conexión segura (HTTPS)", ok: c && c.features.https, value: c ? (c.features.https ? "Sí" : "No") : "sin medir" },
    { name: "Disponible sin conexión", ok: c && c.offlineReady, value: c ? (c.offlineReady ? "Sí" : "Aún no: recarga la página") : "sin medir" },
    { name: "H.264 con preferencia de hardware", ok: c && c.codecs.h264.hardware, value: c ? (c.codecs.h264.hardware ? "Sí" : c.codecs.h264.supported ? "Sin confirmar" : "No admitido") : "sin medir" },
    { name: "10.000 simulaciones, 8 rivales (p95)", ok: under(d.benchmark?.mc10k8Rivals.p95, 40), value: ms(d.benchmark?.mc10k8Rivals.p95) },
    { name: "Flop exacto (p95)", ok: under(d.benchmark?.exactFlop.p95, 100), value: ms(d.benchmark?.exactFlop.p95) },
    ...(["flop", "turn", "river"] as const).map((street) => ({ name: `Qué jugada es mejor en el ${street}`, ok: under(d.strategy?.quick[street].ms, BUDGET), value: ms(d.strategy?.quick[street].ms) })),
    { name: "La cifra de un turn", ok: under(d.strategy?.turn.ms, 15_000), value: ms(d.strategy?.turn.ms) },
    { name: "Cartas de la demo leídas bien", ok: demo?.score ? demo.score.cardsCorrect === demo.score.cardsExpected && demo.score.hands === demo.score.expectedHands : null, value: demo?.score ? `${demo.score.cardsCorrect} de ${demo.score.cardsExpected}` : "sin medir" },
    { name: "Acciones de la demo leídas bien", ok: demo?.score ? demo.score.actionsCorrect === demo.score.actionsExpected : null, value: demo?.score ? `${demo.score.actionsCorrect} de ${demo.score.actionsExpected}` : "sin medir" },
    { name: "Velocidad de análisis", ok: last ? last.stats.speed >= 1 : null, value: last ? `${last.stats.speed.toLocaleString("es")} veces el tiempo real` : "sin medir" },
    { name: "Copia y análisis por fotograma (p95)", ok: under(frame, 15), value: ms(frame) },
    { name: "Calculadora manual (p95)", ok: under(decision?.p95, 100), value: ms(decision?.p95) },
    { name: "Errores", ok: d.errors.length === 0, value: String(d.errors.length) },
  ];
}

/** Resultado para enviar. No incluye cartas, importes, nombres de archivo ni direcciones. */
export function buildReport(d: Diagnostics, now = new Date()) {
  const memory = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
  return {
    format: "apexpoker-diagnostico/3",
    generatedAt: now.toISOString(),
    build: process.env.NEXT_PUBLIC_BUILD ?? "local",
    checks: checks(d),
    capabilities: d.capabilities,
    interface: {
      fps: d.fps, fpsMin: d.fpsMin, longTasks: d.longTasks, tapMs: samples.tap.summary(), decisionMs: samples.decision.summary(),
      engineMs: samples.engine.summary(), pageHeapMb: memory ? Math.round(memory.usedJSHeapSize / 1048576) : null,
    },
    benchmark: d.benchmark,
    benchmarkAfterVideo: d.benchmarkAfter,
    strategy: d.strategy,
    videos: d.videos,
    camera: d.camera,
    errors: d.errors,
  };
}
