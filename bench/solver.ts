/** Convergencia y velocidad del solver local. Uso: npx tsx bench/solver.ts */
import { expandClasses } from "@/gto/hand-index";
import { topRange } from "@/gto/preflop-ranges";
import { parseCards } from "@/shared/cards";
import type { StreetMenu } from "@/strategy/betting";
import { toHands } from "@/strategy/matchup";
import { Solver } from "@/strategy/solver";

const RIVER: StreetMenu = { bets: [0.33, 0.75], raises: [0.75], maxRaises: 1, shove: 2 };
const IN_TURN: StreetMenu = { bets: [0.66], raises: [], maxRaises: 1, shove: 1.5 };
const TURN: StreetMenu = { bets: [0.66], raises: [0.75], maxRaises: 1, shove: 1 };
const spots = [
  { board: "Kh 9d 4s 7c 2h", ranges: [0.3, 0.3], pot: 20, stack: 60, menus: [RIVER] },
  { board: "Kh 9d 4s 7c 2h", ranges: [0.6, 0.45], pot: 20, stack: 60, menus: [RIVER] },
  { board: "Kh 9d 4s 7c", ranges: [0.3, 0.3], pot: 10, stack: 60, menus: [TURN, IN_TURN] },
  { board: "Jh Th 4s 7c", ranges: [0.45, 0.3], pot: 10, stack: 25, menus: [TURN, IN_TURN] },
];
for (const s of spots) {
  const board = parseCards(s.board);
  const hands = [toHands(expandClasses(topRange(s.ranges[0])), board), toHands(expandClasses(topRange(s.ranges[1])), board)] as const;
  let t = performance.now();
  const solver = new Solver({ board, hands, pot: s.pot, stack: s.stack, menus: s.menus });
  const build = performance.now() - t;
  console.log(`\n${s.board} | manos ${hands[0].n}/${hands[1].n} | nodos ${solver.decisions} | preparar ${build.toFixed(0)} ms`);
  t = performance.now();
  for (const n of board.length === 5 ? [50, 100, 200, 400] : [25, 50, 100, 200]) {
    solver.run({ iterations: n - solver.iterations });
    const ms = performance.now() - t;
    console.log(`  ${String(n).padStart(4)} it  ${ms.toFixed(0).padStart(6)} ms  explotable ${(100 * solver.exploitability()).toFixed(3)} % del bote  valor ${solver.gameValue().map((v) => v.toFixed(2)).join(" / ")}`);
  }
}
