import type { Card } from "@/shared/cards";
import { costOf, type Analysis } from "@/strategy/analyse-spot";
import type { Move, MoveKind } from "@/strategy/betting";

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

/** Lo que cuesta una jugada. Por debajo del margen de error de la solución no es un fallo. */
export function lostBy(a: Analysis, chosen: number): number | null {
  const cost = costOf(a, chosen);
  return cost === null ? null : cost > a.margin ? cost : 0;
}

/** La opción estudiada más parecida a lo que se jugó: el tamaño casi nunca coincide al céntimo. */
export function closestOption(options: Analysis["options"], played: Move): number | null {
  const same = options.flatMap(({ move }, i) => (move.kind === played.kind ? [[i, Math.abs(move.to - played.to)] as const] : []));
  return same.length ? same.reduce((a, b) => (b[1] < a[1] ? b : a))[0] : null;
}

/** Convierte una decisión analizada en una anotación, con los importes en ciegas grandes. */
export function judged<T extends Pick<Judged, "source" | "hand" | "board">>(a: Analysis, chosen: number, { initiative, ...rest }: T & { initiative: boolean }) {
  return { ...rest, spot: spotOf(a, initiative), lost: lostBy(a, chosen), did: a.options[chosen].move.kind, best: a.options[a.verdict.base].move.kind };
}
