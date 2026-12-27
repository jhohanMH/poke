import { SLOTS, type Card } from "@/shared/cards";
import { confidenceOf, doubtful, doubtsOf, type CardEvidence, type HandRecord } from "@/vision/hand-tracker";
import { CardFace, cardLabel } from "./CardFace";

const NAMES = ["tu primera carta", "tu segunda carta", "primera del flop", "segunda del flop", "tercera del flop", "turn", "river"] as const;
/** Se redondea hacia abajo: un 100 % queda para lo que confirma el usuario. */
const percent = (e: CardEvidence) => `${Math.floor(100 * confidenceOf(e))} %`;

/** De dónde sale esa confianza, dicho con lo que se vio. */
function why(e: CardEvidence): string {
  if (e.fixed) return "confirmada por ti";
  if (e.card === null) return "hay una carta que no se deja leer";
  return e.agree === e.seen ? `leída igual en ${e.seen} fotogramas` : `leída en ${e.agree} de ${e.seen} fotogramas`;
}

/** Las cartas de una mano con la confianza de cada una. Un toque las corrige. */
export function HandCards({ hand, onEdit }: { hand: HandRecord; onEdit?: (slot: number) => void }) {
  const doubts = doubtsOf(hand);
  const face = (i: number) => {
    const e = hand.evidence[i];
    if (!e) return null;
    const unsure = doubtful(e);
    return (
      <button
        key={SLOTS[i]} type="button" disabled={!onEdit} onClick={() => onEdit?.(i)} data-doubt={unsure || undefined}
        aria-label={`${e.card === null ? "Carta sin leer" : cardLabel(e.card)}, ${NAMES[i]}: confianza del ${percent(e)}, ${why(e)}${unsure ? ". Dudosa: tócala para corregirla" : ""}`}
        className="flex min-h-14 min-w-9 flex-col items-center justify-center gap-0.5"
      >
        <span className={`relative rounded-md ${unsure ? "outline-2 outline-offset-1 outline-warn" : ""}`}>
          {e.card === null ? <span className="flex h-9 w-7 items-center justify-center rounded-md border border-dashed border-warn text-lg font-bold text-warn">?</span> : <CardFace card={e.card} small />}
          {unsure && e.card !== null && <span aria-hidden className="absolute -right-1.5 -top-1.5 flex size-4 items-center justify-center rounded-full bg-warn text-[11px] font-bold leading-none text-felt">?</span>}
        </span>
        <span className={`text-[10px] leading-none tabular-nums ${unsure ? "font-semibold text-warn" : "text-muted"}`}>{percent(e)}</span>
      </button>
    );
  };
  return (
    <div className="flex flex-col gap-1.5" data-testid="hand-cards">
      <div className="flex flex-wrap items-center gap-0.5">
        {hand.evidence[0] || hand.evidence[1] ? [0, 1].map(face) : <span className="text-sm text-muted">Sin cartas propias</span>}
        <span className="w-2" />
        {[2, 3, 4, 5, 6].map(face)}
      </div>
      {doubts.length > 0 && (
        <p className="text-sm text-warn">
          {doubts.length === 1 ? `Una carta dudosa: ${why(hand.evidence[doubts[0]]!)}. Compruébala en el video y tócala.` : `${doubts.length} cartas dudosas. Compruébalas en el video y tócalas.`}
        </p>
      )}
    </div>
  );
}

/** Cartas de la mano que ya no se pueden elegir al corregir la de una zona. */
export const usedBut = (hand: HandRecord, slot: number): Card[] => hand.evidence.flatMap((e, i) => (i !== slot && e && e.card !== null ? [e.card] : []));
