"use client";

import { useState, useSyncExternalStore } from "react";
import { habitText, reportOf, spotName, type Leak, type Session } from "@/leaks/report";
import { forget, judgedList, judgedOnServer, subscribe } from "@/leaks/store";
import type { MoveKind } from "@/strategy/betting";
import { num } from "@/strategy/voice";
import { CardFace, cardLabel } from "../CardFace";
import { Segments } from "../strategy/Working";

const SPANS = [["1", "La última"], ["5", "Últimas 5"], ["1000", "Todas"]] as const;
const DID: Record<MoveKind, string> = { fold: "te retiraste", check: "pasaste", call: "pagaste", bet: "apostaste", raise: "subiste" };
const BEST: Record<MoveKind, string> = { fold: "retirarte", check: "pasar", call: "pagar", bet: "apostar", raise: "subir" };
const day = new Intl.DateTimeFormat("es", { day: "numeric", month: "short" });
const times = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function Card({ leak, rank }: { leak: Leak; rank: number }) {
  const { worst, lost, decisions, mistakes, spot } = leak;
  return (
    <li className="flex flex-col gap-2 rounded-2xl bg-panel p-4" data-testid="leak">
      <div className="flex items-start justify-between gap-3">
        <h3 className="font-bold leading-snug"><span className="mr-1.5 text-muted">{rank}.</span>{spotName(spot)}</h3>
        <span className="shrink-0 text-xl font-extrabold text-warn tabular-nums">−{num(lost)} BB</span>
      </div>
      <p className="text-[15px] leading-relaxed">{habitText(leak)}</p>
      <p className="text-sm text-muted">{times(mistakes, "error", "errores")} en {times(decisions, "decisión", "decisiones")} de este tipo.</p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-ink/10 pt-3 text-sm">
        <span className="text-muted">La más cara:</span>
        <span className="flex gap-1" role="img" aria-label={`Tu mano, ${worst.hand.map(cardLabel).join(", ")}`}>{worst.hand.map((c) => <CardFace key={c} card={c} small />)}</span>
        {worst.board.length > 0 && <span className="flex gap-1" role="img" aria-label={`Mesa, ${worst.board.map(cardLabel).join(", ")}`}>{worst.board.map((c) => <CardFace key={c} card={c} small />)}</span>}
        <span className="w-full">{worst.did === worst.best ? `${DID[worst.did].replace(/^./, (x) => x.toUpperCase())}, pero con otro tamaño` : `${DID[worst.did].replace(/^./, (x) => x.toUpperCase())}; lo mejor era ${BEST[worst.best]}`}. Costó {num(worst.lost!)} BB.</span>
      </div>
    </li>
  );
}

/** Ciegas perdidas por cada cien decisiones, sesión a sesión. Menos es mejor. */
function Trend({ sessions }: { sessions: readonly Session[] }) {
  const list = sessions.filter((s) => s.decisions > 0).slice(-8).map((s) => ({ ...s, rate: (100 * s.lost) / s.decisions }));
  if (list.length < 2) return null;
  const top = Math.max(...list.map((s) => s.rate), 1e-9);
  return (
    <figure className="flex flex-col gap-3 rounded-2xl bg-panel p-4">
      <figcaption className="text-sm text-muted">Ciegas perdidas por cada 100 decisiones, por sesión. Cuanto menos, mejor.</figcaption>
      <ul className="flex flex-col gap-1.5">
        {list.map((s) => (
          <li key={s.from} className="grid grid-cols-[3.5rem_1fr_3.5rem] items-center gap-2 text-sm tabular-nums">
            <span className="text-muted">{day.format(s.from)}</span>
            <span aria-hidden className="h-3"><span className="block h-full rounded-r-[4px] bg-accent" style={{ width: `${Math.max(1, (100 * s.rate) / top)}%` }} /></span>
            <span className="text-right">{num(s.rate)}</span>
          </li>
        ))}
      </ul>
    </figure>
  );
}

/** Lo que más me está costando, a partir de las decisiones ya juzgadas en este dispositivo. */
export function Leaks({ onGo }: { onGo: (to: "recordings" | "preflop" | "coach") => void }) {
  const all = useSyncExternalStore(subscribe, judgedList, judgedOnServer);
  const [span, setSpan] = useState<(typeof SPANS)[number][0]>("5");
  const [asking, setAsking] = useState(false);
  const { decisions, unsure, mistakes, lost, leaks, sessions } = reportOf(all, Number(span));
  const go = "min-h-12 rounded-xl bg-panel px-4 text-left font-semibold text-accent";
  if (!all.length) return (
    <section className="flex flex-col gap-4" aria-label="Tus fugas">
      <h2 className="text-xl font-bold">Tus fugas</h2>
      <p className="text-[15px] leading-relaxed">Aquí verás en qué tipo de jugada se te va más dinero. Todavía no he visto ninguna decisión tuya. Se anotan solas cuando:</p>
      <button type="button" className={go} onClick={() => onGo("recordings")}>Revisas las decisiones de un video</button>
      <button type="button" className={go} onClick={() => onGo("preflop")}>Practicas las tablas preflop</button>
      <button type="button" className={go} onClick={() => onGo("coach")}>Juegas contra un rival</button>
      <p className="text-xs leading-relaxed text-muted">Todo queda en este dispositivo.</p>
    </section>
  );
  return (
    <section className="flex flex-col gap-4" aria-label="Tus fugas">
      <h2 className="text-xl font-bold">Tus fugas</h2>
      <Segments label="Sesiones" value={span} options={SPANS} onChange={setSpan} />
      <p className="text-[15px] leading-relaxed" data-testid="leaks-total">
        {decisions === 0 ? "Ninguna decisión con cifra fiable en estas sesiones."
          : <>{times(decisions, "decisión", "decisiones")} en {times(sessions.length, "sesión", "sesiones")}: {mistakes === 0 ? "ningún error medible." : <>{times(mistakes, "error", "errores")} que suman <b className="text-warn tabular-nums">{num(lost)} BB</b>.</>}</>}
        {unsure > 0 && ` Otras ${times(unsure, "queda", "quedan")} fuera de la cuenta por no tener cifra fiable.`}
      </p>
      {leaks.length > 0 && <ol className="flex flex-col gap-3" aria-label="Las más caras">{leaks.slice(0, 3).map((l, i) => <Card key={l.spot} leak={l} rank={i + 1} />)}</ol>}
      <Trend sessions={sessions} />
      {leaks.length > 3 && (
        <details className="rounded-2xl bg-panel p-4">
          <summary className="-my-1 min-h-11 py-2.5 text-sm font-semibold">El resto</summary>
          <ul className="flex flex-col gap-2 pt-1 text-sm">{leaks.slice(3).map((l) => <li key={l.spot} className="flex justify-between gap-3"><span>{spotName(l.spot)} <span className="text-muted">({l.mistakes} de {l.decisions})</span></span><span className="shrink-0 tabular-nums">−{num(l.lost)} BB</span></li>)}</ul>
        </details>
      )}
      <p className="text-xs leading-relaxed text-muted">
        El EV perdido es la diferencia de media entre lo que hiciste y lo mejor, no lo que ganaste o perdiste en la mano. Las diferencias menores que el margen de error no cuentan como fallo.
      </p>
      {asking ? (
        <div className="flex gap-2">
          <button type="button" className="min-h-11 flex-1 rounded-xl bg-warn font-semibold text-felt" onClick={() => { forget(); setAsking(false); }}>Borrar las {all.length}</button>
          <button type="button" className="min-h-11 flex-1 rounded-xl bg-panel" onClick={() => setAsking(false)}>Conservarlas</button>
        </div>
      ) : <button type="button" className="min-h-11 text-sm text-muted" onClick={() => setAsking(true)}>Borrar el registro</button>}
    </section>
  );
}
