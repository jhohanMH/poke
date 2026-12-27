"use client";

import { useEffect, useSyncExternalStore } from "react";
import { getDiagnostics, getServerDiagnostics, startMonitoring, subscribe, update } from "@/diagnostics/store";

export const useDiagnostics = () => useSyncExternalStore(subscribe, getDiagnostics, getServerDiagnostics);

const format = (x: number | null, unit: string) => (x === null ? `– ${unit}` : `${x.toLocaleString("es", { maximumFractionDigits: 1 })} ${unit}`);

/** Medidor flotante. Contar fotogramas cuesta energía, así que solo funciona mientras está visible. */
export function Meter() {
  const { overlay, fps, engineMs, videoSpeed, frameMs, errors } = useDiagnostics();
  useEffect(startMonitoring, []);
  useEffect(() => {
    if (!overlay) return;
    let frame = 0;
    let count = 0;
    let since = performance.now();
    const tick = (now: number) => {
      count++;
      if (now - since >= 1000) {
        const value = Math.round((count * 1000) / (now - since));
        const { fpsMin } = getDiagnostics();
        update({ fps: value, fpsMin: Math.min(fpsMin ?? value, value) });
        count = 0;
        since = now;
      }
      frame = requestAnimationFrame(tick);
    };
    // Con la app en segundo plano no se pinta: esa pausa no es una caída de rendimiento.
    const restart = () => {
      count = 0;
      since = performance.now();
    };
    document.addEventListener("visibilitychange", restart);
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", restart);
    };
  }, [overlay]);
  if (!overlay) return null;
  return (
    <p aria-hidden data-testid="meter" className="pointer-events-none fixed inset-x-0 top-0 z-30 flex justify-center gap-4 bg-felt/90 px-4 pb-1 pt-[max(0.25rem,env(safe-area-inset-top))] text-xs tabular-nums text-accent">
      <span>{format(fps, "FPS")}</span>
      <span>Motor {format(engineMs, "ms")}</span>
      <span>{videoSpeed === null ? `Video ${format(frameMs, "ms")}` : `Video ${format(videoSpeed, "x")}`}</span>
      <span className={errors.length ? "text-warn" : ""}>Errores {errors.length}</span>
    </p>
  );
}
