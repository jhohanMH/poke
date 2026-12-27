"use client";

import { useEffect, useState } from "react";
import { loadPreflop, PREFLOP, type PreflopId } from "@/gto/preflop-data";
import { seatName, type PreflopTable } from "@/gto/preflop-tables";
import { arrivalsFor, arrivalText, type ArrivalChoice } from "./arrival";

export const FIRST_CHOICE: ArrivalChoice = { table: PREFLOP.some((t) => (t.id as string) === "torneo-40") ? ("torneo-40" as PreflopId) : PREFLOP[0].id, me: 5, him: 7, line: "5r,7c" };
const select = "h-12 w-full min-w-0 rounded-xl bg-felt px-3 text-base text-ink";

/** Mesa, asientos y lo que pasó antes del flop, en cuatro listas. */
export function ArrivalPicker({ value, onChange }: { value: ArrivalChoice; onChange: (v: ArrivalChoice) => void }) {
  const [table, setTable] = useState<PreflopTable | null>(null);
  useEffect(() => {
    let live = true;
    loadPreflop(value.table).then((t) => live && setTable(t), () => undefined);
    return () => {
      live = false;
    };
  }, [value.table]);
  const seats = Array.from({ length: table?.players ?? 8 }, (_, p) => p);
  const lines = table ? arrivalsFor(table, value.me, value.him) : [];
  const seat = (label: string, at: "me" | "him") => (
    <label className="flex flex-col gap-1 text-sm text-muted">{label}
      <select className={select} value={value[at]} onChange={(e) => onChange({ ...value, [at]: Number(e.target.value), line: "" })}>
        {seats.filter((p) => p !== value[at === "me" ? "him" : "me"]).map((p) => <option key={p} value={p}>{seatName(p)}</option>)}
      </select>
    </label>
  );
  return (
    <div className="flex flex-col gap-2">
      <label className="flex flex-col gap-1 text-sm text-muted">Mesa
        <select className={select} value={value.table} onChange={(e) => onChange({ ...value, table: e.target.value as PreflopId })}>
          {PREFLOP.map((t) => <option key={t.id} value={t.id}>{t.format === "torneo" ? "Torneo" : "Cash"} · {t.stack} ciegas</option>)}
        </select>
      </label>
      <div className="grid grid-cols-2 gap-2">{seat("Yo", "me")}{seat("Él", "him")}</div>
      <label className="flex flex-col gap-1 text-sm text-muted">Antes del flop
        <select className={select} disabled={!lines.length} value={(lines.find((l) => l.key === value.line) ?? lines[0])?.key ?? ""} onChange={(e) => onChange({ ...value, line: e.target.value })}>
          {lines.length ? lines.map((l) => <option key={l.key} value={l.key}>{arrivalText(value.me, l.line, 8)}</option>) : <option value="">La tabla no tiene ese cruce</option>}
        </select>
      </label>
    </div>
  );
}
