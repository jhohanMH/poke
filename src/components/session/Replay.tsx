"use client";

import { useState, useSyncExternalStore } from "react";
import type { Judged } from "@/leaks/record";
import { costOfOption, secondOf, secondText } from "@/leaks/second";
import { judgedList, judgedOnServer, subscribe } from "@/leaks/store";
import { num } from "@/strategy/voice";
import { costOfPlayed } from "@/sessions/register";
import { CardFace, cardLabel } from "../CardFace";
import { percent, toYou } from "./played-text";

type Kept = Judged & { detail: NonNullable<Judged["detail"]> };
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Las que tienen cifra con la que contestar: primero las que más costaron. */
export const replayable = (all: readonly Judged[]): Kept[] =>
  all.filter((d): d is Kept => d.detail !== undefined && d.detail.options[d.detail.best]?.ev != null && secondOf(d.detail) !== null)
    .sort((a, b) => (costOfPlayed(b)?.lost ?? 0) - (costOfPlayed(a)?.lost ?? 0));

/** Mis propias manos otra vez, como si no supiera el final: decido, y entonces veo lo recomendado y la segunda opción. */
export function Replay({ onReview }: { onReview: () => void }) {
  const hands = replayable(useSyncExternalStore(subscribe, judgedList, judgedOnServer));
  const [at, setAt] = useState(0);
  const [chosen, setChosen] = useState<number | null>(null);
  if (!hands.length) return (
    <section className="flex flex-col gap-3 rounded-2xl bg-panel p-5" aria-label="Mis manos">
      <h2 className="text-xl font-bold">Tus propias manos</h2>
      <p className="text-[15px] leading-relaxed">Vuelves a decidir en tus jugadas de verdad, sin ver qué hiciste. Después te enseño lo recomendado y la segunda opción. Salen de las grabaciones que revises.</p>
      <button type="button" className="min-h-12 rounded-xl bg-accent font-semibold text-felt" onClick={onReview}>Revisar una grabación</button>
    </section>
  );
  const d = hands[at % hands.length];
  const x = d.detail;
  const cost = chosen === null || chosen === x.best ? null : costOfOption(x, chosen);
  const second = secondOf(x)!;
  const good = chosen === x.best || (cost !== null && cost.kind !== "error");
  const card = (c: number) => <span key={c} className="h-[4.5rem] w-[3.2rem]"><CardFace card={c} /></span>;
  return (
    <section className="flex flex-col gap-4" aria-label="Mis manos">
      <p className="text-sm text-muted tabular-nums">Mano {(at % hands.length) + 1} de {hands.length}</p>
      <div className="flex flex-col gap-4 rounded-2xl bg-panel p-4">
        <p className="text-[15px] leading-relaxed">{x.story}</p>
        {d.board.length > 0 && <div className="flex justify-center gap-1.5" role="img" aria-label={`Mesa, ${d.board.map(cardLabel).join(", ")}`}>{d.board.map(card)}</div>}
        <div className="flex justify-center gap-1.5" role="img" aria-label={`Tu mano, ${d.hand.map(cardLabel).join(", ")}`}>{d.hand.map(card)}</div>
        <p className="text-center text-sm text-muted tabular-nums">Bote de {num(x.pot)} BB{x.toCall > 0 && `. Pagar cuesta ${num(x.toCall)}`}.</p>
      </div>
      {chosen === null ? (
        <div className="grid grid-cols-2 gap-2" role="group" aria-label="Tu jugada">
          {x.options.map((o, i) => <button key={i} type="button" className="min-h-14 rounded-xl bg-panel px-3 font-semibold" onClick={() => setChosen(i)}>{cap(toYou(o.move, x.toCall))}</button>)}
        </div>
      ) : (
        <>
          <div role="status" className="flex flex-col gap-2 rounded-2xl bg-panel p-4" data-testid="replay-verdict">
            <p className={`text-lg font-bold leading-snug ${good ? "text-accent" : cost ? "text-warn" : "text-muted"}`}>
              {chosen === x.best ? `Eso es: ${toYou(x.options[x.best].move, x.toCall)}.` : `Lo recomendado es ${toYou(x.options[x.best].move, x.toCall)}. ${cost === null ? "Lo tuyo va sin cifra fiable." : cost.kind === "error" ? `Lo tuyo cuesta un ${percent(cost.share)} del bote: es un error.` : `Lo tuyo cuesta un ${percent(cost.share)} del bote: da igual.`}`}
            </p>
            {second.option !== chosen && <p className="text-[15px] leading-relaxed">{secondText(second, toYou(x.options[second.option].move, x.toCall))}</p>}
            <p className="text-sm text-muted">En la partida elegiste {toYou(x.played, x.toCall)}.</p>
          </div>
          <button type="button" className="min-h-12 rounded-xl bg-accent font-semibold text-felt" onClick={() => { setAt(at + 1); setChosen(null); }}>Siguiente</button>
        </>
      )}
    </section>
  );
}
