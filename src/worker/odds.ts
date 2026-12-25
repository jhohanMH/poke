export interface Spot {
  /** Bote antes de pagar, con la apuesta del rival incluida. */
  pot: number;
  toCall: number;
  /** Stack efectivo antes de pagar. */
  effectiveStack: number;
}

/** Equity mínima para que pagar no pierda, sin contar apuestas futuras. */
export const potOdds = ({ pot, toCall }: Spot) => (toCall > 0 ? toCall / (pot + toCall) : 0);

/** Relación entre el stack y el bote; Infinity si no hay bote. */
export const spr = ({ pot, effectiveStack }: Spot) => (pot > 0 ? effectiveStack / pot : Infinity);

/** EV de pagar si la mano llega al final sin más apuestas. No incluye odds implícitas. */
export const evCall = (equity: number, { pot, toCall }: Spot) => equity * (pot + toCall) - toCall;

/** Frecuencia de abandono que hace rentable un farol puro. */
export const breakEvenFold = (bet: number, potBefore: number) => (bet > 0 ? bet / (bet + potBefore) : 0);
