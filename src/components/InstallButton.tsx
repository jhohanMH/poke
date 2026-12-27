"use client";

import { useEffect, useState } from "react";

interface InstallPrompt extends Event {
  prompt(): Promise<{ outcome: "accepted" | "dismissed" }>;
}

/** Aparece solo cuando el navegador confirma que la app se puede instalar. */
export function InstallButton() {
  const [event, setEvent] = useState<InstallPrompt | null>(null);
  useEffect(() => {
    const offer = (e: Event) => {
      e.preventDefault();
      setEvent(e as InstallPrompt);
    };
    const done = () => setEvent(null);
    window.addEventListener("beforeinstallprompt", offer);
    window.addEventListener("appinstalled", done);
    return () => {
      window.removeEventListener("beforeinstallprompt", offer);
      window.removeEventListener("appinstalled", done);
    };
  }, []);
  if (!event) return null;
  return (
    <button
      type="button"
      onClick={() => void event.prompt().finally(() => setEvent(null))}
      className="min-h-11 rounded-xl border border-accent/40 px-4 text-sm font-semibold text-accent"
    >
      Instalar la app en este móvil
    </button>
  );
}
