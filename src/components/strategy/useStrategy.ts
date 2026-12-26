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
  /** Tiempo que le queda al cálculo en marcha, en ms, según lo que lleva. */
  const [left, setLeft] = useState<number | null>(null);
  const clock = useRef({ what: "", at: 0, from: 0, done: 0 });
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
    setLeft(null);
  };
  const tick = (next: StrategyStep) => {
    const [what, now] = [next.label + ("street" in next ? next.street : ""), performance.now()];
    const c = clock.current;
    if (c.what !== what || next.done < c.done) clock.current = { what, at: now, from: next.done, done: next.done };
    else c.done = next.done;
    const { at, from } = clock.current;
    // Al principio va más lento de lo que irá: con menos de un 4 % hecho no se dice nada.
    setLeft(next.done - from > 0.04 ? ((now - at) * (1 - next.done)) / (next.done - from) : null);
    setStep(next);
  };
  const send = (request: StrategyRequest) => {
    if (!worker.current) {
      const w = createStrategyWorker();
      w.onmessage = ({ data }: MessageEvent<StrategyResponse>) => {
        if (data.type === "progress") return tick(data.step);
        if (data.type === "ready") return;
        if ((data.type === "spot" || data.type === "live") && data.failed) reportError("estrategia", "La cuenta completa no terminó");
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
  return { send, cancel, step, left, warm };
}

const STREETS: Record<number, string> = { 3: "flop", 4: "turn", 5: "river" };
export function stepText(step: StrategyStep | null): string {
  if (!step) return "Preparando el cálculo…";
  if (step.label === "mesa") return "Resolviendo la mesa…";
  const street = STREETS[step.street];
  return step.label === "leer" ? `Releyendo el ${street}…` : step.label === "resolver" ? `Resolviendo el ${street}…` : "Comparando tus jugadas…";
}
