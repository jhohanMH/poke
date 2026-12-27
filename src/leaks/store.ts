import { savedList } from "@/shared/saved-list";
import type { Judged } from "./record";

/** Meses de uso normal. Las más antiguas dejan sitio a las nuevas. */
const LIMIT = 3000;
const list = savedList<Judged>("apexpoker:decisiones", (d) => typeof d?.id === "string" && typeof d.at === "number" && typeof d.spot === "string");

/** Todo queda en este dispositivo: solo sale si el usuario lo exporta. */
export function note(...fresh: Judged[]) {
  const old = new Map(list.read().map((d) => [d.id, d]));
  // Analizar otra vez el mismo video no cambia el día en que se jugó.
  for (const d of fresh) old.set(d.id, { ...d, at: old.get(d.id)?.at ?? d.at });
  list.write([...old.values()].sort((a, b) => a.at - b.at).slice(-LIMIT));
}
/** Una decisión tomada ahora mismo en la app. */
export function noteNow(d: Omit<Judged, "id" | "at">) {
  const at = Date.now();
  note({ ...d, at, id: `${d.source}:${at}` });
}
export const forget = () => list.write([]);
export const judgedList = list.read;
export const judgedOnServer = list.onServer;
export const subscribe = list.subscribe;
