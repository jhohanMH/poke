import { expandClasses } from "@/gto/hand-index";
import { topRange } from "@/gto/preflop-ranges";
import { parseCombos } from "@/gto/range-parser";

/**
 * Manos con las que se supone que alguien entró en el bote. Una banda va del mejor `from` al mejor
 * `to` de las manos iniciales, por equity contra una mano cualquiera: «del 5 % al 40 %» quita las
 * que habrían resubido. Es una suposición editable, no un rango GTO.
 */
export type RangeSpec =
  | { kind: "band"; from: number; to: number }
  | { kind: "text"; text: string }
  /** Peso de cada una de las 169 clases, sacado de una tabla preflop; `name` dice de cuál. */
  | { kind: "table"; weights: ArrayLike<number>; name: string };

export function rangeWeights(spec: RangeSpec): Float32Array {
  if (spec.kind === "text") return parseCombos(spec.text);
  if (spec.kind === "table") return expandClasses(spec.weights);
  if (!(spec.from >= 0 && spec.to <= 1 && spec.from < spec.to)) throw new RangeError("El rango debe ir de menos a más, entre 0 y 100 %");
  const without = topRange(spec.from);
  return expandClasses(topRange(spec.to).map((x, i) => Math.max(0, x - without[i])));
}
