"use client";

import { useState } from "react";
import { PushFoldTrainer } from "./PushFoldTrainer";
import { RecordingReview } from "./RecordingReview";
import { EMPTY_SITUATION, Trainer } from "./Trainer";

const TABS = { trainer: "Calculadora", pushFold: "All-in o fold", recordings: "Grabaciones" } as const;
type Tab = keyof typeof TABS;

export function PokerVisionApp() {
  const [tab, setTab] = useState<Tab>("trainer");
  const [situation, setSituation] = useState(EMPTY_SITUATION);
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))]">
      <h1 className="text-xl font-semibold">ApexPoker Vision</h1>
      <nav aria-label="Secciones" className="grid grid-cols-3 rounded-lg bg-panel p-1">
        {(Object.keys(TABS) as Tab[]).map((t) => (
          <button key={t} type="button" onClick={() => setTab(t)} aria-current={tab === t ? "page" : undefined} className={`h-11 rounded-md text-sm ${tab === t ? "bg-felt font-semibold" : "text-muted"}`}>
            {TABS[t]}
          </button>
        ))}
      </nav>
      {/* Las secciones siguen montadas: cambiar de una a otra no interrumpe un análisis. */}
      <div hidden={tab !== "trainer"}><Trainer situation={situation} onChange={setSituation} /></div>
      <div hidden={tab !== "pushFold"}><PushFoldTrainer /></div>
      <div hidden={tab !== "recordings"}>
        <RecordingReview onStudy={(s) => { setSituation(s); setTab("trainer"); window.scrollTo(0, 0); }} />
      </div>
    </main>
  );
}
