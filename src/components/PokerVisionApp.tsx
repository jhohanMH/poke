"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { current, sessions, sessionsOnServer, subscribeSessions } from "@/sessions/store";
import { Coach } from "./Coach";
import { DiagnosticsPanel } from "./DiagnosticsPanel";
import { InstallButton } from "./InstallButton";
import { Leaks } from "./leaks/Leaks";
import { resumeCapture } from "./live/Capture";
import { Live } from "./live/Live";
import { Meter, useDiagnostics } from "./Meter";
import { MyTable } from "./preflop/MyTable";
import { PreflopTables } from "./preflop/PreflopTables";
import { PushFoldTrainer } from "./PushFoldTrainer";
import { RecordingReview } from "./RecordingReview";
import { Replay } from "./session/Replay";
import { SessionLog } from "./session/SessionLog";
import { SessionScreen } from "./session/SessionScreen";
import { RivalSession } from "./strategy/RivalSession";
import { EMPTY_DRAFT, SpotAnalyzer } from "./strategy/SpotAnalyzer";
import { TablePushFold } from "./strategy/TablePushFold";
import { Segments } from "./strategy/Working";
import { EMPTY_SITUATION, Trainer } from "./Trainer";

const TABS = {
  coach: { name: "Entrenar", icon: "M2 8 12 3l10 5-10 5L2 8Zm4 3v6q6 5 12 0v-6m4-3v8" },
  trainer: { name: "Calcular · Calculadora", icon: "M6 3h12a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM8 7h8M8 12h.01M12 12h.01M16 12h.01M8 16h.01M12 16h.01M16 16h.01" },
  preflop: { name: "Preflop", icon: "M12 3c3 4 7 6 7 10a4 4 0 0 1-6 3l1 5h-4l1-5a4 4 0 0 1-6-3c0-4 4-6 7-10Z" },
  recordings: { name: "Videos · Grabaciones", icon: "M4 6h16v12H4ZM10 9l5 3-5 3Z" },
  leaks: { name: "Fugas", icon: "M12 3q6 7 6 11a6 6 0 0 1-12 0q0-4 6-11ZM9 14a3 3 0 0 0 3 3" },
  diagnostics: { name: "Pruebas · Diagnóstico", icon: "M3 12h4l3-8 4 16 3-8h4" },
} as const;
type Tab = keyof typeof TABS;

/** El acceso directo del icono abre la app con `?sesion`. */
const byShortcut = () => new URLSearchParams(location.search).has("sesion");
const never = () => () => undefined;

export function PokerVisionApp() {
  const [tab, setTab] = useState<Tab>("coach");
  const [situation, setSituation] = useState(EMPTY_SITUATION);
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [practice, setPractice] = useState<"lessons" | "rival" | "mine">("lessons");
  const [calculator, setCalculator] = useState<"equity" | "spot">("equity");
  const [preflop, setPreflop] = useState<"tables" | "drill" | "mine" | "shove">("tables");
  const [shove, setShove] = useState<"pair" | "table">("pair");
  const [live, setLive] = useState(false);
  useEffect(() => {
    void resumeCapture().then(resume => { if (resume) setLive(true); });
  }, []);
  const [review, setReview] = useState<"leaks" | "sessions">("leaks");
  const session = current(useSyncExternalStore(subscribeSessions, sessions, sessionsOnServer));
  const shortcut = useSyncExternalStore(never, byShortcut, () => false);
  /** null: lo que diga el acceso directo con el que se abrió. */
  const [asked, setAsked] = useState<boolean | null>(null);
  // Con una partida abierta, la app no enseña nada más.
  const inSession = session !== null || (asked ?? shortcut);
  const { overlay } = useDiagnostics();
  const open = (t: Tab) => {
    setTab(t);
    window.scrollTo(0, 0);
  };
  return (
    <>
      <Meter />
      {live && !inSession && <Live onClose={() => setLive(false)} />}
      {inSession && <SessionScreen session={session} onClose={() => setAsked(false)} onDone={() => { setAsked(false); setReview("sessions"); open("leaks"); }} />}
      <main inert={inSession} className={`mx-auto flex min-h-dvh max-w-md flex-col gap-4 px-4 pb-[calc(5.5rem+env(safe-area-inset-bottom))] ${overlay ? "pt-[calc(2rem+env(safe-area-inset-top))]" : "pt-[max(1rem,env(safe-area-inset-top))]"}`}>
        <header className="flex min-h-10 items-center justify-between">
          <h1 className="flex items-center gap-2 text-lg font-bold tracking-tight">
            <svg viewBox="0 0 32 32" className="size-8" aria-hidden><rect width="32" height="32" rx="10" fill="#6cecbd"/><path d="M16 5C13 10 7 13 7 18a5 5 0 0 0 8 4l-2 5h6l-2-5a5 5 0 0 0 8-4c0-5-6-8-9-13Z" fill="#062b21"/></svg>
            <span className="whitespace-nowrap">ApexPoker <span className="font-medium text-emerald-300 max-[379px]:hidden">Vision</span></span>
          </h1>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => setAsked(true)} className="h-10 whitespace-nowrap rounded-lg bg-panel px-3 text-sm font-semibold text-accent">Sesión</button>
            <button type="button" onClick={() => setLive(true)} className="h-10 whitespace-nowrap rounded-lg bg-panel px-3 text-sm font-semibold text-accent">En vivo</button>
          </div>
        </header>
        <InstallButton />
        {/* Las secciones siguen montadas: cambiar de una a otra no interrumpe un análisis. */}
        <div hidden={tab !== "coach"} className="flex flex-col gap-4">
          <Segments label="Práctica" value={practice} options={[["lessons", "24 decisiones"], ["rival", "Contra un rival"], ["mine", "Mis manos"]]} onChange={setPractice} />
          <div hidden={practice !== "lessons"}><Coach /></div>
          <div hidden={practice !== "rival"}><RivalSession /></div>
          <div hidden={practice !== "mine"}><Replay onReview={() => open("recordings")} /></div>
        </div>
        <div hidden={tab !== "trainer"} className="flex flex-col gap-4">
          <Segments label="Cálculo" value={calculator} options={[["equity", "Equity rápida"], ["spot", "Jugada completa"]]} onChange={setCalculator} />
          <div hidden={calculator !== "equity"}><Trainer situation={situation} onChange={setSituation} /></div>
          <div hidden={calculator !== "spot"}><SpotAnalyzer draft={draft} onChange={setDraft} /></div>
        </div>
        <div hidden={tab !== "preflop"} className="flex flex-col gap-4">
          <Segments label="Preflop" value={preflop} options={[["tables", "Tablas"], ["drill", "Practicar"], ["mine", "Mi mesa"], ["shove", "All-in"]]} onChange={setPreflop} />
          {tab === "preflop" && (preflop === "tables" || preflop === "drill") && <PreflopTables practice={preflop === "drill"} />}
          <div hidden={preflop !== "mine"}><MyTable /></div>
          <div hidden={preflop !== "shove"} className="flex flex-col gap-4">
            <Segments label="Mesa" value={shove} options={[["pair", "Mano a mano"], ["table", "Mesa completa"]]} onChange={setShove} />
            <div hidden={shove !== "pair"}><PushFoldTrainer /></div>
            <div hidden={shove !== "table"}><TablePushFold /></div>
          </div>
        </div>
        <div hidden={tab !== "recordings"}>
          <RecordingReview onStudy={(s) => { setSituation(s); setCalculator("equity"); open("trainer"); }} onDecide={(d) => { setDraft(d); setCalculator("spot"); open("trainer"); }} onLeaks={() => { setReview("sessions"); open("leaks"); }} />
        </div>
        <div hidden={tab !== "leaks"} className="flex flex-col gap-4">
          <Segments label="Revisión" value={review} options={[["leaks", "Fugas"], ["sessions", "Sesiones"]]} onChange={setReview} />
          <div hidden={review !== "sessions"}><SessionLog onOpen={() => setAsked(true)} /></div>
          <div hidden={review !== "leaks"}><Leaks onGo={(to) => { if (to === "coach") setPractice("rival"); if (to === "preflop") setPreflop("drill"); open(to); }} /></div>
        </div>
        <div hidden={tab !== "diagnostics"}><DiagnosticsPanel /></div>
      </main>
      <nav aria-label="Secciones" inert={inSession} className="fixed inset-x-0 bottom-0 z-10 border-t border-ink/10 bg-panel pb-[env(safe-area-inset-bottom)]">
        <div className="mx-auto grid max-w-md grid-cols-6">
          {(Object.keys(TABS) as Tab[]).map((t) => (
            <button key={t} type="button" onClick={() => open(t)} aria-label={TABS[t].name} aria-current={tab === t ? "page" : undefined} className={`flex h-16 flex-col items-center justify-center gap-1 text-[11px] ${tab === t ? "font-semibold text-accent" : "text-muted"}`}>
              <svg viewBox="0 0 24 24" aria-hidden className="size-6 fill-none stroke-current stroke-2" strokeLinecap="round" strokeLinejoin="round"><path d={TABS[t].icon} /></svg>
              {t === "trainer" ? "Calcular" : t === "recordings" ? "Videos" : t === "diagnostics" ? "Pruebas" : TABS[t].name}
            </button>
          ))}
        </div>
      </nav>
    </>
  );
}
