"use client";

import { useEffect, useRef, useState } from "react";
import { parseRange } from "@/gto/range-parser";
import { reportError, samples, update } from "@/diagnostics/store";
import { SLOTS, type Card, type SlotId } from "@/shared/cards";
import { createEngineWorker } from "@/worker/client";
import type { EngineResponse, EquityRequest, EquityResult } from "@/worker/protocol";
import { CardPicker } from "./CardPicker";
import { CardSlot } from "./CardSlot";
import { DecisionPanel } from "./DecisionPanel";
import { TableInputs, type TableState } from "./TableInputs";

export interface Situation {
  cards: Record<SlotId, Card | null>;
  table: TableState;
  review?: { pot: number | null; stack: number | null; conflicts: number; confirmed: boolean };
}

const NAMES: Record<SlotId, string> = {
  hero1: "Tu carta 1", hero2: "Tu carta 2", flop1: "Flop 1", flop2: "Flop 2", flop3: "Flop 3", turn: "Turn", river: "River",
};
const NO_CARDS = Object.fromEntries(SLOTS.map((s) => [s, null])) as Record<SlotId, Card | null>;
export const EMPTY_SITUATION: Situation = {
  cards: NO_CARDS,
  table: { pot: 100, toCall: 50, effectiveStack: 1000, opponents: 1, villain: { kind: "random" } },
};

/** Petición al motor, o el motivo por el que aún no se puede calcular. */
export function toRequest({ cards, table, review }: Situation, id: number): EquityRequest | string | null {
  const [h1, h2, ...common] = SLOTS.map((s) => cards[s]);
  if (h1 === null || h2 === null) return null;
  if (review && !review.confirmed) return null;
  if (table.toCall > table.pot) return "El bote actual debe incluir la apuesta por pagar.";
  if (table.toCall > table.effectiveStack) return "Ajusta el pago al stack efectivo y excluye fichas no disputadas.";
  if (table.villain.kind === "range") {
    if (!table.villain.text.trim()) return "Escribe las manos que atribuyes al rival.";
    try { parseRange(table.villain.text); } catch { return "Revisa el rango antes de calcular."; }
  }
  const board = common.filter((c): c is Card => c !== null);
  const contiguous = common.slice(0, board.length).every((c) => c !== null);
  if (!contiguous || board.length === 1 || board.length === 2) return "Completa el flop, y después turn y river en orden.";
  return {
    type: "equity", id, hero: [h1, h2], board,
    villains: Array.from({ length: table.opponents }, () => table.villain),
    pot: table.pot, toCall: table.toCall, effectiveStack: table.effectiveStack,
  };
}

function randomSituation(table: TableState): Situation {
  const deck = Array.from({ length: 52 }, (_, i) => i);
  for (let i = 51; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  const count = [2, 5, 6, 7][Math.floor(Math.random() * 4)];
  return { table, cards: Object.fromEntries(SLOTS.map((s, i) => [s, i < count ? deck[i] : null])) as Situation["cards"] };
}

export function Trainer({ situation, onChange }: { situation: Situation; onChange: (s: Situation) => void }) {
  const [active, setActive] = useState<SlotId | null>(null);
  const [reply, setReply] = useState<{ forSpot: Situation; value: EquityResult | { id: number; message: string } } | null>(null);
  const answer = reply?.forSpot === situation ? reply.value : null;
  const current = useRef(situation);
  const worker = useRef<Worker | null>(null);
  const lastId = useRef(0);
  const askedAt = useRef(0);

  useEffect(() => {
    const engine = createEngineWorker();
    engine.onmessage = ({ data }: MessageEvent<EngineResponse>) => {
      // Una respuesta que no corresponde a la última petición ya no describe la pantalla.
      if ((data.type !== "equity" && data.type !== "error") || data.id !== lastId.current) return;
      setReply({ forSpot: current.current, value: data });
      if (data.type === "error") return reportError("motor", data.message);
      samples.engine.push(data.elapsedMs);
      update({ engineMs: data.elapsedMs });
      const started = askedAt.current;
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (data.id === lastId.current) samples.decision.push(performance.now() - started);
      }));
    };
    engine.onerror = (e) => reportError("motor", e.message);
    worker.current = engine;
    return () => engine.terminate();
  }, []);

  useEffect(() => {
    current.current = situation;
    const request = toRequest(situation, ++lastId.current);
    askedAt.current = performance.now();
    if (request && typeof request !== "string") worker.current?.postMessage(request);
  }, [situation]);

  const { cards, table, review } = situation;
  const pending = review && !review.confirmed;
  const problem = toRequest(situation, 0);
  const pick = (card: Card | null) => {
    if (!active) return;
    onChange({ ...situation, cards: { ...cards, [active]: card } });
    const next = SLOTS[SLOTS.indexOf(active) + 1];
    setActive(card !== null && next && cards[next] === null && next !== "flop1" && next !== "turn" && next !== "river" ? next : null);
  };
  const slot = (id: SlotId) => <CardSlot key={id} name={NAMES[id]} card={cards[id]} active={active === id} onSelect={() => setActive(id)} />;

  return (
    <div className={`flex flex-col gap-4 ${active ? "pb-72" : ""}`}>
      <section aria-label="Cartas" className="flex flex-col gap-3">
        <div className="mx-auto grid w-2/5 grid-cols-2 gap-2">{SLOTS.slice(0, 2).map(slot)}</div>
        <div className="grid grid-cols-5 gap-2">{SLOTS.slice(2).map(slot)}</div>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={() => onChange(randomSituation(table))} className="h-11 rounded-lg bg-panel">Repartir al azar</button>
          <button type="button" onClick={() => onChange({ table, cards: NO_CARDS })} className="h-11 rounded-lg bg-panel text-muted">Vaciar mesa</button>
        </div>
      </section>
      {review && (
        <section className="space-y-2 rounded-2xl border border-amber-300/30 bg-panel p-4 text-sm">
          <h2 className="font-bold text-amber-200">{pending ? "Completa la situación del video" : "Simulación con tus supuestos"}</h2>
          <p>Bote leído · {review.pot ?? "sin lectura"}　Stack propio · {review.stack ?? "sin lectura"}</p>
          {review.conflicts > 0 && <p className="text-warn">Hay lecturas incompatibles. Comprueba y corrige las cartas.</p>}
          <p className="text-muted">El video no confirma cuánto pagar, el stack efectivo, cuántos rivales siguen ni sus rangos. Revisa los campos. El cero inicial es provisional.</p>
        </section>
      )}
      {!pending && (!answer && problem && typeof problem !== "string" ? <p className="rounded-xl bg-panel p-4">Calculando…</p> : <DecisionPanel
        result={problem === null || typeof problem === "string" || !answer || "message" in answer ? null : answer}
        error={typeof problem === "string" ? problem : problem && answer && "message" in answer ? answer.message : null}
        table={table}
      />)}
      <TableInputs value={table} onChange={(t) => onChange({ ...situation, table: t })} />
      {pending && (
        <button type="button" disabled={table.pot <= 0 || table.effectiveStack <= 0}
          onClick={() => onChange({ ...situation, review: { ...review, confirmed: true } })}
          className="min-h-12 rounded-xl bg-accent px-3 font-semibold text-felt disabled:bg-muted">
          {table.pot <= 0 || table.effectiveStack <= 0 ? "Completa el bote y el stack efectivo" : "Simular con estos datos"}
        </button>
      )}
      {active && (
        <CardPicker
          key={active}
          used={SLOTS.filter((s) => s !== active).map((s) => cards[s]).filter((c): c is Card => c !== null)}
          onPick={pick}
          onClear={() => pick(null)}
          onClose={() => setActive(null)}
        />
      )}
    </div>
  );
}
