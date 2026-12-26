"use client";

import { useState } from "react";
import type { PreflopAsk } from "@/gto/preflop-solver";
import { seatName, type PreflopTable } from "@/gto/preflop-tables";
import type { StrategyResponse } from "@/strategy/protocol";
import { useStrategy } from "../strategy/useStrategy";
import { Segments, Working } from "../strategy/Working";
import { TableView } from "./TableView";

const WORTH = [["prizes", "Premios (ICM)"], ["pressure", "Presión"], ["chips", "Solo fichas"]] as const;
/** Lo que pesa una ficha perdida por cada ganada. Son supuestos redondos, no medidas de ningún torneo. */
const PRESSURE = [[1.25, "Cerca de los premios"], [1.5, "Burbuja con stack medio"], [2, "Burbuja contra quien me cubre"]] as const;
const parse = (t: string) => Number(t.replace(",", "."));
const input = "h-11 w-full min-w-0 rounded-lg bg-felt px-3 text-base text-ink tabular-nums";

/** Preflop completo con mis stacks y mis premios, resuelto en el dispositivo. */
export function MyTable() {
  const [stacks, setStacks] = useState<string[]>(Array<string>(8).fill("20"));
  const [ante, setAnte] = useState("0,125");
  const [worth, setWorth] = useState<(typeof WORTH)[number][0]>("prizes");
  const [prizes, setPrizes] = useState("50 30 20");
  const [loss, setLoss] = useState<number>(PRESSURE[1][0]);
  const [table, setTable] = useState<PreflopTable | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const strategy = useStrategy((m: StrategyResponse) => {
    if (m.type === "preflop") setTable(m.table);
    if (m.type === "error") setError(m.message);
    if (m.type === "preflop" || m.type === "error") setBusy(false);
  });
  const n = stacks.length;
  const values = stacks.map(parse);
  const each = parse(ante || "0");
  const money = prizes.split(/[\s;]+/).filter(Boolean).map(parse);
  const problem = !(each >= 0) || values.some((x) => !(x > each + 1)) ? "Cada stack debe pasar del ante y de una ciega."
    : worth === "prizes" && (!money.length || money.some((x) => !(x >= 0))) ? "Escribe los premios que quedan, separados por espacios." : null;
  const change = (update: () => void) => {
    update();
    setTable(null);
    setError(null);
    if (busy) {
      strategy.cancel();
      setBusy(false);
    }
  };
  const solve = () => {
    const ask: PreflopAsk = { stacks: values, ante: each, ...(worth === "prizes" ? { prizes: money } : worth === "pressure" ? { loss } : {}) };
    setBusy(true);
    strategy.send({ type: "preflop", id: 1, table: ask });
  };
  return (
    <section className="flex flex-col gap-4" aria-label="Mi mesa">
      <div className="flex flex-col gap-3 rounded-2xl bg-panel p-4">
        <div className="grid grid-cols-3 gap-2">
          <label className="flex flex-col gap-1 text-sm text-muted">Jugadores
            <select className={input} value={n} onChange={(e) => change(() => setStacks(Array.from({ length: Number(e.target.value) }, (_, i) => stacks[i] ?? stacks[0])))}>{[2, 3, 4, 5, 6, 7, 8, 9].map((k) => <option key={k}>{k}</option>)}</select>
          </label>
          <label className="flex flex-col gap-1 text-sm text-muted">Todos con<input inputMode="decimal" className={input} value={stacks.every((s) => s === stacks[0]) ? stacks[0] : ""} placeholder="varios" onChange={(e) => change(() => setStacks(stacks.map(() => e.target.value)))} /></label>
          <label className="flex flex-col gap-1 text-sm text-muted">Ante<input inputMode="decimal" className={input} value={ante} onChange={(e) => change(() => setAnte(e.target.value))} /></label>
        </div>
        <details>
          <summary className="min-h-11 py-2.5 text-sm text-accent">Stacks distintos</summary>
          <div className="grid grid-cols-3 gap-2">
            {stacks.map((s, i) => <label key={i} className="flex flex-col gap-1 text-xs text-muted">{seatName(i, n)}<input inputMode="decimal" className={input} value={s} onChange={(e) => change(() => setStacks(stacks.map((x, j) => (j === i ? e.target.value : x))))} /></label>)}
          </div>
        </details>
        <Segments label="Cuánto valen las fichas" value={worth} options={WORTH} onChange={(v) => change(() => setWorth(v))} />
        {worth === "prizes" && <label className="flex flex-col gap-1 text-sm text-muted">Premios que quedan, del primero al último<input inputMode="decimal" className={input} value={prizes} onChange={(e) => change(() => setPrizes(e.target.value))} /></label>}
        {worth === "pressure" && (
          <label className="flex flex-col gap-1 text-sm text-muted">Cada ficha que pierdes pesa
            <select className={input} value={loss} onChange={(e) => change(() => setLoss(Number(e.target.value)))}>{PRESSURE.map(([x, name]) => <option key={x} value={x}>{x.toLocaleString("es")} veces · {name}</option>)}</select>
          </label>
        )}
        <p className="text-xs leading-relaxed text-muted">
          {worth === "prizes" ? "Para una mesa final o un sit and go: solo cuenta a los de esta mesa." : worth === "pressure" ? "Para un torneo con más mesas, donde no conoces todos los stacks. El peso es un supuesto tuyo." : "Cada ficha vale lo mismo, como en cash o lejos de los premios."} Todo en ciegas grandes.
        </p>
      </div>
      {problem && <p role="alert" className="text-warn">{problem}</p>}
      {error && <p role="alert" className="text-warn">{error}</p>}
      {busy ? <Working step={strategy.step} /> : !table && <button type="button" disabled={problem !== null} onClick={solve} className="min-h-12 rounded-xl bg-accent font-semibold text-felt disabled:bg-muted">Resolver mi mesa</button>}
      {table && <TableView table={table} />}
    </section>
  );
}
