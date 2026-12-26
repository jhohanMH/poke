"use client";

import { useState } from "react";
import { parseRange } from "@/gto/range-parser";
import type { VillainModel } from "@/worker/protocol";

export interface TableState {
  pot: number;
  toCall: number;
  effectiveStack: number;
  opponents: number;
  villain: VillainModel;
}

const clean = (text: string) => {
  const n = Number(text.replace(",", "."));
  return Number.isFinite(n) && n >= 0 ? n : null;
};

function Amount({ label, value, onChange }: { label: string; value: number; onChange: (n: number) => void }) {
  const [text, setText] = useState(String(value));
  // El valor puede cambiar desde fuera al cargar una mano de una grabación.
  const shown = clean(text) === value ? text : String(value);
  return (
    <label className="flex flex-col gap-1 text-sm text-muted">
      {label}
      <input
        inputMode="decimal"
        value={shown}
        onFocus={(e) => e.target.select()}
        onChange={(e) => {
          const n = e.target.value === "" ? 0 : clean(e.target.value);
          if (n === null) return;
          setText(e.target.value);
          onChange(n);
        }}
        className="h-11 w-full min-w-0 rounded-lg bg-felt px-3 text-base text-ink tabular-nums"
      />
    </label>
  );
}

export function TableInputs({ value, onChange }: { value: TableState; onChange: (v: TableState) => void }) {
  const { villain } = value;
  const set = (patch: Partial<TableState>) => onChange({ ...value, ...patch });
  let error: string | null = null;
  if (villain.kind === "range") {
    try { parseRange(villain.text); } catch { error = "Rango no válido"; }
  }
  const select = "h-11 w-full min-w-0 rounded-lg bg-felt px-3 text-base text-ink";
  return (
    <section aria-label="Situación" className="grid grid-cols-3 gap-3 rounded-2xl bg-panel p-4">
      <Amount label="Bote" value={value.pot} onChange={(pot) => set({ pot })} />
      <Amount label="Por pagar" value={value.toCall} onChange={(toCall) => set({ toCall })} />
      <Amount label="Stack efectivo" value={value.effectiveStack} onChange={(effectiveStack) => set({ effectiveStack })} />
      <label className="flex flex-col gap-1 text-sm text-muted">
        Rivales
        <select value={value.opponents} onChange={(e) => set({ opponents: Number(e.target.value) })} className={select}>
          {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
      </label>
      <label className="col-span-2 flex flex-col gap-1 text-sm text-muted">
        Manos del rival
        <select
          value={villain.kind}
          onChange={(e) => {
            const kind = e.target.value;
            if (kind === "random") set({ villain: { kind } });
            else if (kind === "top") set({ villain: { kind, fraction: 0.25 } });
            else set({ villain: { kind: "range", text: "22+,A2s+,KTo+,QTs+" } });
          }}
          className={select}
        >
          <option value="random">Cualquiera</option>
          <option value="top">Mejor porcentaje</option>
          <option value="range">Rango escrito</option>
        </select>
      </label>
      {villain.kind === "top" && (
        <label className="col-span-3 flex items-center gap-3 text-sm text-muted">
          <input
            type="range"
            min={1}
            max={100}
            value={Math.round(villain.fraction * 100)}
            onChange={(e) => set({ villain: { kind: "top", fraction: Number(e.target.value) / 100 } })}
            aria-label="Porcentaje de manos"
            className="h-11 flex-1 accent-accent"
          />
          <span className="w-12 text-right text-base text-ink tabular-nums">{Math.round(villain.fraction * 100)} %</span>
        </label>
      )}
      {villain.kind === "range" && (
        <label className="col-span-3 flex flex-col gap-1 text-sm text-muted">
          Rango
          <input value={villain.text} onChange={(e) => set({ villain: { kind: "range", text: e.target.value } })} autoCapitalize="off" autoCorrect="off" spellCheck={false} className="h-11 rounded-lg bg-felt px-3 text-base text-ink" />
          {error && <span role="alert" className="text-warn">{error}</span>}
        </label>
      )}
      <p className="col-span-3 text-xs leading-relaxed text-muted">El bote incluye la apuesta rival. Usa el mismo tipo de fichas en todos los campos. El stack efectivo es lo que todavía se puede disputar.</p>
    </section>
  );
}
