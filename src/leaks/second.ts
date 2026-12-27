/** Lo que hace falta para saber cuánto cuesta cada opción. */
export interface Priced {
  /** Bote al decidir. */
  pot: number;
  /** EV de cada una; null si va sin cifra. */
  options: readonly { ev: number | null }[];
  /** Posición de la recomendada. */
  best: number;
  /** Lo que puede fallar cualquier cifra. */
  margin: number;
}

/** Más barata que esta parte del bote, otra jugada es una segunda opción. Más cara, es un error. */
export const TOLERATED = 0.03;

export interface Cost {
  option: number;
  /** Lo que se pierde de media frente a la recomendada: en ciegas o fichas, y en parte del bote. */
  lost: number;
  share: number;
  /** `same`: la diferencia no llega a lo que puede fallar la cuenta. */
  kind: "same" | "option" | "error";
}

/** Lo que cuesta jugar `option` en vez de lo recomendado; null si alguna de las dos va sin cifra. */
export function costOfOption({ pot, options, best, margin }: Priced, option: number): Cost | null {
  const [top, mine] = [options[best]?.ev, options[option]?.ev];
  if (top == null || mine == null || !(pot > 0)) return null;
  const lost = Math.max(0, top - mine);
  const share = lost / pot;
  return { option, lost, share, kind: lost <= margin ? "same" : share < TOLERATED ? "option" : "error" };
}

/** La mejor de las demás, con lo que cuesta. null sin cifras: ahí no hay nada que comparar. */
export function secondOf(p: Priced): Cost | null {
  return p.options.reduce<Cost | null>((found, _, i) => {
    const cost = i === p.best ? null : costOfOption(p, i);
    return cost && (!found || cost.lost < found.lost) ? cost : found;
  }, null);
}

const percent = (x: number) => `${(100 * x).toLocaleString("es", { maximumFractionDigits: 1 })} % del bote`;

/** «Segunda opción: pagar 7,7. Cuesta un 0,8 % del bote…». `name` dice la jugada en infinitivo. */
export function secondText(second: Cost, name: string): string {
  const cost = `un ${percent(second.share)}`;
  if (second.kind === "error") return `Sin segunda opción: lo siguiente, ${name}, ya es un error y cuesta ${cost}.`;
  if (second.lost === 0) return `Segunda opción: ${name}. Vale lo mismo.`;
  return `Segunda opción: ${name}. Cuesta ${cost}${second.kind === "same" ? ", menos de lo que puede fallar mi cuenta" : ""}.`;
}
