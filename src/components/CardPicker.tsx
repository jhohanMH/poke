"use client";

import { useEffect, useState } from "react";
import { makeCard, type Card } from "@/shared/cards";
import { rankLabel, SUIT_COLORS, SUIT_NAMES, SUIT_SYMBOLS } from "./CardFace";

interface Props {
  used: readonly Card[];
  onPick: (card: Card) => void;
  onClear: () => void;
  onClose: () => void;
}

interface CloseWatcherLike {
  onclose: (() => void) | null;
  destroy(): void;
}

const RANK_ORDER = [12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0];

/** Un toque para el rango y otro para el palo. */
export function CardPicker({ used, onPick, onClear, onClose }: Props) {
  const [rank, setRank] = useState<number | null>(null);
  // En Android, el gesto de volver cierra el selector en vez de salir de la app.
  useEffect(() => {
    const Watcher = (window as { CloseWatcher?: new () => CloseWatcherLike }).CloseWatcher;
    if (!Watcher) return;
    const watcher = new Watcher();
    watcher.onclose = onClose;
    return () => watcher.destroy();
  }, [onClose]);
  return (
    <div role="dialog" aria-label="Elegir carta" className="fixed inset-x-0 bottom-0 z-20 mx-auto max-w-md rounded-t-2xl bg-panel p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-[0_-8px_32px_rgb(0_0_0/0.5)]">
      <div className="grid grid-cols-7 gap-2">
        {RANK_ORDER.map((r) => (
          <button
            key={r}
            type="button"
            onClick={() => setRank(r)}
            aria-pressed={rank === r}
            disabled={[0, 1, 2, 3].every((s) => used.includes(makeCard(r, s)))}
            className={`h-12 rounded-lg text-lg font-semibold disabled:opacity-30 ${rank === r ? "bg-accent text-felt" : "bg-felt"}`}
          >
            {rankLabel(r)}
          </button>
        ))}
        <button type="button" onClick={onClear} className="h-12 rounded-lg bg-felt text-sm text-muted">
          Vaciar
        </button>
      </div>
      <div className="mt-3 grid grid-cols-4 gap-2">
        {[3, 2, 1, 0].map((s) => (
          <button
            key={s}
            type="button"
            aria-label={SUIT_NAMES[s]}
            disabled={rank === null || used.includes(makeCard(rank, s))}
            onClick={() => {
              if (rank === null) return;
              onPick(makeCard(rank, s));
              setRank(null);
            }}
            className={`h-14 rounded-lg bg-paper text-3xl disabled:opacity-30 ${SUIT_COLORS[s]}`}
          >
            {SUIT_SYMBOLS[s]}
          </button>
        ))}
      </div>
      <button type="button" onClick={onClose} className="mt-3 h-11 w-full rounded-lg text-muted">
        Cerrar
      </button>
    </div>
  );
}
