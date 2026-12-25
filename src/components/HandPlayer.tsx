"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import type { HandRecord } from "@/vision/hand-tracker";
import { CardFace } from "./CardFace";

const amount = new Intl.NumberFormat("es", { maximumFractionDigits: 2 });

export function readingAt(hands: readonly HandRecord[], time: number) {
  const hand = hands.find((h) => time >= h.start && time <= h.end + 0.1);
  if (!hand) return null;
  const count = hand.streets.findLast((s) => s.time <= time)?.cards ?? 0;
  return { hand, board: hand.board.slice(0, count), pot: hand.pots.findLast((p) => p.time <= time)?.value ?? null };
}

/** Reproduce el video con lo que leyó la app en cada momento, para comprobarlo a simple vista. */
export function HandPlayer({ src, hands, videoRef }: { src: string; hands: readonly HandRecord[]; videoRef: RefObject<HTMLVideoElement | null> }) {
  const [time, setTime] = useState(0);
  const frame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  const follow = () => {
    const video = videoRef.current;
    if (!video) return;
    setTime(video.currentTime);
    cancelAnimationFrame(frame.current);
    if (!video.paused) frame.current = requestAnimationFrame(follow);
  };
  const reading = readingAt(hands, time);
  return (
    <section aria-label="Reproducción" className="flex flex-col gap-3 rounded-2xl bg-panel p-4">
      <video ref={videoRef} src={src} controls muted playsInline preload="metadata" onPlay={follow} onSeeked={follow} onPause={follow} className="mx-auto max-h-[60dvh] rounded-lg" />
      <div className="flex h-9 items-center gap-1" data-testid="reading">
        {reading ? (
          <>
            {reading.hand.hero?.map((c) => <CardFace key={c} card={c} small />)}
            <span className="w-3" />
            {reading.board.map((c) => <CardFace key={c} card={c} small />)}
            {reading.pot !== null && <span className="ml-auto text-sm text-muted tabular-nums">Bote {amount.format(reading.pot)}</span>}
          </>
        ) : (
          <span className="text-sm text-muted">Sin mano en este momento</span>
        )}
      </div>
    </section>
  );
}
