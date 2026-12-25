/** Carta como entero 0..51: `rango * 4 + palo`. Barato de transferir y de usar como índice. */
export type Card = number;

export const RANKS = ["2", "3", "4", "5", "6", "7", "8", "9", "T", "J", "Q", "K", "A"] as const;
export const SUITS = ["c", "d", "h", "s"] as const;

export type Rank = (typeof RANKS)[number];
export type Suit = (typeof SUITS)[number];

/** Orden fijo de las 7 zonas; el índice de cada una es su posición en este array. */
export const SLOTS = ["hero1", "hero2", "flop1", "flop2", "flop3", "turn", "river"] as const;

export type SlotId = (typeof SLOTS)[number];
