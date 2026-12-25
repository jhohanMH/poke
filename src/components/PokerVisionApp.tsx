"use client";

import { useEffect, useState } from "react";
import { SLOTS } from "@/shared/cards";
import { createVisionWorker } from "@/vision/client";
import type { VisionResponse } from "@/vision/protocol";
import { createEngineWorker } from "@/worker/client";
import type { EngineResponse } from "@/worker/protocol";

/** Esqueleto: solo comprueba que ambos workers arrancan. */
export function PokerVisionApp() {
  const [engineReady, setEngineReady] = useState(false);
  const [visionReady, setVisionReady] = useState(false);

  useEffect(() => {
    const engine = createEngineWorker();
    const vision = createVisionWorker();
    engine.onmessage = ({ data }: MessageEvent<EngineResponse>) => {
      if (data.type === "ready") setEngineReady(true);
    };
    vision.onmessage = ({ data }: MessageEvent<VisionResponse>) => {
      if (data.type === "ready") setVisionReady(true);
    };
    return () => {
      engine.terminate();
      vision.terminate();
    };
  }, []);

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-6 p-6">
      <h1 className="text-2xl font-semibold">ApexPoker Vision</h1>
      <dl className="grid grid-cols-[1fr_auto] gap-y-3 rounded-2xl bg-panel p-5">
        <dt className="text-muted">Motor matemático</dt>
        <dd className={engineReady ? "text-accent" : ""}>{engineReady ? "Listo" : "Iniciando"}</dd>
        <dt className="text-muted">Visión</dt>
        <dd className={visionReady ? "text-accent" : ""}>{visionReady ? "Listo" : "Iniciando"}</dd>
        <dt className="text-muted">Zonas de encuadre</dt>
        <dd>{SLOTS.length}</dd>
      </dl>
    </main>
  );
}
