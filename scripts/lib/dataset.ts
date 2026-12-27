import { createHash } from "node:crypto";
import { createReadStream, readFileSync } from "node:fs";
import { parseCards, SLOTS, type Card } from "@/shared/cards";

export interface HandTruth {
  id: string;
  rec: string;
  split: "dev" | "val";
  from: number;
  to: number;
  hero: string;
  board: string;
  seen: Record<string, number>;
}
type ByTime = Record<string, Record<string, string>>;
export interface TableTruth {
  button: string;
  0: string;
  3?: string;
  4?: string;
  5?: string;
  shown: Record<string, string>;
  winners: string[];
}
/** Nombre de cada asiento en las anotaciones: el mío y los del perfil, por orden. */
export const seatCode = (seat: number) => (seat === 0 ? "YO" : "ABCDEFGHI"[seat - 1]);
export const truth = JSON.parse(readFileSync("research/bcpoker/evidence/recordings.json", "utf8")) as {
  recordings: Record<string, { sha256: string; duration: number }>;
  hands: HandTruth[];
  pots: ByTime;
  stacks: ByTime;
  tables: Record<string, TableTruth>;
};

export async function sha256(file: string) {
  const h = createHash("sha256");
  for await (const chunk of createReadStream(file)) h.update(chunk as Buffer);
  return h.digest("hex");
}

/** Cartas esperadas por hueco (null = vacío) cuando se ven `count` cartas comunes. */
export function expected(hand: HandTruth, count: number): (Card | null)[] {
  const hero = parseCards(hand.hero);
  const board = parseCards(hand.board).slice(0, count);
  return SLOTS.map((_, i) => (i < 2 ? hero[i] : board[i - 2]) ?? null);
}

/** Ejecuta tareas de cuatro en cuatro. */
export async function pool<T, R>(items: T[], run: (item: T) => Promise<R>, size = 4): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: size }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await run(items[i]);
      }
    }),
  );
  return out;
}
