import type { Move } from "./betting";

/** Cómo va una calle después de unas acciones, para poder escribir la línea paso a paso. */
export interface StreetState {
  /** A quién le toca: 0 actúa primero. null si la calle terminó. */
  player: 0 | 1 | null;
  invested: readonly [number, number];
  toCall: number;
  raised: boolean;
  /** Quien se retiró. */
  folded: 0 | 1 | null;
  /** Ya no quedan apuestas posibles en la mano. */
  allIn: boolean;
}

export function streetState(moves: readonly Move[], stack: number): StreetState {
  let player: 0 | 1 = 0;
  const invested: [number, number] = [0, 0];
  let raised = false;
  for (let i = 0; i < moves.length; i++) {
    const { kind, to } = moves[i];
    const other = (1 - player) as 0 | 1;
    const facing = invested[other] - invested[player];
    const legal = kind === "check" || kind === "bet" ? facing === 0 : facing > 0;
    if (!legal || ((kind === "bet" || kind === "raise") && (to <= invested[other] || to > stack + 1e-9))) throw new RangeError("Acción imposible en este punto");
    const end = (folded: 0 | 1 | null): StreetState => {
      if (i < moves.length - 1) throw new RangeError("La calle ya había terminado");
      return { player: null, invested, toCall: 0, raised, folded, allIn: folded === null && invested[0] >= stack - 1e-9 };
    };
    if (kind === "fold") return end(player);
    if (kind === "call") {
      invested[player] = invested[other];
      return end(null);
    }
    if (kind === "check" && player === 1) return end(null);
    if (kind !== "check") invested[player] = to;
    raised ||= kind === "raise";
    player = other;
  }
  return { player, invested, toCall: invested[1 - player] - invested[player], raised, folded: null, allIn: false };
}

/** Fichas que pone cada uno en una calle terminada. */
export const streetCost = (moves: readonly Move[], stack: number) => Math.max(...streetState(moves, stack).invested);
