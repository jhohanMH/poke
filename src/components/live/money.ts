import type { Move } from "@/strategy/betting";
import { streetCost } from "@/strategy/line";
import type { Amounts, LiveTable, Rival } from "@/vision/live-table";

export interface Corrections {
  me?: number;
  him?: number;
  rival?: Rival;
  amounts: Amounts & { opponent?: number; blind?: number; put?: number };
}

/** La corrección vive en la mano, fuera del estado que sustituye cada fotograma. */
export function resolveTable(read: LiveTable | null, fixed: Corrections) {
  const amounts = { ...read?.amounts, ...fixed.amounts };
  const rival = fixed.rival ?? (read?.holding.length === 1 ? read.holding[0] : undefined);
  const me = fixed.me ?? read?.ring?.me;
  const him = fixed.him ?? (rival && read?.ring?.positions[rival]);
  const opponent = (rival && fixed.amounts[rival]) ?? amounts.opponent ?? (rival && amounts[rival]);
  return { amounts, rival, me, him, opponent };
}

const check: Move = { kind: "check", to: 0, allIn: false };

/** Total incluye la apuesta pendiente. El árbol empieza al llegar al flop, en BB.
 * Se deshacen las aportaciones de las calles cerradas antes de reproducirlas. */
export function liveMoney({ amounts, opponent, me, him }: ReturnType<typeof resolveTable>, seat: 0 | 1, line: Move[][]) {
  const { blind, stack, pot, call, put = 0 } = amounts;
  if (pot === undefined || call === undefined || !(pot > 0) || !(call >= 0)) return "falta bote";
  if (me === undefined || him === undefined || me === him) return "Falta posición";
  if (blind === undefined || !(blind > 0)) return "Falta ciega grande";
  if (stack === undefined || opponent === undefined) return "Falta stack";
  if (![pot, call, blind, stack, opponent, put].every(Number.isFinite) || stack <= 0 || opponent < 0 ||
      call > stack || put < 0 || (put > 0 && call === 0)) return "Revisa importes";
  const paid = line.reduce((sum, moves) => sum + streetCost(moves, Infinity), 0);
  const opening = (pot - call - 2 * put) / blind - 2 * paid;
  const effective = Math.min(stack, opponent + call);
  if (!(opening > 0) || !(effective > 0)) return "Revisa importes y línea";
  const current: Move[] = [];
  if (put > 0) {
    if (seat === 1) current.push(check);
    current.push({ kind: "bet", to: put / blind, allIn: false });
  } else if ((call === 0 && seat === 1) || (call > 0 && seat === 0)) current.push(check);
  if (call > 0) current.push({ kind: put ? "raise" : "bet", to: (put + call) / blind, allIn: call === effective });
  return { pot: opening, stack: (effective + put) / blind + paid, current };
}
