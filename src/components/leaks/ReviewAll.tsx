"use client";

import { useRef, useState } from "react";
import { loadPreflop } from "@/gto/preflop-data";
import { marginOf } from "@/gto/preflop-tables";
import { judgePreflop, preflopPlayed, tableOf, tableRanges } from "@/gto/preflop-video";
import { closestOption, judged, ledBy, type Judged } from "@/leaks/record";
import { note } from "@/leaks/store";
import { cardName, SLOTS, type Card } from "@/shared/cards";
import { solveTableOnce } from "@/strategy/client";
import type { SpotQuery, StrategyResponse } from "@/strategy/protocol";
import type { Study } from "@/strategy/session";
import { num } from "@/strategy/voice";
import { decisionsOf, tellUntil, type PlayedDecision } from "@/vision/decisions";
import { doubtsOf, type HandRecord } from "@/vision/hand-tracker";
import { HERO } from "@/vision/table-line";
import { draftFrom, toQuery, type SpotDraft } from "../strategy/SpotAnalyzer";
import { stepText, useStrategy } from "../strategy/useStrategy";

const tableOfHand = (hand: HandRecord) => (hand.table ? tableOf(hand.table, loadPreflop, solveTableOnce) : Promise.resolve(null));

/** Cambia los rangos supuestos por los de una tabla preflop, si alguna recoge lo que pasó antes del flop. */
export async function withTables(d: PlayedDecision, hand: HandRecord): Promise<PlayedDecision> {
  const found = await tableOfHand(hand);
  const ranges = found && tableRanges(found.table, hand.table!, d.seats);
  return ranges ? { ...d, ranges } : d;
}

/** Nombre y fecha con los que se anota una decisión del video: la misma mano, aunque se analice dos veces, cuenta una. */
export const recordOf = (hand: HandRecord, time: number, startedAt: number): Pick<Judged, "id" | "at"> => ({
  id: `video:${[...(hand.hero ?? []), ...hand.board].map(cardName).join("")}:${Math.round(time - hand.start)}`,
  at: Math.round(startedAt + 1000 * time),
});

export const cardsAt = (hand: HandRecord, count: number) =>
  Object.fromEntries(SLOTS.map((s, i) => [s, (i < 2 ? hand.hero?.[i] : hand.board.slice(0, count)[i - 2]) ?? null])) as SpotDraft["cards"];

/**
 * Juzga todas mis decisiones de las manos leídas sin dudas: las preflop con las tablas y las demás con el
 * solver. Lo que cuesta cada una va al registro de fugas.
 */
export function ReviewAll({ hands, first, startedAt, onDone }: { hands: readonly HandRecord[]; first: ReadonlySet<HandRecord>; startedAt: number | null; onDone: () => void }) {
  const [queue, setQueue] = useState<{ at: number; of: number; what?: string } | null>(null);
  const [found, setFound] = useState<Judged[] | null>(null);
  const waiting = useRef<((study: Study | null) => void) | null>(null);
  const stopped = useRef(false);
  const strategy = useStrategy((m: StrategyResponse) => {
    if (m.type === "error") waiting.current?.(null);
    if (m.type === "spot" && m.final) waiting.current?.(m.study);
  });
  const solve = (spot: SpotQuery) =>
    new Promise<Study | null>((resolve) => {
      waiting.current = resolve;
      strategy.send({ type: "spot", id: 1, spot });
    });

  const start = async () => {
    const out: Judged[] = [];
    const drafts: { draft: SpotDraft; hand: [Card, Card]; board: Card[] }[] = [];
    stopped.current = false;
    setFound(null);
    setQueue({ at: 0, of: 1, what: "Empezando" });
    // Las marcadas, primero: si se para a medias, ya están vistas.
    const order = [...hands.entries()].sort(([, a], [, b]) => Number(first.has(b)) - Number(first.has(a)));
    for (const [done, [i, h]] of order.entries()) {
      if (!h.hero || !h.table || h.table.problems.length || doubtsOf(h, 0).length) continue;
      setQueue({ at: done, of: hands.length, what: "Preparando la mesa de cada mano" });
      const found = await tableOfHand(h).catch(() => null);
      if (stopped.current) break;
      const mine = h.table.actions.filter((a) => a.street === 0 && a.seat === HERO);
      preflopPlayed(h.table).forEach((p, k) => {
        if (!found) return;
        const { spot, lost, did, best, detail } = judgePreflop(found.table, p, h.hero!, marginOf(found.table));
        out.push({ ...recordOf(h, mine[k].time, startedAt ?? 0), source: "video", spot, lost, did, best: best ?? did, hand: [...h.hero!], board: [], ...(detail && { detail: { ...detail, story: tellUntil(h.table!, mine[k]) } }) });
      });
      const decisions = decisionsOf(h, hands.slice(0, i));
      if (typeof decisions === "string") continue;
      for (const d of decisions)
        drafts.push({ draft: draftFrom(await withTables(d, h).catch(() => d), cardsAt(h, d.street)), hand: h.hero, board: h.board.slice(0, d.street) });
      drafts.slice(-decisions.length).forEach((x, k) => (x.draft.record = recordOf(h, decisions[k].time, startedAt ?? 0)));
    }
    for (const [at, { draft, hand, board }] of drafts.entries()) {
      if (stopped.current) break;
      setQueue({ at, of: drafts.length });
      const query = toQuery(draft);
      const study = typeof query === "string" ? null : await solve(query);
      const chosen = study && closestOption(study.analysis.options, draft.played!);
      if (study && chosen !== null) out.push(judged(study.analysis, chosen, { ...draft.record!, source: "video" as const, hand, board, initiative: ledBy(study.analysis, draft.seat, draft.initiative), real: { played: draft.played!, story: draft.told ?? "" } }));
    }
    // Las manos de la demostración son inventadas: se enseña el resultado, pero no se anotan.
    if (startedAt !== null) note(...out);
    setFound(out);
    setQueue(null);
  };
  const cancel = () => {
    stopped.current = true;
    strategy.cancel();
    waiting.current?.(null);
  };
  const sure = found?.filter((d) => d.lost !== null) ?? [];
  const wrong = sure.filter((d) => d.lost! > 0);
  return (
    <section className="flex flex-col gap-3 rounded-2xl bg-panel p-4" aria-label="Revisar todas mis decisiones">
      {queue ? (
        <>
          <p role="status" className="text-sm">{queue.what ? `${queue.what}…` : <>Decisión {queue.at + 1} de {queue.of}. {stepText(strategy.step)}</>}</p>
          <progress aria-label="Avance de la revisión" max={1} value={queue.of ? (queue.at + (strategy.step?.done ?? 0)) / queue.of : 1} className="h-1.5 w-full accent-accent" />
          <button type="button" className="min-h-11 text-sm text-muted" onClick={cancel}>Parar y quedarme con las ya vistas</button>
        </>
      ) : (
        <>
          {found && (
            <p role="status" className="text-[15px] leading-relaxed" data-testid="review-result">
              {!found.length ? "No hay ninguna decisión tuya que se pueda juzgar en este video." : <>
                {sure.length} {sure.length === 1 ? "decisión con cifra" : "decisiones con cifra"}: {wrong.length === 0 ? "ningún error medible." : <>{wrong.length} {wrong.length === 1 ? "error que cuesta" : "errores que cuestan"} <b className="text-warn tabular-nums">{num(wrong.reduce((s, d) => s + d.lost!, 0))} BB</b>.</>}
                {found.length > sure.length && ` Sin cifra fiable: ${found.length - sure.length}.`}
                {startedAt === null && " Son manos de demostración: no se anotan en tus fugas."}
              </>}
            </p>
          )}
          <button type="button" className={`min-h-12 rounded-xl font-semibold ${found ? "bg-felt text-accent" : "bg-accent text-felt"}`} onClick={() => void start()}>{found ? "Revisarlas otra vez" : "Revisar todas mis decisiones"}</button>
          {found && startedAt !== null && found.length > 0 && <button type="button" className="min-h-12 rounded-xl bg-accent font-semibold text-felt" onClick={onDone}>Ver lo que jugué y lo recomendado</button>}
          {!found && <p className="text-xs leading-relaxed text-muted">Compara cada jugada tuya con la mejor y apunta lo que cuesta. Las de turn y river tardan unos segundos; las del flop, uno o dos minutos cada una. Puedes parar cuando quieras.</p>}
        </>
      )}
    </section>
  );
}
