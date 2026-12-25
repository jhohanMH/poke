"use client";

import { useEffect, useRef, useState } from "react";
import { createVisionWorker } from "@/vision/client";
import type { AmountEvent, HandRecord } from "@/vision/hand-tracker";
import type { VisionRequest, VisionResponse } from "@/vision/protocol";
import { SLOTS } from "@/shared/cards";
import { CardFace } from "./CardFace";
import { EMPTY_SITUATION, type Situation } from "./Trainer";

type Status =
  | { kind: "idle" }
  | { kind: "running"; time: number; duration: number }
  | { kind: "done"; seconds: number }
  | { kind: "error"; message: string };

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const amount = new Intl.NumberFormat("es", { maximumFractionDigits: 2 });
const STREETS: Record<number, string> = { 0: "Preflop", 3: "Flop", 4: "Turn", 5: "River" };

/** Lo visible al empezar una calle. Lo que hay que pagar no se lee: lo escribe el usuario. */
export function situationAt(hand: HandRecord, count: number): Situation {
  const since = (count && hand.streets.find((s) => s.cards >= count)?.time) || hand.start;
  const until = hand.streets.find((s) => s.cards > count)?.time ?? hand.end;
  // El importe vigente al salir la carta. El bote cambia unas décimas antes de confirmarse la calle.
  const inForce = (list: AmountEvent[]) =>
    (list.filter((p) => p.time <= since + 0.5).at(-1) ?? list.find((p) => p.time < until))?.value ?? 0;
  const board = hand.board.slice(0, count);
  return {
    cards: Object.fromEntries(SLOTS.map((s, i) => [s, (i < 2 ? hand.hero?.[i] : board[i - 2]) ?? null])) as Situation["cards"],
    table: {
      ...EMPTY_SITUATION.table,
      toCall: 0,
      pot: inForce(hand.pots),
      effectiveStack: inForce(hand.stacks),
    },
  };
}

export function RecordingReview({ onStudy }: { onStudy: (s: Situation) => void }) {
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [hands, setHands] = useState<HandRecord[]>([]);
  const worker = useRef<Worker | null>(null);
  const job = useRef(0);

  useEffect(() => {
    const vision = createVisionWorker();
    vision.onmessage = ({ data }: MessageEvent<VisionResponse>) => {
      if (data.type === "ready" || data.id !== job.current) return;
      if (data.type === "error") return setStatus({ kind: "error", message: data.message });
      setHands(data.hands);
      setStatus(
        data.type === "progress"
          ? { kind: "running", time: data.time, duration: data.duration }
          : { kind: "done", seconds: data.elapsedMs / 1000 },
      );
    };
    vision.onerror = () => setStatus({ kind: "error", message: "El lector de video se detuvo. Vuelve a intentarlo." });
    worker.current = vision;
    return () => vision.terminate();
  }, []);

  const send = (request: VisionRequest) => worker.current?.postMessage(request);
  const start = (file: File) => {
    setHands([]);
    setStatus({ kind: "running", time: 0, duration: 0 });
    send({ type: "analyse", id: ++job.current, file });
  };
  const cancel = () => {
    job.current++;
    send({ type: "cancel" });
    setStatus({ kind: "idle" });
  };

  return (
    <div className="flex flex-col gap-4">
      <section className="flex flex-col gap-3 rounded-2xl bg-panel p-5">
        <h2 className="text-lg font-semibold">Revisar una grabación</h2>
        <p className="text-sm text-muted">
          Elige un video de una sesión ya terminada de BCPoker en vertical. Se procesa en este dispositivo y no se envía a ningún sitio.
        </p>
        {status.kind === "running" ? (
          <>
            <progress max={status.duration || 1} value={status.time} className="h-2 w-full accent-accent" aria-label="Progreso" />
            <p className="text-sm tabular-nums">{status.duration ? `${clock(status.time)} de ${clock(status.duration)}` : "Abriendo el video"}</p>
            <button type="button" onClick={cancel} className="h-11 rounded-lg bg-felt">Detener</button>
          </>
        ) : (
          <label className="flex h-12 cursor-pointer items-center justify-center rounded-lg bg-accent font-semibold text-felt focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ink">
            Elegir video
            <input
              type="file"
              accept="video/mp4,video/quicktime,video/webm"
              className="sr-only"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) start(file);
                e.target.value = "";
              }}
            />
          </label>
        )}
        {status.kind === "error" && <p role="alert" className="text-sm text-warn">{status.message}</p>}
        {status.kind === "done" && (
          <p role="status" className="text-sm">
            {hands.length ? `${hands.length} ${hands.length === 1 ? "mano encontrada" : "manos encontradas"} en ${amount.format(status.seconds)} s.` : "No se encontró ninguna mano en el video."}
          </p>
        )}
      </section>
      <ol className="flex flex-col gap-3" aria-label="Manos">
        {hands.map((h) => (
          <li key={h.start} className="flex flex-col gap-3 rounded-2xl bg-panel p-4">
            <div className="flex items-center justify-between text-sm text-muted tabular-nums">
              <span>{clock(h.start)} a {clock(h.end)}</span>
              {h.pots.length > 0 && <span>Bote máximo: {amount.format(Math.max(...h.pots.map((p) => p.value)))}</span>}
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {h.hero ? h.hero.map((c) => <CardFace key={c} card={c} small />) : <span className="text-sm text-muted">Sin cartas propias</span>}
              <span className="w-3" />
              {h.board.map((c) => <CardFace key={c} card={c} small />)}
            </div>
            {h.conflicts > 0 && <p className="text-sm text-warn">Lectura dudosa: compruébala en el video.</p>}
            {h.hero && (
              <div className="flex flex-wrap gap-2">
                {[0, 3, 4, 5].filter((n) => n <= h.board.length).map((n) => (
                  <button key={n} type="button" onClick={() => onStudy(situationAt(h, n))} className="h-11 rounded-lg bg-felt px-4 text-sm">
                    {STREETS[n]}
                  </button>
                ))}
              </div>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}
