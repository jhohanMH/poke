import type { Judged } from "./record";

const KEY = "apexpoker:decisiones";
/** Meses de uso normal. Las más antiguas dejan sitio a las nuevas. */
const LIMIT = 3000;

let list: readonly Judged[] | null = null;
const none: readonly Judged[] = [];
const listeners = new Set<() => void>();

function read(): readonly Judged[] {
  if (list) return list;
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    list = Array.isArray(saved) ? (saved as Judged[]).filter((d) => typeof d?.id === "string" && typeof d.at === "number" && typeof d.spot === "string") : none;
  } catch {
    list = none;
  }
  return list;
}
function write(next: readonly Judged[]) {
  list = next;
  try {
    if (next.length) localStorage.setItem(KEY, JSON.stringify(next));
    else localStorage.removeItem(KEY);
  } catch {
    // Sin sitio o en modo privado: vale para esta visita.
  }
  listeners.forEach((l) => l());
}

/** Todo queda en este dispositivo: ni se envía ni entra en el informe de diagnóstico. */
export function note(...fresh: Judged[]) {
  const old = new Map(read().map((d) => [d.id, d]));
  // Analizar otra vez el mismo video no cambia el día en que se jugó.
  for (const d of fresh) old.set(d.id, { ...d, at: old.get(d.id)?.at ?? d.at });
  write([...old.values()].sort((a, b) => a.at - b.at).slice(-LIMIT));
}
/** Una decisión tomada ahora mismo en la app. */
export function noteNow(d: Omit<Judged, "id" | "at">) {
  const at = Date.now();
  note({ ...d, at, id: `${d.source}:${at}` });
}
export const forget = () => write(none);
export const judgedList = read;
export const judgedOnServer = () => none;
export function subscribe(listener: () => void) {
  listeners.add(listener);
  // Otra pestaña puede haber anotado algo.
  const other = (e: StorageEvent) => {
    if (e.key !== KEY) return;
    list = null;
    listener();
  };
  window.addEventListener("storage", other);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", other);
  };
}
