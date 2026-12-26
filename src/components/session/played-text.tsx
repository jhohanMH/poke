import type { Judged } from "@/leaks/record";
import { secondOf, secondText } from "@/leaks/second";
import type { Move } from "@/strategy/betting";
import { moveName, num } from "@/strategy/voice";
import { costOfPlayed } from "@/sessions/register";
import { CardFace, cardLabel } from "../CardFace";

/** La jugada dicha a quien la hizo: «retirarte», «pagar 7,7». */
export const toYou = (m: Move, toCall: number) => moveName(m, toCall).replace("retirarme", "retirarte");
export const percent = (x: number) => `${(100 * x).toLocaleString("es", { maximumFractionDigits: 1 })} %`;

/** Lo jugado frente a lo recomendado, y si la diferencia importa. */
export function comparison(d: Judged): { tone: "good" | "fine" | "bad" | "unknown"; text: string; second: string | null } {
  const { detail: x } = d;
  const cost = costOfPlayed(d);
  if (!x) return { tone: cost === null ? "unknown" : cost.kind === "error" ? "bad" : "good", text: cost === null ? "Sin cifra fiable." : cost.kind === "error" ? `Un error de ${num(cost.lost)} BB.` : "Lo recomendado o algo que vale lo mismo.", second: null };
  // Un pago se dice con lo que costaba; lo demás, con lo que se puso de verdad.
  const played = toYou(x.played, x.toCall);
  const best = toYou(x.options[x.best].move, x.toCall);
  const second = secondOf(x);
  const also = second && secondText(second, toYou(x.options[second.option].move, x.toCall));
  if (cost === null) return { tone: "unknown", text: `Jugaste ${played}. Lo recomendado era ${best}. Sin cifra fiable para compararlas.`, second: null };
  if (x.did === x.best) return { tone: "good", text: `Jugaste lo recomendado: ${played}.`, second: also };
  const facts = `Jugaste ${played}. Lo recomendado era ${best}.`;
  if (cost.kind === "error") return { tone: "bad", text: `${facts} Costó ${num(cost.lost)} BB, un ${percent(cost.share!)} del bote: es un error.`, second: null };
  return { tone: cost.kind === "same" ? "good" : "fine", text: `${facts} ${cost.lost < 0.05 ? "Vale lo mismo" : `Costó ${num(cost.lost)} BB, un ${percent(cost.share!)} del bote`}: da igual.`, second: null };
}

export function Cards({ hand, board }: Pick<Judged, "hand" | "board">) {
  return (
    <span className="flex flex-wrap items-center gap-3">
      <span className="flex gap-1" role="img" aria-label={`Tu mano, ${hand.map(cardLabel).join(", ")}`}>{hand.map((c) => <CardFace key={c} card={c} small />)}</span>
      {board.length > 0 && <span className="flex gap-1" role="img" aria-label={`Mesa, ${board.map(cardLabel).join(", ")}`}>{board.map((c) => <CardFace key={c} card={c} small />)}</span>}
    </span>
  );
}
