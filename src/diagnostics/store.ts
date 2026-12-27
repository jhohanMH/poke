import type { DemoScore } from "@/demo/scenario";
import { Samples } from "@/shared/stats";
import type { StrategyBenchmark } from "@/strategy/benchmark";
import type { VisionStats } from "@/vision/protocol";
import type { EngineBenchmark } from "@/worker/protocol";
import type { CameraTest } from "./camera-test";
import type { Capabilities } from "./capabilities";

export interface ErrorEntry {
  seconds: number;
  source: string;
  message: string;
}

export interface VideoRun {
  source: "demo" | "archivo";
  hands: number;
  conflicts: number;
  /** Cartas marcadas como dudosas. */
  doubts: number;
  stats: VisionStats;
  score: DemoScore | null;
}

export interface Diagnostics {
  overlay: boolean;
  fps: number | null;
  fpsMin: number | null;
  engineMs: number | null;
  videoSpeed: number | null;
  frameMs: number | null;
  errors: readonly ErrorEntry[];
  longTasks: number;
  capabilities: Capabilities | null;
  benchmark: EngineBenchmark | null;
  /** Segunda medida tras analizar video: si empeora mucho, el móvil se está calentando. */
  benchmarkAfter: EngineBenchmark | null;
  strategy: StrategyBenchmark | null;
  videos: readonly VideoRun[];
  camera: CameraTest | null;
}

const OVERLAY_KEY = "apexpoker:medidor";
let state: Diagnostics = {
  overlay: false, fps: null, fpsMin: null, engineMs: null, videoSpeed: null, frameMs: null, errors: [], longTasks: 0,
  capabilities: null, benchmark: null, benchmarkAfter: null, strategy: null, videos: [], camera: null,
};
const initial = state;
const listeners = new Set<() => void>();

export const samples = {
  /** Cálculo dentro del worker. */
  engine: new Samples(),
  /** Desde el cambio en la mesa hasta que el resultado está pintado. */
  decision: new Samples(),
  /** Respuesta de la interfaz a cada toque (Event Timing). */
  tap: new Samples(),
};

export const getDiagnostics = () => state;
export const getServerDiagnostics = () => initial;
export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
export function update(patch: Partial<Diagnostics>) {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

/** Sin parámetros de URL: pueden llevar el permiso temporal de acceso al despliegue. */
export const sanitise = (text: string) =>
  text.replace(/(?:blob:)?(?:https?|file):\/\/[^\s/)"']*([^\s?#)"']*)[^\s)"']*/g, (_url, path: string) => path || "/").slice(0, 300);

export function reportError(source: string, error: unknown) {
  const message = sanitise(error instanceof Error ? error.message : String(error));
  if (state.errors.length < 50) update({ errors: [...state.errors, { seconds: Math.round(performance.now() / 100) / 10, source, message }] });
}

export function setOverlay(overlay: boolean) {
  update({ overlay, fpsMin: null });
  try {
    localStorage.setItem(OVERLAY_KEY, overlay ? "1" : "0");
  } catch {
    // Sin almacenamiento (modo privado) el ajuste dura lo que dure la sesión.
  }
}

/** Vigilancia ligera y permanente: solo escucha avisos del navegador. */
export function startMonitoring(): () => void {
  try {
    if (localStorage.getItem(OVERLAY_KEY) === "1") update({ overlay: true });
  } catch {
    // Ver setOverlay.
  }
  const onError = (e: ErrorEvent) => reportError("página", e.message);
  const onRejection = (e: PromiseRejectionEvent) => reportError("promesa", e.reason);
  const onViolation = (e: SecurityPolicyViolationEvent) => reportError("bloqueo de seguridad", `${e.effectiveDirective} ${e.blockedURI}`);
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  document.addEventListener("securitypolicyviolation", onViolation);
  const observers: PerformanceObserver[] = [];
  const observe = (type: string, use: (entries: PerformanceEntryList) => void, extra = {}) => {
    if (!PerformanceObserver.supportedEntryTypes?.includes(type)) return;
    const o = new PerformanceObserver((list) => use(list.getEntries()));
    o.observe({ type, buffered: true, ...extra });
    observers.push(o);
  };
  observe("longtask", (list) => update({ longTasks: state.longTasks + list.length }));
  observe("event", (list) => {
    for (const e of list as (PerformanceEntry & { interactionId?: number })[]) if (e.interactionId) samples.tap.push(e.duration);
  }, { durationThreshold: 16 });
  return () => {
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
    document.removeEventListener("securitypolicyviolation", onViolation);
    for (const o of observers) o.disconnect();
  };
}
