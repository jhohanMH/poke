"use client";

import { useEffect, useState } from "react";
import { announce, askToNotify } from "@/sessions/notify";
import { alertOf, CAP, ENTRIES, minutesOf, money, restingUntil, resultOf, STOP, WARNINGS, type Played } from "@/sessions/session";
import { change, open, sessions, tick } from "@/sessions/store";
import { useBack } from "../useBack";

const clock = new Intl.DateTimeFormat("es", { hour: "2-digit", minute: "2-digit" });
const lasted = (minutes: number) => [minutes >= 60 && `${Math.floor(minutes / 60)} h`, (minutes < 60 || minutes % 60 > 0) && `${minutes % 60} min`].filter(Boolean).join(" ");
const quiet = "min-h-11 rounded-xl text-sm text-muted";
const amount = (text: string) => {
  const n = Number(text.replace(",", "."));
  return text.trim() && Number.isFinite(n) && n >= 0 ? n : null;
};

/** La hora, al segundo y también al volver a la app. */
function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const update = () => setNow(Date.now());
    const id = setInterval(update, 1000);
    document.addEventListener("visibilitychange", update);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);
  return now;
}

function Start({ now, onClose }: { now: number; onClose: () => void }) {
  const [entry, setEntry] = useState<number>(() => sessions().at(-1)?.entry ?? ENTRIES[1]);
  const resting = restingUntil(sessions(), now);
  useBack(onClose);
  return (
    <>
      <div className="flex flex-1 flex-col justify-center gap-6">
        <p className="text-[15px] leading-relaxed">Aviso a los {WARNINGS.join(" y ")} minutos. A las {CAP / 60} horas se cierra sola.</p>
        <div role="group" aria-label="Lo que cuesta cada entrada" className="flex flex-col gap-2">
          <h3 className="text-lg font-bold">Lo que cuesta tu entrada</h3>
          <div className="grid grid-cols-4 gap-2">
            {ENTRIES.map((e) => <button key={e} type="button" aria-pressed={entry === e} onClick={() => setEntry(e)} className={`min-h-14 rounded-2xl text-xl font-bold tabular-nums ${entry === e ? "bg-accent text-felt" : "bg-panel text-muted"}`}>{money(e)}</button>)}
          </div>
          <p className="text-sm text-muted">Al perder {STOP} entradas ({money(STOP * entry)}) te propongo parar.</p>
        </div>
      </div>
      {resting !== null && <p role="status" className="text-center text-warn">Has llegado a las {CAP / 60} horas. Descansa hasta las {clock.format(resting)}.</p>}
      <button type="button" disabled={resting !== null} onClick={() => { askToNotify(); void navigator.storage?.persist?.(); open(Date.now(), entry); }} className="min-h-20 rounded-2xl bg-accent text-2xl font-extrabold text-felt disabled:bg-panel disabled:text-muted">Empezar</button>
      <details className="text-sm text-muted">
        <summary className="min-h-11 py-3 text-center">Abrirla en un toque</summary>
        <p className="pb-2 leading-relaxed">Con la app instalada, mantén pulsado su icono y arrastra «Sesión» a la pantalla de inicio.</p>
      </details>
    </>
  );
}

function Running({ session: s, now }: { session: Played; now: number }) {
  const [asking, setAsking] = useState(false);
  const minutes = minutesOf(s, now);
  const alert = alertOf(s, now);
  const next = WARNINGS.find((m) => minutes < m);
  const last = s.marks.at(-1);
  const title = alert?.title;
  const text = alert?.text;
  useEffect(() => {
    if (title && text) void announce(title, text);
  }, [title, text]);
  const finish = () => change(s.start, { end: Date.now() });
  return (
    <>
      <div className="flex flex-col items-center gap-3 pt-2">
        <p className="text-6xl font-extrabold tabular-nums tracking-tight" data-testid="session-clock">{lasted(minutes)}</p>
        <div className="relative h-2 w-full rounded-full bg-panel" aria-hidden>
          <span className="block h-full rounded-full bg-accent" style={{ width: `${Math.min(100, (100 * minutes) / CAP)}%` }} />
          {WARNINGS.map((m) => <span key={m} className="absolute -top-0.5 h-3 w-0.5 bg-muted" style={{ left: `${(100 * m) / CAP}%` }} />)}
        </div>
        {!alert && <p className="text-sm text-muted">{next ? `Próximo aviso a los ${next} minutos.` : `Se cierra a las ${CAP / 60} horas.`}</p>}
      </div>
      {alert && (
        <div role="alert" className="flex flex-col gap-3 rounded-2xl border border-warn/50 bg-panel p-4">
          <p className="text-xl font-bold text-warn">{alert.title}</p>
          <p className="text-[15px] leading-relaxed">{alert.text}</p>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={finish} className="min-h-12 rounded-xl bg-warn font-semibold text-felt">Terminar aquí</button>
            <button type="button" onClick={() => change(s.start, alert.seen)} className="min-h-12 rounded-xl bg-felt">Seguir</button>
          </div>
        </div>
      )}
      <button type="button" onClick={() => change(s.start, (x) => ({ marks: [...x.marks, Date.now()] }))} className="flex min-h-24 flex-1 flex-col items-center justify-center gap-1 rounded-3xl bg-accent text-felt">
        <span className="text-3xl font-extrabold">Marcar mano</span>
        <span role="status" className="text-base tabular-nums">{last ? `${s.marks.length} ${s.marks.length === 1 ? "marcada" : "marcadas"}, la última a las ${clock.format(last)}` : "Para repasarla en la grabación"}</span>
      </button>
      <button type="button" onClick={() => change(s.start, (x) => ({ busted: x.busted + 1 }))} className="flex min-h-16 items-center justify-between gap-3 rounded-2xl bg-panel px-4 text-lg font-semibold">
        He perdido una entrada <span className={`tabular-nums ${s.busted ? "text-warn" : "text-muted"}`}>{s.busted} de {STOP}</span>
      </button>
      {!alert && (s.marks.length > 0 || s.busted > 0) && (
        <div className="grid grid-cols-2 gap-2">
          <button type="button" disabled={!s.marks.length} onClick={() => change(s.start, (x) => ({ marks: x.marks.slice(0, -1) }))} className={`${quiet} disabled:opacity-0`}>Quitar la última marca</button>
          <button type="button" disabled={!s.busted} onClick={() => change(s.start, (x) => ({ busted: x.busted - 1, stayed: Math.min(x.stayed, x.busted - 1) }))} className={`${quiet} disabled:opacity-0`}>Quitar una entrada</button>
        </div>
      )}
      {alert ? null : asking ? (
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={finish} className="min-h-12 rounded-xl bg-warn font-semibold text-felt">Sí, terminar</button>
          <button type="button" onClick={() => setAsking(false)} className="min-h-12 rounded-xl bg-panel">Seguir jugando</button>
        </div>
      ) : <button type="button" onClick={() => setAsking(true)} className="min-h-12 rounded-xl bg-panel text-muted">Terminar la sesión</button>}
      <p className="text-center text-xs text-muted">El resto de la app vuelve al terminar.</p>
    </>
  );
}

function Summary({ session: s, onDone }: { session: Played; onDone: () => void }) {
  const [before, setBefore] = useState(() => { const last = sessions().findLast((x) => x.start < s.start)?.after; return last == null ? "" : String(last).replace(".", ","); });
  const [after, setAfter] = useState("");
  const result = resultOf({ ...s, before: amount(before), after: amount(after) });
  const field = "min-h-14 w-full rounded-xl bg-panel px-3 text-xl font-bold tabular-nums text-ink";
  useEffect(() => {
    if (s.capped) void announce(`${CAP / 60} horas`, "La sesión se ha cerrado. Se acabó por hoy.");
  }, [s.capped]);
  return (
    <>
      <div className="flex flex-1 flex-col justify-center gap-5">
        <h3 className="text-2xl font-bold">{s.capped ? `${CAP / 60} horas: se acabó por hoy` : "Sesión terminada"}</h3>
        <p className="text-lg leading-relaxed">{lasted(minutesOf(s, s.end!))}. {s.marks.length} {s.marks.length === 1 ? "mano marcada" : "manos marcadas"}. {s.busted} {s.busted === 1 ? "entrada perdida" : "entradas perdidas"}.</p>
        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1 text-sm text-muted">Saldo al empezar<input inputMode="decimal" placeholder="8" className={field} value={before} onChange={(e) => setBefore(e.target.value)} /></label>
          <label className="flex flex-col gap-1 text-sm text-muted">Saldo al terminar<input inputMode="decimal" placeholder="9,40" className={field} value={after} onChange={(e) => setAfter(e.target.value)} /></label>
        </div>
        <p className={`min-h-9 text-3xl font-extrabold tabular-nums ${result === null || result >= 0 ? "text-accent" : "text-warn"}`} data-testid="session-result">{result === null ? "" : `${result > 0 ? "+" : ""}${money(result)}`}</p>
        <p className="text-sm leading-relaxed text-muted">Revisa después la grabación en Videos. Ahí se compara lo que jugaste con lo recomendado, empezando por las manos marcadas.</p>
      </div>
      <button type="button" onClick={() => { change(s.start, { before: amount(before), after: amount(after), filed: true }); onDone(); }} className="min-h-14 rounded-2xl bg-accent text-lg font-semibold text-felt">Guardar en el registro</button>
    </>
  );
}

/**
 * Lo único que se usa con la partida en marcha: reloj, stop-loss y marcar una mano. No dice nada sobre cómo jugar,
 * y mientras hay una sesión abierta ocupa toda la app.
 */
export function SessionScreen({ session, onClose, onDone }: { session: Played | null; onClose: () => void; onDone: () => void }) {
  const now = useNow();
  useEffect(() => tick(now), [now]);
  return (
    <div role="dialog" aria-modal="true" aria-label="Sesión" className="fixed inset-0 z-20 overflow-y-auto bg-felt px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]">
      <div className="mx-auto flex min-h-full w-full max-w-md flex-col gap-4">
        <header className="flex min-h-11 items-center justify-between">
          <h2 className="text-xl font-bold">Sesión</h2>
          {!session && <button type="button" onClick={onClose} className="min-h-11 rounded-lg px-3 text-sm font-semibold">Salir</button>}
        </header>
        {!session ? <Start now={now} onClose={onClose} /> : session.end === null ? <Running key={session.start} session={session} now={now} /> : <Summary key={session.start} session={session} onDone={onDone} />}
      </div>
    </div>
  );
}
