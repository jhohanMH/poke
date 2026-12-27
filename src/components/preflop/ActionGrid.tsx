"use client";

import { useState } from "react";
import { CLASS_NAMES } from "@/gto/hand-index";
import { shareOf, type PreflopKind, type PreflopSpot } from "@/gto/preflop-tables";
import { num, pct } from "@/strategy/voice";

const COLORS: Record<PreflopKind, string> = { allin: "#e24d8b", raise: "#d28e05", call: "#338ced", fold: "transparent" };
const hand = (c: number) => CLASS_NAMES[c].replaceAll("T", "10");
/** «Subir a 2,3». `check` cuando no hay nada que pagar. */
export const moveText = (kind: PreflopKind, to: number, check = false) =>
  kind === "fold" ? "Retirarse" : kind === "allin" ? "All-in" : kind === "raise" ? `Subir a ${num(to)}` : check ? "Pasar" : "Pagar";

/**
 * Las 169 manos con lo que hace cada una. Cada casilla se llena de izquierda a derecha con la parte de las
 * veces que juega cada movimiento: vacía es retirarse siempre.
 */
export function ActionGrid({ spot, sure, weights, name, check, picked, onPick }: {
  spot: PreflopSpot;
  /** De qué movimientos hay cifra. */
  sure: readonly boolean[];
  /** Con qué parte de cada mano se llega a esta decisión. */
  weights?: ArrayLike<number>;
  name: string;
  check?: boolean;
  picked: number | null;
  onPick: (c: number) => void;
}) {
  const order = (["allin", "raise", "call"] as const).flatMap((kind) => spot.moves.flatMap((m, i) => (m.kind === kind ? [{ ...m, i }] : [])));
  const [shown, setShown] = useState<number | null>(null);
  const c = picked ?? shown;
  return (
    <figure className="flex flex-col gap-3">
      <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm" data-testid="preflop-legend">
        {spot.moves.map((m, i) => ({ ...m, i })).reverse().map((m) => (
          <li key={m.i} className="flex items-center gap-1.5">
            <span className={`size-3 rounded-xs ${m.kind === "fold" ? "border border-muted/60" : ""}`} style={{ background: COLORS[m.kind] }} aria-hidden />
            {moveText(m.kind, m.to, check)} <b className="tabular-nums">{pct(shareOf(spot.play[m.i], weights))}</b>
          </li>
        ))}
      </ul>
      <div role="group" aria-label={name} className="grid grid-cols-13 gap-px">
        {CLASS_NAMES.map((_, k) => {
          let from = 0;
          const bands = order.map((m) => {
            const to = from + 100 * spot.play[m.i][k];
            const band = `${COLORS[m.kind]} ${from}% ${to}%`;
            from = to;
            return band;
          });
          const here = weights ? weights[k] : 1;
          return (
            <button
              key={k} type="button" aria-pressed={c === k} onClick={() => { setShown(k); onPick(k); }}
              aria-label={`${hand(k)}: ${spot.moves.map((m, i) => `${moveText(m.kind, m.to, check).toLowerCase()} ${pct(spot.play[i][k])}`).join(", ")}`}
              className={`aspect-square rounded-[3px] text-[9px] leading-none ${from >= 50 ? "font-semibold text-felt" : "text-ink/80"} ${c === k ? "z-10 outline-2 outline-ink" : ""}`}
              style={{ background: `linear-gradient(90deg, ${[...bands, `var(--color-felt) ${from}% 100%`].join(", ")})`, opacity: here > 0.02 ? 1 : 0.25 }}
            >
              {hand(k)}
            </button>
          );
        })}
      </div>
      <figcaption className="min-h-16 text-sm leading-relaxed text-muted">
        {c === null ? "Toca una mano. Arriba a la derecha, del mismo palo; en la diagonal, las parejas."
          : weights && !(weights[c] > 0.02) ? <><b className="text-ink">{hand(c)}</b> no llega hasta aquí con esta línea.</>
          : (
            <span className="flex flex-col gap-0.5">
              {spot.moves.map((m, i) => (
                <span key={i} className={`flex justify-between tabular-nums ${spot.play[i][c] >= 0.5 ? "font-semibold text-ink" : ""}`}>
                  <span>{i === 0 && <b className="mr-1.5 text-ink">{hand(c)}</b>}{moveText(m.kind, m.to, check)} {pct(spot.play[i][c])}</span>
                  {i > 0 && <span>{!sure[i] ? "sin cifra" : `${spot.ev[i][c] > 0.05 ? "+" : ""}${num(spot.ev[i][c])}`}{sure[i] && " BB"}</span>}
                </span>
              ))}
            </span>
          )}
      </figcaption>
    </figure>
  );
}
