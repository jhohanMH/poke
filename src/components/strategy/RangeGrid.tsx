"use client";

import { useState } from "react";
import { CLASS_COMBOS, CLASS_NAMES, CLASS_OF_COMBO } from "@/gto/hand-index";

/** Rango como matriz de 169 manos: cuanto más claro, más probable. Se toca una para ver el dato. */
export function RangeGrid({ weights, name }: { weights: ArrayLike<number>; name: string }) {
  const [picked, setPicked] = useState<number | null>(null);
  const sums = new Float64Array(169);
  let top = 0;
  for (let i = 0; i < 1326; i++) {
    sums[CLASS_OF_COMBO[i]] += weights[i];
    top = Math.max(top, weights[i]);
  }
  const share = Array.from(sums, (s, c) => (top > 0 ? s / top / CLASS_COMBOS[c] : 0));
  return (
    <figure className="flex flex-col gap-2">
      <div role="group" aria-label={name} className="grid grid-cols-13 gap-px">
        {share.map((x, c) => (
          <button
            key={c} type="button" onClick={() => setPicked(c)} aria-pressed={picked === c}
            aria-label={`${CLASS_NAMES[c].replaceAll("T", "10")}: ${Math.round(x * 100)} %`}
            className={`aspect-square rounded-[3px] text-[8px] leading-none ${x > 0.5 ? "font-semibold text-felt" : x > 0.02 ? "text-ink" : "text-muted/60"} ${picked === c ? "outline-2 outline-ink" : ""}`}
            style={{ background: `color-mix(in oklab, var(--color-accent) ${Math.round(x * 100)}%, var(--color-felt))` }}
          >
            {CLASS_NAMES[c].replaceAll("T", "10")}
          </button>
        ))}
      </div>
      <figcaption className="min-h-8 text-xs text-muted">
        {picked === null ? "Toca una mano para ver cuánto pesa. Arriba a la derecha, del mismo palo."
          : `${CLASS_NAMES[picked].replaceAll("T", "10")}: quedan ${(share[picked] * CLASS_COMBOS[picked]).toLocaleString("es", { maximumFractionDigits: 1 })} de ${CLASS_COMBOS[picked]} combinaciones, contando cada una por su peso.`}
      </figcaption>
    </figure>
  );
}
