"use client";

import { useEffect, useState } from "react";
import { loadPreflop, PREFLOP, type PreflopId } from "@/gto/preflop-data";
import type { PreflopTable } from "@/gto/preflop-tables";
import { num } from "@/strategy/voice";
import { Drill } from "./Drill";
import { TableView } from "./TableView";

/** Las tablas guardadas, para consultarlas o para practicar con ellas. */
export function PreflopTables({ practice }: { practice: boolean }) {
  const [id, setId] = useState<PreflopId>(PREFLOP[0].id);
  const [table, setTable] = useState<PreflopTable | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    loadPreflop(id).then((t) => live && setTable(t), () => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [id]);
  const choose = (next: PreflopId) => {
    setFailed(false);
    setId(next);
  };
  return (
    <section className="flex flex-col gap-4" aria-label="Tablas preflop">
      <div role="group" aria-label="Torneo, por ciegas, o cash" className="flex gap-1.5">
        {PREFLOP.map((t) => (
          <button key={t.id} type="button" aria-pressed={id === t.id} aria-label={`${t.format === "torneo" ? "Torneo" : "Cash"}, ${t.stack} ciegas`} onClick={() => choose(t.id)}
            className={`min-h-11 min-w-0 rounded-xl tabular-nums ${t.format === "cash" ? "ml-1 flex-[1.5] text-sm" : "flex-1"} ${id === t.id ? "bg-accent font-semibold text-felt" : "bg-panel text-muted"}`}>
            {t.format === "cash" ? "Cash" : t.stack}
          </button>
        ))}
      </div>
      {failed ? <p role="alert" className="rounded-2xl bg-panel p-4 text-warn">No se pudo abrir la tabla. Vuelve a intentarlo.</p>
        : !table ? <p role="status" className="rounded-2xl bg-panel p-4 text-muted">Abriendo la tabla…</p>
        : practice ? <Drill key={table.id} table={table} />
        : <TableView table={table} />}
      {table && (
        <p className="text-xs leading-relaxed text-muted">
          {table.format === "torneo" ? "Torneo" : "Cash"}, mesa de {table.players} con {num(table.stack)} ciegas todos{table.ante ? ` y ante de ${num(table.ante * table.players)} por mano` : " y sin ante"}. Calculado en este proyecto, no copiado de nadie: se abre a {num(table.open)}, sin comisión y con tres jugadores como mucho en el bote. En una mesa de seis, UTG es LJ.
        </p>
      )}
    </section>
  );
}
