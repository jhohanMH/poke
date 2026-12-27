import type { Card } from "@/shared/cards";
import type { Analysis } from "@/strategy/analyse-spot";
import type { Move, MoveKind } from "@/strategy/betting";
import { costOfOption, type Priced } from "./second";

/** Familias de decisiones. Son pocas a propósito: con veinte manos por sesión, más detalle no enseñaría nada. */
export const SPOTS = {
  "pre-open": "Preflop: entrar el primero",
  "pre-cold": "Preflop: ante una subida, fuera de las ciegas",
  "pre-blinds": "Preflop: defender las ciegas",
  "pre-3bet": "Preflop: cuando te resuben",
  "pre-squeeze": "Preflop: tras una subida y alguien que paga",
  "flop-lead": "Flop con la iniciativa",
  "flop-follow": "Flop sin la iniciativa",
  "flop-bet": "Flop ante una apuesta",
  "flop-raise": "Flop cuando te suben",
  "turn-lead": "Turn con la iniciativa",
  "turn-follow": "Turn sin la iniciativa",
  "turn-bet": "Turn ante una apuesta",
  "turn-raise": "Turn cuando te suben",
  "river-lead": "River con la iniciativa",
  "river-follow": "River sin la iniciativa",
  "river-bet": "River ante una apuesta",
  "river-raise": "River cuando te suben",
} as const;
export type SpotKind = keyof typeof SPOTS;
export type Source = "video" | "rival" | "preflop";

/** Lo recomendado y lo jugado, con lo que hace falta para compararlos y para volver a jugar la decisión. */
export interface Detail extends Priced {
  options: readonly { move: Move; ev: number | null }[];
  /** Opción estudiada más parecida a lo que jugué, y lo que puse de verdad. */
  did: number;
  played: Move;
  toCall: number;
  /** La mano contada hasta ese momento. */
  story: string;
}

/** Una decisión ya juzgada. Importes en ciegas grandes. */
export interface Judged {
  /** La misma decisión analizada otra vez sustituye a la anterior. */
  id: string;
  /** Momento, en ms. */
  at: number;
  source: Source;
  spot: SpotKind;
  /** EV que costó de media frente a la mejor jugada; null si alguna de las dos va sin cifra. */
  lost: number | null;
  did: MoveKind;
  best: MoveKind;
  hand: Card[];
  board: Card[];
  /** Solo en las jugadas de verdad, que salen de una grabación. Las anotadas con versiones anteriores no lo llevan. */
  detail?: Detail;
}

const STREET = { 3: "flop", 4: "turn", 5: "river" } as const;

/** Qué clase de decisión es una de después del flop. */
export function spotOf(a: Pick<Analysis, "street" | "toCall" | "readings">, initiative: boolean): SpotKind {
  const street = STREET[a.street as 3 | 4 | 5];
  const raised = a.readings.some((r) => r.street === a.street && r.mine && (r.move.kind === "bet" || r.move.kind === "raise"));
  return `${street}-${a.toCall > 0 ? (raised ? "raise" : "bet") : initiative ? "lead" : "follow"}`;
}

/** Si llevaba yo la iniciativa al empezar la calle: aposté o subí por última vez en la anterior con apuestas. */
export function ledBy({ readings, street }: Pick<Analysis, "readings" | "street">, seat: 0 | 1, before: 0 | 1 | null): boolean {
  const earlier = readings.filter((r) => r.street < street);
  if (!earlier.length) return before === seat;
  const previous = earlier.filter((r) => r.street === street - 1);
  return previous.findLast((r) => r.move.kind === "bet" || r.move.kind === "raise")?.mine ?? false;
}

/** Las opciones de un análisis con lo que vale cada una. Sin veredicto con cifra, ninguna la lleva. */
export const pricedOf = ({ pot, margin, options, verdict }: Pick<Analysis, "pot" | "margin" | "options" | "verdict">): Priced =>
  ({ pot, margin, best: verdict.base, options: options.map((o) => ({ ev: verdict.kind === "number" ? o.ev : null })) });

/** Lo que cuesta una jugada. Si es una segunda opción válida, no es un fallo. */
export function lostBy(a: Parameters<typeof pricedOf>[0], chosen: number): number | null {
  const cost = costOfOption(pricedOf(a), chosen);
  return cost && (cost.kind === "error" ? cost.lost : 0);
}

/** La opción estudiada más parecida a lo que se jugó: el tamaño casi nunca coincide al céntimo. */
export function closestOption(options: Analysis["options"], played: Move): number | null {
  const same = options.flatMap(({ move }, i) => (move.kind === played.kind ? [[i, Math.abs(move.to - played.to)] as const] : []));
  return same.length ? same.reduce((a, b) => (b[1] < a[1] ? b : a))[0] : null;
}

/** Dos decimales bastan, y la lista ocupa la mitad. */
export const short = (x: number) => Math.round(100 * x) / 100;
export const shortMove = (m: Move): Move => ({ ...m, to: short(m.to) });

/** Convierte una decisión analizada en una anotación, con los importes en ciegas grandes. `real` es lo que se jugó en una grabación. */
export function judged<T extends Pick<Judged, "source" | "hand" | "board">>(a: Analysis, chosen: number, { initiative, real, ...rest }: T & { initiative: boolean; real?: Pick<Detail, "played" | "story"> }) {
  const { options, verdict: { base } } = a;
  const priced = pricedOf(a);
  const detail: Detail | undefined = real && {
    pot: short(a.pot), toCall: short(a.toCall), margin: short(a.margin), best: base, did: chosen, played: shortMove(real.played), story: real.story,
    options: options.map((o, i) => ({ move: shortMove(o.move), ev: priced.options[i].ev === null ? null : short(priced.options[i].ev!) })),
  };
  return { ...rest, spot: spotOf(a, initiative), lost: lostBy(a, chosen), did: options[chosen].move.kind, best: options[base].move.kind, ...(detail && { detail }) };
}
