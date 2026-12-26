import { loadPreflop, type PreflopId } from "@/gto/preflop-data";
import { arrive, seatName, spotKey, type Arrival, type PreflopAct, type PreflopTable } from "@/gto/preflop-tables";
import { num } from "@/strategy/voice";
import { linesFor } from "./TableView";

/** Cómo llegan dos jugadores al flop: de qué tabla, quién soy, quién es él y qué ha pasado. */
export interface ArrivalChoice {
  table: PreflopId;
  me: number;
  him: number;
  /** Clave de la línea, como en `spotKey`. */
  line: string;
}

const key = (line: readonly PreflopAct[]) => spotKey(0, line).split("|")[1];

/** Las líneas de la tabla que acaban con esos dos en el flop. */
export function arrivalsFor(table: PreflopTable, me: number, him: number): { line: PreflopAct[]; key: string; arrival: Arrival }[] {
  const pair = [me, him];
  return pair.flatMap((p) => linesFor(table, p).filter((l) => l.every((a) => pair.includes(a.player))).map((l): PreflopAct[] => [...l, { player: p, kind: "call" }]))
    // La grande que pasa tras un pago de la pequeña no añade ninguna acción.
    .map((line) => (line.length === 2 && line.every((a) => a.kind === "call") ? line.slice(0, 1) : line))
    .flatMap((line) => {
      const arrival = arrive(table, line);
      return arrival && arrival.seats.includes(me) && arrival.seats.includes(him) ? [{ line, key: key(line), arrival }] : [];
    })
    // Lo más corriente, primero: cuantas menos subidas, más veces pasa.
    .sort((a, b) => a.line.length - b.line.length);
}

export function arrivalText(me: number, line: readonly PreflopAct[], players: number): string {
  if (line[0].kind === "call") {
    const small = me === players - 2;
    return line.length === 1 ? (small ? "Completo y pasa" : "Completa y paso") : small ? "Completo, sube y pago" : "Completa, subo y paga";
  }
  const words = line.map((a, i) => {
    const mine = a.player === me;
    if (a.kind === "call") return mine ? "pago" : "paga";
    return i === 0 ? (mine ? "subo" : "sube") : i === 1 ? (mine ? "resubo" : "resube") : mine ? "vuelvo a subir" : "vuelve a subir";
  });
  const text = `${words.slice(0, -1).join(", ")} y ${words[words.length - 1]}`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Todo lo que hace falta para empezar el flop, visto desde mi asiento. */
export interface Start {
  seat: 0 | 1;
  pot: number;
  stack: number;
  initiative: 0 | 1 | null;
  ranges: readonly [{ kind: "table"; weights: Float32Array; name: string }, { kind: "table"; weights: Float32Array; name: string }];
  line: PreflopAct[];
}

export const startFrom = async (choice: ArrivalChoice) => startOf(await loadPreflop(choice.table), choice);

export function startOf(table: PreflopTable, choice: Omit<ArrivalChoice, "table">): Start | null {
  const all = arrivalsFor(table, choice.me, choice.him);
  const found = all.find((a) => a.key === choice.line) ?? all[0];
  if (!found) return null;
  const { arrival, line } = found;
  const name = (p: number) => `${seatName(p, table.players)}, tabla de ${table.format} a ${num(table.stack)}`;
  return {
    seat: arrival.seats[0] === choice.me ? 0 : 1, pot: arrival.pot, stack: arrival.stack, initiative: arrival.initiative, line,
    ranges: [{ kind: "table", weights: arrival.ranges[0], name: name(arrival.seats[0]) }, { kind: "table", weights: arrival.ranges[1], name: name(arrival.seats[1]) }],
  };
}
