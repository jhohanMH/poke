import { RANKS, rankOf, suitOf, type Card } from "@/shared/cards";

export const SUIT_SYMBOLS = ["♣", "♦", "♥", "♠"] as const;
export const SUIT_NAMES = ["tréboles", "diamantes", "corazones", "picas"] as const;
export const SUIT_COLORS = ["text-club", "text-diamond", "text-heart", "text-spade"] as const;
export const rankLabel = (rank: number) => (RANKS[rank] === "T" ? "10" : RANKS[rank]);
export const cardLabel = (card: Card) => `${rankLabel(rankOf(card))} de ${SUIT_NAMES[suitOf(card)]}`;

export function CardFace({ card, small = false }: { card: Card; small?: boolean }) {
  const size = small ? "h-9 w-7 text-sm" : "h-full w-full text-2xl";
  return (
    <span className={`flex flex-col items-center justify-center rounded-md bg-paper font-bold leading-none ${size} ${SUIT_COLORS[suitOf(card)]}`}>
      <span>{rankLabel(rankOf(card))}</span>
      <span aria-hidden>{SUIT_SYMBOLS[suitOf(card)]}</span>
    </span>
  );
}
