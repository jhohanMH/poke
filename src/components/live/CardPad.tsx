import { makeCard, type Card } from "@/shared/cards";
import { cardLabel, rankLabel, SUIT_COLORS, SUIT_SYMBOLS } from "../CardFace";

const ORDER: readonly Card[] = Array.from({ length: 13 }, (_, r) => [3, 2, 1, 0].map((s) => makeCard(12 - r, s))).flat();

/** El único que se escribe con dos cifras: va más pequeño para caber en una pantalla estrecha. */
const TEN = 8;

/** La baraja entera a la vista: un toque por carta. Dos valores por fila, siempre con los palos en el mismo orden. */
export function CardPad({ used, blocked = false, onPick, children }: { used: readonly Card[]; blocked?: boolean; onPick: (card: Card, at: number) => void; children?: React.ReactNode }) {
  return (
    <div role="group" aria-label="Baraja" className="grid min-h-0 flex-1 grid-cols-8 grid-rows-7 gap-1">
      {ORDER.map((c, i) => (
        <button
          key={c} type="button" aria-label={cardLabel(c)} disabled={blocked || used.includes(c)} onClick={event => onPick(c, event.timeStamp)}
          className={`flex min-h-0 items-center justify-center gap-px rounded-md bg-paper font-bold leading-none disabled:opacity-15 ${c >> 2 === TEN ? "text-lg tracking-tighter" : "text-xl"} ${i % 8 === 4 ? "ml-1" : ""} ${SUIT_COLORS[c & 3]}`}
        >
          {rankLabel(c >> 2)}<span aria-hidden className={c >> 2 === TEN ? "text-base" : "text-lg"}>{SUIT_SYMBOLS[c & 3]}</span>
        </button>
      ))}
      {children}
    </div>
  );
}
