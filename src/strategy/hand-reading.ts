import { rankOf, suitOf, type Card } from "@/shared/cards";
import { describe, type Category } from "@/worker/evaluator";

/** Cómo encaja una mano en la mesa. Todo se deduce de las cartas; no hay valoraciones. */
export type Made =
  | "straightFlush" | "quads" | "fullHouse" | "flush" | "straight"
  | "set" | "trips" | "twoPair" | "overpair" | "topPair" | "midPair" | "lowPair" | "underpair"
  | "aceHigh" | "highCard"
  /** Las cinco comunes son mejores que cualquier cosa que aporte la mano. */
  | "board";

export interface HandReading {
  made: Made;
  category: Category;
  /** Carta que acompaña a una pareja, 0..12, o null si no aplica. */
  kicker: number | null;
  /** Color al que ligaría con una carta más, o null. En el river no quedan proyectos. */
  flushDraw: "nut" | "draw" | null;
  /** Rangos que completan una escalera nueva con una carta más. */
  straightOuts: number;
  /** Dos cartas por encima de la mesa, sin ligar. */
  overcards: number;
  backdoorFlush: boolean;
}

export type Group = "strong" | "top" | "pair" | "draw" | "air";
export const GROUPS: readonly Group[] = ["strong", "top", "pair", "draw", "air"];

/** Rango más alto de la escalera que contiene la máscara, o -1; la rueda vale 3. */
export function straightIn(mask: number): number {
  for (let top = 12; top >= 4; top--) if (((mask >> (top - 4)) & 31) === 31) return top;
  return (mask & 0x100f) === 0x100f ? 3 : -1;
}

const maskOf = (cards: readonly Card[]) => cards.reduce((m, c) => m | (1 << rankOf(c)), 0);

export function readHand(hole: readonly [Card, Card], board: readonly Card[]): HandReading {
  const all = [...hole, ...board];
  const category = describe(all);
  const boardRanks = [...new Set(board.map(rankOf))].sort((a, b) => b - a);
  const [r1, r2] = hole.map(rankOf);
  const pocket = r1 === r2;
  const count = (r: number) => board.filter((c) => rankOf(c) === r).length;
  const hits = [r1, r2].filter((r) => count(r) > 0);
  const mask = maskOf(all);
  const alone = describe(board);

  let made: Made;
  let kicker: number | null = null;
  switch (category) {
    case "straightFlush":
    case "quads":
    case "fullHouse":
    case "flush":
    case "straight":
      made = category;
      break;
    case "trips":
      made = pocket && hits.length ? "set" : hits.length ? "trips" : "board";
      if (made === "trips") kicker = count(r1) >= 2 ? r2 : r1;
      break;
    case "twoPair": {
      // Con dos parejas en la mesa, la propia solo cuenta si supera a la menor de ellas.
      const pairs = boardRanks.filter((r) => count(r) === 2);
      const own = pocket ? r1 : Math.max(-1, ...hits);
      const useless = pairs.length === 2 && own < pairs[1];
      made = useless ? unpaired() : pocket || hits.length === 1 ? onePair() : "twoPair";
      break;
    }
    case "pair":
      made = pocket || hits.length ? onePair() : unpaired();
      break;
    default:
      made = unpaired();
  }
  // En el river, si la mano no mejora a la mesa se reparte: escalera, color o full comunes.
  if (board.length === 5 && category === alone && (category === "straight" || category === "flush" || category === "fullHouse" || category === "quads" || category === "straightFlush") && !improves(hole, board)) made = "board";

  function unpaired(): Made {
    return Math.max(r1, r2) === 12 ? "aceHigh" : "highCard";
  }
  function onePair(): Made {
    const r = pocket ? r1 : hits[0];
    if (!pocket) kicker = r1 === r ? r2 : r1;
    // Con una pareja en la mesa, la propia cuenta como una sola: todos comparten la otra.
    if (pocket) return r > boardRanks[0] ? "overpair" : "underpair";
    const place = boardRanks.indexOf(r);
    return place === 0 ? "topPair" : place === boardRanks.length - 1 && boardRanks.length > 2 ? "lowPair" : "midPair";
  }

  const open = board.length < 5;
  let flushDraw: HandReading["flushDraw"] = null;
  let backdoorFlush = false;
  if (open && category !== "flush" && category !== "straightFlush") {
    for (let s = 0; s < 4; s++) {
      const mine = hole.filter((c) => suitOf(c) === s);
      const shown = board.filter((c) => suitOf(c) === s);
      if (!mine.length) continue;
      if (mine.length + shown.length === 4) {
        // Es al máximo si la carta más alta que falta en la mesa la tengo yo.
        const missing = [12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0].find((r) => !shown.some((c) => rankOf(c) === r));
        flushDraw = mine.some((c) => rankOf(c) === missing) ? "nut" : "draw";
      }
      if (board.length === 3 && mine.length === 2 && shown.length === 1) backdoorFlush = true;
    }
  }
  let straightOuts = 0;
  const strongAlready = ["straight", "flush", "fullHouse", "quads", "straightFlush"].includes(category);
  if (open && !strongAlready) {
    const shown = maskOf(board);
    for (let r = 0; r < 13; r++) {
      if (mask & (1 << r)) continue;
      const mineTop = straightIn(mask | (1 << r));
      // Solo cuenta si la mano aporta algo: con esa carta la mesa sola no llega a la misma escalera.
      if (mineTop >= 0 && mineTop > straightIn(shown | (1 << r))) straightOuts++;
    }
  }
  const overcards = made === "highCard" || made === "aceHigh" ? [r1, r2].filter((r) => r > boardRanks[0]).length : 0;
  return { made, category, kicker, flushDraw, straightOuts, overcards, backdoorFlush };
}

/** Las cartas propias mejoran la jugada común en el river. */
function improves(hole: readonly [Card, Card], board: readonly Card[]): boolean {
  const boardMask = maskOf(board);
  const category = describe(board);
  if (category === "straight") return straightIn(boardMask | maskOf(hole)) > straightIn(boardMask);
  if (category === "flush" || category === "straightFlush") {
    const s = suitOf(board[0]);
    const low = Math.min(...board.map(rankOf));
    return hole.some((c) => suitOf(c) === s && rankOf(c) > low);
  }
  const counts = new Map<number, number>();
  for (const c of board) counts.set(rankOf(c), (counts.get(rankOf(c)) ?? 0) + 1);
  if (category === "quads") {
    const side = [...counts].find(([, n]) => n === 1)?.[0] ?? -1;
    return hole.some((c) => rankOf(c) > side && counts.get(rankOf(c)) !== 4);
  }
  const trips = [...counts].find(([, n]) => n === 3)?.[0] ?? -1;
  const pair = [...counts].find(([, n]) => n === 2)?.[0] ?? -1;
  const [a, b] = hole.map(rankOf);
  return (a === b && a > pair) || (a === pair || b === pair) && pair > trips || a === trips || b === trips;
}

export function groupOf(h: HandReading): Group {
  switch (h.made) {
    case "straightFlush": case "quads": case "fullHouse": case "flush": case "straight": case "set": case "trips": case "twoPair":
      return "strong";
    case "overpair": case "topPair":
      return "top";
    case "midPair": case "lowPair": case "underpair":
      return "pair";
    default:
      return h.flushDraw || h.straightOuts > 0 ? "draw" : "air";
  }
}
