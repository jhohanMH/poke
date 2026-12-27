import { unpack, type PreflopFormat, type PreflopTable, type RawTable } from "./preflop-tables";

/** Cada tabla pesa lo suyo: se carga solo la que se mira. */
const LOADERS = {
  "torneo-100": () => import("./data/preflop/torneo-100.json"),
  "torneo-60": () => import("./data/preflop/torneo-60.json"),
  "torneo-40": () => import("./data/preflop/torneo-40.json"),
  "torneo-30": () => import("./data/preflop/torneo-30.json"),
  "torneo-20": () => import("./data/preflop/torneo-20.json"),
  "torneo-15": () => import("./data/preflop/torneo-15.json"),
  "torneo-10": () => import("./data/preflop/torneo-10.json"),
  "cash-100": () => import("./data/preflop/cash-100.json"),
  "cash-50": () => import("./data/preflop/cash-50.json"),
} satisfies Record<string, () => Promise<{ default: unknown }>>;
export type PreflopId = keyof typeof LOADERS;

export const PREFLOP: readonly { id: PreflopId; format: PreflopFormat; stack: number }[] = (Object.keys(LOADERS) as PreflopId[]).map((id) => {
  const [format, stack] = id.split("-");
  return { id, format: format as PreflopFormat, stack: Number(stack) };
});

const known = new Map<PreflopId, Promise<PreflopTable>>();
export function loadPreflop(id: PreflopId): Promise<PreflopTable> {
  let table = known.get(id);
  if (!table) {
    table = LOADERS[id]().then((m) => unpack(m.default as RawTable));
    // Un fallo de carga no debe recordarse.
    table.catch(() => known.delete(id));
    known.set(id, table);
  }
  return table;
}

/** La tabla con el stack más parecido, en proporción: entre 40 y 60, a 50 le toca la de 40. */
export function nearest(format: PreflopFormat, stack: number): (typeof PREFLOP)[number] {
  return PREFLOP.filter((t) => t.format === format).reduce((a, b) => (Math.abs(Math.log(b.stack / stack)) < Math.abs(Math.log(a.stack / stack)) ? b : a));
}
