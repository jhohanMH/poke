import { rankOf, suitOf, type Card } from "@/shared/cards";
import { strengthNow } from "@/worker/evaluator";
import { straightIn } from "./hand-reading";
import { remaining } from "./matchup";

/** Rasgos de la mesa que se pueden contar. */
export interface Texture {
  /** Cartas del palo más repetido. */
  suited: number;
  suit: number | null;
  paired: boolean;
  high: number;
  /** Pares de rangos que ya hacen escalera. */
  straights: number;
  /** Cartas de la próxima calle con las que la mejor mano posible de ahora deja de serlo. */
  nutChanges: number;
  /** Cartas posibles en la próxima calle; 0 en el river. */
  nextCards: number;
}

export function readTexture(board: readonly Card[]): Texture {
  const bySuit = [0, 0, 0, 0];
  for (const c of board) bySuit[suitOf(c)]++;
  const suited = Math.max(...bySuit);
  const ranks = board.map(rankOf);
  const mask = ranks.reduce((m, r) => m | (1 << r), 0);
  let straights = 0;
  const alone = straightIn(mask);
  for (let a = 0; a < 13; a++) for (let b = a; b < 13; b++) if (straightIn(mask | (1 << a) | (1 << b)) > alone) straights++;
  const deck = board.length < 5 ? remaining(board) : [];
  return {
    suited,
    suit: suited >= 2 ? bySuit.indexOf(suited) : null,
    paired: new Set(ranks).size < ranks.length,
    high: Math.max(...ranks),
    straights,
    nutChanges: board.length < 5 ? countNutChanges(board, deck) : 0,
    nextCards: deck.length,
  };
}

function best(board: readonly Card[], deck: readonly Card[]): { top: number; hands: [Card, Card][] } {
  let top = -1;
  let hands: [Card, Card][] = [];
  for (let i = 1; i < deck.length; i++)
    for (let j = 0; j < i; j++) {
      const v = strengthNow([deck[i], deck[j], ...board]);
      if (v > top) {
        top = v;
        hands = [[deck[i], deck[j]]];
      } else if (v === top) hands.push([deck[i], deck[j]]);
    }
  return { top, hands };
}

function countNutChanges(board: readonly Card[], deck: readonly Card[]): number {
  const now = best(board, deck);
  let changes = 0;
  for (const c of deck) {
    const after = [...board, c];
    const alive = now.hands.filter((h) => !h.includes(c));
    const kept = Math.max(-1, ...alive.map((h) => strengthNow([...h, ...after])));
    if (kept < best(after, deck.filter((d) => d !== c)).top) changes++;
  }
  return changes;
}
