/** Carta como entero 0..51: `rango * 4 + palo`. Barato de transferir y de usar como índice. */
export type Card = number;

export const RANKS = ["2", "3", "4", "5", "6", "7", "8", "9", "T", "J", "Q", "K", "A"] as const;
export const SUITS = ["c", "d", "h", "s"] as const;

export type Rank = (typeof RANKS)[number];
export type Suit = (typeof SUITS)[number];

/** Orden fijo de las 7 zonas; el índice de cada una es su posición en este array. */
export const SLOTS = ["hero1", "hero2", "flop1", "flop2", "flop3", "turn", "river"] as const;

export type SlotId = (typeof SLOTS)[number];

export const rankOf = (card: Card) => card >> 2;
export const suitOf = (card: Card) => card & 3;
export const makeCard = (rank: number, suit: number): Card => rank * 4 + suit;
export const cardName = (card: Card) => RANKS[card >> 2] + SUITS[card & 3];

/** Acepta "Th", "10h" y mayúsculas en el palo. */
export function parseCard(text: string): Card {
  const m = /^(10|[2-9TJQKA])([cdhs])$/i.exec(text.trim());
  if (!m) throw new SyntaxError(`Carta no válida: ${text}`);
  const rank = m[1] === "10" ? "T" : m[1].toUpperCase();
  return makeCard(RANKS.indexOf(rank as Rank), SUITS.indexOf(m[2].toLowerCase() as Suit));
}
export const parseCards = (text: string) => text.split(/\s+/).filter(Boolean).map(parseCard);
