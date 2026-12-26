import type { Move } from "@/strategy/betting";
import type { Note } from "@/strategy/protocol";
import type { RangeSpec } from "@/strategy/ranges";
import { num } from "@/strategy/voice";
import { doubtsOf, playing, type HandRecord } from "./hand-tracker";
import { HERO, type TableAction, type TableHand } from "./table-line";

/** Una decisión propia de la grabación, lista para analizar. Importes en ciegas grandes. */
export interface PlayedDecision {
  street: 3 | 4 | 5;
  time: number;
  /** Calle desde la que solo quedábamos dos, con el bote y el stack efectivo de entonces. */
  from: 3 | 4 | 5;
  seat: 0 | 1;
  pot: number;
  stack: number;
  line: Move[][];
  /** Quien apostó o subió por última vez antes de esa calle, si sigue en la mano. */
  initiative: 0 | 1 | null;
  /** Asientos de la mesa que juegan la mano, por orden de actuación. */
  seats: readonly [number, number];
  /** Lo que hice de verdad. */
  played: Move;
  ranges: readonly [RangeSpec, RangeSpec];
  /** Lo que se le había visto a ese asiento en manos anteriores del mismo video. */
  notes: Note[];
  /** Valor de una ciega grande en las unidades del video. */
  blind: number;
  /** Cómo se llegó, para enseñarlo junto a los rangos supuestos. */
  story: string;
  /** La mano entera hasta ese momento, en ciegas grandes. */
  told: string;
}

const PLACES = ["Botón", "Ciega pequeña", "Ciega grande"];
const EARLY = ["UTG", "UTG+1", "UTG+2", "LJ", "HJ", "CO"];
/** Nombre del puesto entre `count` jugadores con cartas. */
export function placeName({ players }: TableHand, seat: number): string {
  const p = players.find((x) => x.seat === seat);
  if (!p) return "Asiento vacío";
  if (p.place < 3) return PLACES[p.place];
  const last = Math.max(...players.map((x) => x.place));
  return EARLY[Math.max(0, EARLY.length - 1 - (last - p.place))];
}

/** Frase de una acción: «Botón sube a 750». `scale` convierte los importes. */
export function actionPhrase(t: TableHand, a: TableAction, format: (n: number) => string): string {
  const mine = a.seat === HERO;
  const who = mine ? "tú" : placeName(t, a.seat);
  const all = a.allIn ? " (all-in)" : "";
  switch (a.kind) {
    case "check": return `${who} ${mine ? "pasas" : "pasa"}`;
    case "fold": return `${who} ${mine ? "te retiras" : "se retira"}`;
    case "call": return `${who} ${mine ? "pagas" : "paga"} ${format(a.to)}${all}`;
    case "bet": return `${who} ${mine ? "apuestas" : "apuesta"} ${format(a.to)}${all}`;
    case "raise": return `${who} ${mine ? "subes" : "sube"} a ${format(a.to)}${all}`;
  }
}

const STREETS: Record<number, string> = { 0: "Preflop", 3: "Flop", 4: "Turn", 5: "River" };
/** Mi puesto y la mano contada en ciegas grandes hasta justo antes de una acción. */
export function tellUntil(t: TableHand, action: TableAction): string {
  const before = t.actions.slice(0, t.actions.indexOf(action));
  const say = (n: number) => num(n / (t.blind || 1));
  const streets = Object.keys(STREETS).flatMap((s) => {
    const said = before.filter((a) => a.street === Number(s)).map((a) => actionPhrase(t, a, say));
    return said.length ? `${STREETS[Number(s)]}: ${said.join(", ")}.` : [];
  });
  return [`Tu puesto: ${placeName(t, HERO).replace(/^[BC](?=[a-z])/, (c) => c.toLowerCase())}.`, ...streets].join(" ");
}

const band = (from: number, to: number): RangeSpec => ({ kind: "band", from, to });

/**
 * Rangos de partida según quién subió antes del flop. Son una suposición visible y editable: el
 * video enseña lo que hizo cada uno, no con qué manos lo hace.
 */
function assumed(t: TableHand, first: number, second: number): readonly [RangeSpec, RangeSpec] {
  const raises = t.actions.filter((a) => a.street === 0 && a.kind === "raise");
  const last = raises[raises.length - 1]?.seat;
  const of = (seat: number) =>
    !raises.length ? band(0, 0.7) : raises.length === 1 ? (seat === last ? band(0, 0.4) : band(0.06, 0.45)) : seat === last ? band(0, 0.12) : band(0.03, 0.22);
  return [of(first), of(second)];
}

/** Veces que ese asiento tuvo que responder a una apuesta después del flop, y cuántas se retiró. */
function foldsOf(seat: number, tables: readonly (TableHand | null | undefined)[]): Note[] {
  let [chances, times, reference] = [0, 0, 0];
  for (const t of tables) {
    if (!t || t.problems.length) continue;
    for (const { street, pot } of t.streets) {
      let high = 0;
      let bank = pot ?? 0;
      const put = new Map<number, number>();
      for (const a of t.actions.filter((x) => x.street === street)) {
        const mine = put.get(a.seat) ?? 0;
        if (a.seat === seat && high > mine && bank > 0) {
          chances++;
          if (a.kind === "fold") times++;
          // Abandonos que harían gratis esa apuesta: (lo que falta por pagar) / (bote con ella).
          reference += (high - mine) / bank;
        }
        if (a.kind !== "fold") {
          bank += Math.max(0, a.to - mine);
          put.set(a.seat, a.to);
          high = Math.max(high, a.to);
        }
      }
    }
  }
  return chances ? [{ key: "fold", chances, times, reference: Math.max(0.05, Math.min(0.95, reference / chances)) }] : [];
}

/**
 * Decisiones de la mano que se pueden resolver mano a mano, o el motivo por el que no hay ninguna.
 * Nunca se usa nada posterior a la decisión, salvo la jugada real para compararla.
 */
export function decisionsOf(hand: HandRecord, earlier: readonly HandRecord[] = []): PlayedDecision[] | string {
  const t = hand.table;
  if (!t || !playing(hand)) return "No se pudo seguir la mesa en esta mano.";
  if (t.problems.length) return `La línea tiene huecos: ${t.problems.join(". ").toLowerCase()}.`;
  const start = t.streets.find((s) => s.players.length === 2 && s.players.some((p) => p.seat === HERO));
  if (!start) return t.streets.some((s) => s.players.some((p) => p.seat === HERO)) ? "Hubo más de un rival hasta el final. El análisis de línea es mano a mano." : "Tu mano no llegó al flop.";
  const [first, second] = start.players;
  const seat = first.seat === HERO ? 0 : 1;
  const villain = seat === 0 ? second.seat : first.seat;
  const blind = t.blind || 1;
  if (start.pot === null || first.stack === null || second.stack === null) return "Falta el bote o las fichas al empezar la calle.";
  const stack = Math.min(first.stack, second.stack);
  if (stack <= 0) return "Ya no quedaban fichas por jugar.";
  const bb = (x: number) => Math.round((x / blind) * 100) / 100;
  const raiser = t.actions.filter((a) => a.street === 0 && a.kind === "raise").at(-1);
  const before = t.actions.filter((a) => a.street < start.street && (a.kind === "raise" || a.kind === "bet"));
  const lead = before.filter((a) => a.street === Math.max(...before.map((x) => x.street))).at(-1);
  // Si la calle anterior se pasó entera, nadie lleva la iniciativa.
  const passed = start.street > 3 && lead?.street !== t.streets[t.streets.indexOf(start) - 1]?.street;
  const initiative = !lead || passed ? null : lead.seat === first.seat ? 0 : lead.seat === second.seat ? 1 : null;
  const line: Move[][] = [];
  const out: PlayedDecision[] = [];
  // En ciegas y con las mismas restas que hará el analizador, para que el último all-in cuadre.
  let left = bb(stack);
  for (const s of t.streets.filter((x) => x.street >= start.street)) {
    line.push([]);
    let top = 0;
    for (const a of t.actions.filter((x) => x.street === s.street)) {
      const passive = a.kind === "fold" || a.kind === "check";
      const allIn = !passive && (a.allIn || bb(a.to) >= left - 0.02);
      const to = allIn ? left : Math.min(bb(a.to), left);
      const move: Move = { kind: a.kind, to, allIn };
      if (a.seat === HERO)
        out.push({
          street: s.street as 3 | 4 | 5, time: a.time, from: start.street as 3 | 4 | 5, seat, pot: bb(start.pot), stack: bb(stack),
          line: line.map((l) => [...l]), initiative, seats: [first.seat, second.seat], played: move, ranges: assumed(t, first.seat, second.seat), notes: foldsOf(villain, earlier.map((h) => h.table)), blind,
          story: raiser ? `${raiser.seat === HERO ? "Subiste tú" : raiser.seat === villain ? "Subió él" : "Subió otro jugador"} antes del flop` : "Nadie subió antes del flop",
          told: tellUntil(t, a),
        });
      line[line.length - 1].push(move);
      if (a.kind !== "fold") top = Math.max(top, to);
    }
    left -= top;
    if (left <= 1e-9) break;
  }
  if (!out.length) return "No te tocó decidir nada después del flop.";
  // Una carta mal leída envenena todo lo que venga después: con una duda no se analiza nada.
  const sure = out.filter((d) => hand.board.length >= d.street && !doubtsOf(hand, d.street).length);
  return sure.length ? sure : "Hay cartas dudosas. Tócalas para confirmarlas y podrás analizar la mano.";
}
