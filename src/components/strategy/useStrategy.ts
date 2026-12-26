"use client";

import { useEffect, useRef, useState } from "react";
import { reportError } from "@/diagnostics/store";
import { createStrategyWorker } from "@/strategy/client";
import type { StrategyRequest, StrategyResponse, StrategyStep } from "@/strategy/protocol";

/**
 * Un worker de estrategia por pantalla, creado al primer uso. Un cálculo de varios segundos no se
 * puede interrumpir desde fuera: para cancelarlo se apaga el worker y se enciende otro.
 */
export function useStrategy(onMessage: (message: StrategyResponse) => void) {
  const [step, setStep] = useState<StrategyStep | null>(null);
  const worker = useRef<Worker | null>(null);
  const listener = useRef(onMessage);
  useEffect(() => {
    listener.current = onMessage;
  }, [onMessage]);
  useEffect(() => () => worker.current?.terminate(), []);

  const cancel = () => {
    worker.current?.terminate();
    worker.current = null;
    setStep(null);
  };
  const send = (request: StrategyRequest) => {
    if (!worker.current) {
      const w = createStrategyWorker();
      w.onmessage = ({ data }: MessageEvent<StrategyResponse>) => {
        if (data.type === "progress") return setStep(data.step);
        if (data.type === "ready") return;
        if (data.type !== "round") setStep(null);
        listener.current(data);
      };
      w.onerror = (e) => {
        reportError("estrategia", e.message);
        cancel();
        listener.current({ type: "error", id: null, message: "El cálculo se detuvo. Vuelve a intentarlo." });
      };
      worker.current = w;
    }
    worker.current.postMessage(request);
  };
  /** El motor tarda un momento en arrancar: conviene pedirlo antes de la primera pregunta. */
  const warm = () => {
    if (!worker.current) send({ type: "warm" });
  };
  return { send, cancel, step, warm };
}

const STREETS: Record<number, string> = { 3: "flop", 4: "turn", 5: "river" };
export function stepText(step: StrategyStep | null): string {
  if (!step) return "Preparando el cálculo…";
  if (step.label === "mesa") return "Resolviendo la mesa…";
  const street = STREETS[step.street];
  return step.label === "leer" ? `Releyendo el ${street}…` : step.label === "resolver" ? `Resolviendo el ${street}…` : "Comparando tus jugadas…";
}
