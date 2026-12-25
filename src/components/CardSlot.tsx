import type { Card } from "@/shared/cards";
import { CardFace, cardLabel } from "./CardFace";

interface Props {
  name: string;
  card: Card | null;
  active: boolean;
  onSelect: () => void;
}

export function CardSlot({ name, card, active, onSelect }: Props) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-label={`${name}: ${card === null ? "vacía" : cardLabel(card)}`}
      className={`aspect-[5/7] w-full rounded-md outline-offset-2 ${active ? "outline-2 outline-accent" : ""} ${card === null ? "border border-dashed border-muted/60 text-xs text-muted" : ""}`}
    >
      {card === null ? name : <CardFace card={card} />}
    </button>
  );
}
