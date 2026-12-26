/**
 * Error de resolver el flop con una muestra de cartas. Uso:
 *   npx tsx bench/flop-sample.mts <cartas de turn> <cartas de river> <variantes> <iteraciones>
 * La app usa 6 4 3 30. La referencia de docs/strategy.md es 47 20 1 30 (unos 4 min y 1 GB).
 */
import { expandClasses } from "@/gto/hand-index";
import { topRange } from "@/gto/preflop-ranges";
import { parseCards } from "@/shared/cards";
import { analyseSpot } from "@/strategy/analyse-spot";
import { stranger } from "@/strategy/tendencies";
import { EFFORT } from "@/strategy/read-line";
const band = (from: number, to: number) => { const a = topRange(from), b = topRange(to); return expandClasses(b.map((x, i) => x - a[i])); };
const [T, R, V, IT] = process.argv.slice(2).map(Number);
for (const [b, h] of [["Kh 9h 4s", "Ah 5h"], ["Kh 9h 4s", "Kd Js"], ["Kh 9h 4s", "7c 7d"], ["Jh Th 4s", "9c 8c"], ["8d 5c 2s", "Ac Qd"]]) {
  const t = performance.now();
  const { analysis: a } = analyseSpot({ hero: parseCards(h) as [number, number], seat: 1, board: parseCards(b), from: 3, ranges: [band(0.05, 0.4), band(0, 0.35)], pot: 6, stack: 97, line: [[{ kind: "check", to: 0, allIn: false }]], beliefs: stranger() }, { ...EFFORT, sample: [T, R], variants: V, iterations: { ...EFFORT.iterations, 3: IT }, versions: { 3: 8, 4: 8, 5: 8 }, patience: Infinity });
  console.log(`${T}/${R}x${V}`.padEnd(9), b, h, "|", a.lines.map((l) => `${l.move.kind[0]}${l.move.to.toFixed(1)} ${l.ev.toFixed(2)}`).join("  "), "| eq", a.equity.toFixed(3), "err", a.error.toFixed(2), `${((performance.now() - t) / 1000).toFixed(1)} s`);
}
