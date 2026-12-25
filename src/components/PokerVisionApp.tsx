"use client";

import { useState } from "react";
import { DiagnosticsPanel } from "./DiagnosticsPanel";
import { InstallButton } from "./InstallButton";
import { Meter, useDiagnostics } from "./Meter";
import { PushFoldTrainer } from "./PushFoldTrainer";
import { RecordingReview } from "./RecordingReview";
import { EMPTY_SITUATION, Trainer } from "./Trainer";

const TABS = {
  trainer: { name: "Calculadora", icon: "M6 3h12a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM8 7h8M8 12h.01M12 12h.01M16 12h.01M8 16h.01M12 16h.01M16 16h.01" },
  pushFold: { name: "All-in o fold", icon: "M12 3c3 4 7 6 7 10a4 4 0 0 1-6 3l1 5h-4l1-5a4 4 0 0 1-6-3c0-4 4-6 7-10Z" },
  recordings: { name: "Grabaciones", icon: "M4 6h16v12H4ZM10 9l5 3-5 3Z" },
  diagnostics: { name: "Diagnóstico", icon: "M3 12h4l3-8 4 16 3-8h4" },
} as const;
type Tab = keyof typeof TABS;

export function PokerVisionApp() {
  const [tab, setTab] = useState<Tab>("trainer");
  const [situation, setSituation] = useState(EMPTY_SITUATION);
  const { overlay } = useDiagnostics();
  const open = (t: Tab) => {
    setTab(t);
    window.scrollTo(0, 0);
  };
  return (
    <>
      <Meter />
      <main className={`mx-auto flex min-h-dvh max-w-md flex-col gap-4 px-4 pb-[calc(5.5rem+env(safe-area-inset-bottom))] ${overlay ? "pt-[calc(2rem+env(safe-area-inset-top))]" : "pt-[max(1rem,env(safe-area-inset-top))]"}`}>
        <header className="flex min-h-10 items-center justify-between">
          <h1 className="text-xl font-semibold">ApexPoker Vision</h1>
          <InstallButton />
        </header>
        {/* Las secciones siguen montadas: cambiar de una a otra no interrumpe un análisis. */}
        <div hidden={tab !== "trainer"}><Trainer situation={situation} onChange={setSituation} /></div>
        <div hidden={tab !== "pushFold"}><PushFoldTrainer /></div>
        <div hidden={tab !== "recordings"}>
          <RecordingReview onStudy={(s) => { setSituation(s); open("trainer"); }} />
        </div>
        <div hidden={tab !== "diagnostics"}><DiagnosticsPanel /></div>
      </main>
      <nav aria-label="Secciones" className="fixed inset-x-0 bottom-0 z-10 border-t border-ink/10 bg-panel pb-[env(safe-area-inset-bottom)]">
        <div className="mx-auto grid max-w-md grid-cols-4">
          {(Object.keys(TABS) as Tab[]).map((t) => (
            <button key={t} type="button" onClick={() => open(t)} aria-current={tab === t ? "page" : undefined} className={`flex h-16 flex-col items-center justify-center gap-1 text-xs ${tab === t ? "font-semibold text-accent" : "text-muted"}`}>
              <svg viewBox="0 0 24 24" aria-hidden className="size-6 fill-none stroke-current stroke-2" strokeLinecap="round" strokeLinejoin="round"><path d={TABS[t].icon} /></svg>
              {TABS[t].name}
            </button>
          ))}
        </div>
      </nav>
    </>
  );
}
