"use client";

import { useState, useSyncExternalStore } from "react";
import type { Judged } from "@/leaks/record";
import { judgedList, judgedOnServer, subscribe } from "@/leaks/store";
import { num } from "@/strategy/voice";
import { costOfPlayed, exported, register, tally, type Entry } from "@/sessions/register";
import { minutesOf, money, resultOf } from "@/sessions/session";
import { sessions, sessionsOnServer, subscribeSessions } from "@/sessions/store";
import { saveFile } from "../save-file";
import { Cards, comparison } from "./played-text";

const day = new Intl.DateTimeFormat("es", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const STREETS: Record<number, string> = { 0: "Preflop", 3: "Flop", 4: "Turn", 5: "River" };
const TONES = { good: "text-accent", fine: "text-ink", bad: "text-warn", unknown: "text-muted" } as const;
const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;
const costly = (d: Judged) => costOfPlayed(d)?.lost ?? -1;

function Decision({ d }: { d: Judged }) {
  const { tone, text, second } = comparison(d);
  return (
    <li className="flex flex-col gap-1.5 border-t border-ink/10 pt-3" data-testid="played">
      <div className="flex items-center justify-between gap-2"><Cards hand={d.hand} board={d.board} /><span className="text-xs text-muted">{STREETS[d.board.length]}</span></div>
      <p className={`text-sm leading-relaxed ${TONES[tone]}`}>{text}</p>
      {second && <p className="text-xs leading-relaxed text-muted">{second}</p>}
    </li>
  );
}

function SessionCard({ entry: { played, from, to, decisions } }: { entry: Entry }) {
  const { sure, wrong, lost } = tally(decisions);
  const result = played && resultOf(played);
  const facts = played && [
    many(minutesOf(played, to), "minuto", "minutos"),
    played.marks.length > 0 && many(played.marks.length, "mano marcada", "manos marcadas"),
    played.busted > 0 && many(played.busted, "entrada perdida", "entradas perdidas"),
  ].filter(Boolean).join(", ");
  return (
    <li className="flex flex-col gap-3 rounded-2xl bg-panel p-4" data-testid="session">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="font-bold">{day.format(from)}</h3>
        {result !== null && <span className={`text-xl font-extrabold tabular-nums ${result >= 0 ? "text-accent" : "text-warn"}`}>{result > 0 ? "+" : ""}{money(result)}</span>}
      </div>
      <p className="text-sm text-muted">{facts || "Grabación revisada sin sesión abierta."}</p>
      {decisions.length === 0 ? <p className="text-sm">Falta revisar la grabación en Videos.</p> : (
        <>
          <p className="text-[15px] leading-relaxed">{many(sure, "decisión con cifra", "decisiones con cifra")}: {wrong === 0 ? "ningún error." : <>{many(wrong, "error", "errores")} que {wrong === 1 ? "costó" : "costaron"} <b className="text-warn tabular-nums">{num(lost)} BB</b>.</>}{decisions.length > sure && ` Sin cifra fiable: ${decisions.length - sure}.`}</p>
          <details>
            <summary className="-my-1 min-h-11 py-2.5 text-sm font-semibold text-accent">Lo que jugaste y lo recomendado</summary>
            <ul className="flex flex-col gap-3 pt-1">{[...decisions].sort((a, b) => costly(b) - costly(a)).map((d) => <Decision key={d.id} d={d} />)}</ul>
          </details>
        </>
      )}
    </li>
  );
}

/** Todas las partidas: resultado, tiempo y, si se revisó la grabación, lo jugado frente a lo recomendado. */
export function SessionLog({ onOpen }: { onOpen: () => void }) {
  const played = useSyncExternalStore(subscribeSessions, sessions, sessionsOnServer);
  const judged = useSyncExternalStore(subscribe, judgedList, judgedOnServer);
  const [notice, setNotice] = useState<string | null>(null);
  const entries = register(judged, played);
  const save = () => {
    const now = new Date();
    saveFile(`apexpoker-sesiones-${now.toISOString().slice(0, 10)}.json`, exported(entries, now.getTime()));
    setNotice("Guardado en Descargas.");
  };
  const copy = () => navigator.clipboard.writeText(exported(entries, new Date().getTime())).then(() => setNotice("Copiado."), save);
  return (
    <section className="flex flex-col gap-4" aria-label="Registro de sesiones">
      <h2 className="text-xl font-bold">Tus sesiones</h2>
      {entries.length === 0 ? (
        <>
          <p className="text-[15px] leading-relaxed">Aquí queda cada partida: cuánto duró, cómo acabó el saldo y, cuando revises la grabación, lo que jugaste frente a lo recomendado.</p>
          <button type="button" className="min-h-12 rounded-xl bg-accent font-semibold text-felt" onClick={onOpen}>Abrir una sesión</button>
        </>
      ) : (
        <>
          <ol className="flex flex-col gap-3">{entries.map((e) => <SessionCard key={`${e.played ? "s" : "v"}${e.from}`} entry={e} />)}</ol>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className="min-h-12 rounded-xl bg-panel font-semibold text-accent" onClick={save}>Exportar</button>
            <button type="button" className="min-h-12 rounded-xl bg-panel" onClick={() => void copy()}>Copiar</button>
          </div>
          {notice && <p role="status" className="text-sm text-accent">{notice}</p>}
        </>
      )}
    </section>
  );
}
