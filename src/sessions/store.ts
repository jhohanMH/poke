import { savedList } from "@/shared/saved-list";
import { begin, capAt, restingUntil, type Played } from "./session";

const LIMIT = 500;
const list = savedList<Played>("apexpoker:sesiones", (s) => typeof s?.start === "number" && Array.isArray(s.marks) && typeof s.entry === "number");

export const { read: sessions, onServer: sessionsOnServer, subscribe: subscribeSessions } = list;
/** La que está abierta, o la última si falta cerrar su resumen. */
export const current = (all: readonly Played[]): Played | null => {
  const last = all.at(-1);
  return last && !last.filed ? last : null;
};

export function change(start: number, patch: Partial<Played> | ((s: Played) => Partial<Played>)) {
  list.write(list.read().map((s) => (s.start === start ? { ...s, ...(typeof patch === "function" ? patch(s) : patch) } : s)));
}
export function open(now: number, entry: number) {
  const all = list.read();
  if (current(all) || restingUntil(all, now)) return;
  list.write([...all, begin(now, entry)].slice(-LIMIT));
}
/** Cierra la que haya pasado del tope. */
export function tick(now: number) {
  const s = current(list.read());
  if (s && capAt(s, now) !== s) change(s.start, capAt(s, now));
}
export const forgetSessions = () => list.write([]);
