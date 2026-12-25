"use client";

import { useState } from "react";
import { readCapabilities } from "@/diagnostics/capabilities";
import { testCamera } from "@/diagnostics/camera-test";
import { runFullTest } from "@/diagnostics/full-test";
import { buildReport, checks } from "@/diagnostics/report";
import { getDiagnostics, setOverlay, update } from "@/diagnostics/store";
import { useDiagnostics } from "./Meter";

const FEATURES: Record<string, string> = {
  webWorkers: "Procesos en segundo plano", webCodecs: "Decodificación de video", offscreenCanvas: "Lienzo fuera de pantalla", imageBitmap: "Copia de fotogramas",
  videoFrameCallback: "Aviso por fotograma", camera: "Acceso a la cámara", cameraTrackProcessor: "Lectura directa de cámara", serviceWorker: "Modo sin conexión",
  wakeLock: "Pantalla encendida", shareFiles: "Compartir archivos", webAssembly: "WebAssembly", webGpu: "WebGPU",
};
const button = "h-12 rounded-lg px-4 disabled:opacity-40";

export function DiagnosticsPanel() {
  const d = useDiagnostics();
  const [step, setStep] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const measured = d.benchmark !== null || d.videos.length > 0 || d.camera !== null;

  const run = async (work: () => Promise<void>) => {
    setNotice(null);
    try {
      await work();
    } finally {
      setStep(null);
    }
  };
  const json = async () => {
    // El estado del dispositivo puede haber cambiado desde la prueba (instalación, sin conexión).
    update({ capabilities: await readCapabilities() });
    return JSON.stringify(buildReport(getDiagnostics()), null, 1);
  };
  const fileName = () => `apexpoker-diagnostico-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}`;
  const download = (text: string) => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    link.download = `${fileName()}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
    setNotice("JSON guardado en Descargas.");
  };
  const share = async () => {
    const text = await json();
    // Chrome para Android no deja compartir .json; el mismo contenido como .txt sí.
    const file = [
      new File([text], `${fileName()}.json`, { type: "application/json" }),
      new File([text], `${fileName()}.txt`, { type: "text/plain" }),
    ].find((f) => navigator.canShare?.({ files: [f] }));
    if (!file) return download(text);
    try {
      await navigator.share({ files: [file], title: "Diagnóstico de ApexPoker" });
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError")) download(text);
    }
  };
  const copy = async () => {
    const text = await json();
    try {
      await navigator.clipboard.writeText(text);
      setNotice("Copiado. Pégalo en el chat.");
    } catch {
      download(text);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <section className="flex flex-col gap-3 rounded-2xl bg-panel p-5">
        <h2 className="text-lg font-semibold">Diagnóstico</h2>
        <p className="text-sm text-muted">Mide el motor y la lectura de un video de ejemplo en este teléfono. Tarda alrededor de un minuto; deja la app abierta.</p>
        <button type="button" disabled={step !== null} onClick={() => void run(() => runFullTest(setStep))} className={`${button} bg-accent font-semibold text-felt`}>
          {step ? `${step}…` : "Ejecutar prueba completa"}
        </button>
        <button type="button" disabled={step !== null} onClick={() => void run(async () => { setStep("Cámara"); update({ camera: await testCamera() }); })} className={`${button} bg-felt`}>
          Probar la cámara (3 s)
        </button>
        <label className="flex h-12 items-center justify-between">
          Medidor en pantalla
          <input type="checkbox" role="switch" checked={d.overlay} onChange={(e) => setOverlay(e.target.checked)} className="size-6 accent-accent" />
        </label>
      </section>

      <section aria-label="Resultados" className="flex flex-col gap-3 rounded-2xl bg-panel p-5">
        <h2 className="text-lg font-semibold">Resultados</h2>
        <ul className="flex flex-col gap-3 text-sm">
          {checks(d).map((c) => (
            <li key={c.name} className="grid grid-cols-[1rem_1fr_auto] items-baseline gap-2">
              <span className={c.ok === null ? "text-muted" : c.ok ? "text-accent" : "text-warn"} aria-label={c.ok === null ? "Sin medir" : c.ok ? "Correcto" : "Atención"}>
                {c.ok === null ? "–" : c.ok ? "✓" : "!"}
              </span>
              <span>{c.name}</span>
              <span className="text-right tabular-nums text-muted">{c.value}</span>
            </li>
          ))}
          {d.camera && (
            <li className="grid grid-cols-[1rem_1fr_auto] items-baseline gap-2">
              <span className={d.camera.ok ? "text-accent" : "text-warn"} aria-label={d.camera.ok ? "Correcto" : "Atención"}>{d.camera.ok ? "✓" : "!"}</span>
              <span>Cámara</span>
              <span className="text-right tabular-nums text-muted">{d.camera.ok ? `${d.camera.resolution}, ${d.camera.measuredFps?.toLocaleString("es")} FPS` : d.camera.message}</span>
            </li>
          )}
        </ul>
        <div className="grid grid-cols-3 gap-2">
          <button type="button" disabled={!measured || step !== null} onClick={() => void share()} className={`${button} bg-accent font-semibold text-felt`}>Enviar</button>
          <button type="button" disabled={!measured || step !== null} onClick={() => void copy()} className={`${button} bg-felt`}>Copiar</button>
          <button type="button" disabled={!measured || step !== null} onClick={() => void json().then(download)} className={`${button} bg-felt`}>Guardar</button>
        </div>
        {notice && <p role="status" className="text-sm text-accent">{notice}</p>}
        <p className="text-xs text-muted">
          El JSON incluye modelo, sistema, navegador, tiempos y errores. No incluye cartas, importes, imágenes ni nombres de archivo, y solo sale del teléfono si tú lo envías.
        </p>
      </section>

      {d.capabilities && (
        <section aria-label="Dispositivo" className="flex flex-col gap-3 rounded-2xl bg-panel p-5 text-sm">
          <h2 className="text-lg font-semibold">Dispositivo</h2>
          <p className="text-muted">
            {[d.capabilities.device.model, d.capabilities.device.platform, d.capabilities.device.browser, d.capabilities.device.gpu].filter(Boolean).join(" · ")}
          </p>
          <ul className="grid grid-cols-2 gap-x-4 gap-y-2">
            {Object.entries(FEATURES).map(([key, name]) => (
              <li key={key} className={d.capabilities!.features[key] ? "" : "text-muted line-through"}>{name}</li>
            ))}
          </ul>
        </section>
      )}

      {d.errors.length > 0 && (
        <section aria-label="Errores" className="flex flex-col gap-2 rounded-2xl bg-panel p-5 text-sm">
          <h2 className="text-lg font-semibold">Errores</h2>
          <ul className="flex flex-col gap-2">
            {d.errors.map((e, i) => (
              <li key={i} className="break-words"><span className="text-muted tabular-nums">{e.seconds} s, {e.source}:</span> {e.message}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
