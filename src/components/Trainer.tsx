"use client";

import { useEffect, useRef, useState } from "react";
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
export function toRequest({ cards, table }: Situation, id: number): EquityRequest | string | null {
  const [h1, h2, ...common] = SLOTS.map((s) => cards[s]);
  if (h1 === null || h2 === null) return null;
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
  const [answer, setAnswer] = useState<EquityResult | { id: number; message: string } | null>(null);
  const worker = useRef<Worker | null>(null);
  const lastId = useRef(0);
  const askedAt = useRef(0);

  useEffect(() => {
    const engine = createEngineWorker();
    engine.onmessage = ({ data }: MessageEvent<EngineResponse>) => {
      // Una respuesta que no corresponde a la última petición ya no describe la pantalla.
      if ((data.type !== "equity" && data.type !== "error") || data.id !== lastId.current) return;
      setAnswer(data);
      if (data.type === "error") return reportError("motor", data.message);
      samples.engine.push(data.elapsedMs);
      update({ engineMs: data.elapsedMs });
      // Dos fotogramas: el primero pinta el resultado y el segundo confirma que ya se ve.
      requestAnimationFrame(() => requestAnimationFrame(() => samples.decision.push(performance.now() - askedAt.current)));
    };
    engine.onerror = (e) => reportError("motor", e.message);
    worker.current = engine;
    return () => engine.terminate();
  }, []);

  useEffect(() => {
    const request = toRequest(situation, ++lastId.current);
    askedAt.current = performance.now();
    if (request && typeof request !== "string") worker.current?.postMessage(request);
  }, [situation]);

  const { cards, table } = situation;
  const problem = toRequest(situation, 0);
  const pick = (card: Card | null) => {
    if (!active) return;
    onChange({ table, cards: { ...cards, [active]: card } });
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
      <DecisionPanel
        result={problem === null || typeof problem === "string" || !answer || "message" in answer ? null : answer}
        error={typeof problem === "string" ? problem : problem && answer && "message" in answer ? answer.message : null}
      />
      <TableInputs value={table} onChange={(t) => onChange({ cards, table: t })} />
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
