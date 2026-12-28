import { expandClasses } from "@/gto/hand-index";
import { topRange } from "@/gto/preflop-ranges";
import { monteCarlo } from "@/worker/equity";
import type { Card } from "@/shared/cards";
import type { LiveTable, Rival } from "@/vision/live-table";

export interface FieldAsk {
  hero: [Card,Card];
  board: Card[];
  opponents: number;
  pot: number;
  cost: number;
  kind: "limp" | "raised" | "allin" | "postflop";
}

// Tras contrastar el nivel en TableReader, una pareja de ciegas incompatible
// impide usar la tabla anterior aunque el tamaño de apertura esté en tolerancia.
export function blindConflict(s: LiveTable) {
  if (!s.blinds || !s.bets || !s.ring) return false;
  const {small,big,format} = s.blinds;
  if (format !== "torneo") return false;
  const values = Object.values(s.bets);
  if (values.some(x => x < big && x !== small && values.includes(2*x))) return true;
  return Object.entries(s.ring.positions).some(([seat,p]) => {
    const value = s.bets?.[seat as Rival];
    return value !== undefined && p > s.ring!.me &&
      ((p === 6 && value !== small) || (p === 7 && value !== big));
  });
}

/** Comparar únicamente pagar y retirarse en fichas, sin simular futuras subidas. */
export function fieldAsk(s: LiveTable, cards: Card[]): FieldAsk | null {
  if (!s.turn || s.fieldPending || s.pendingLevel || s.transition || !s.holding.length ||
      s.blinds?.format !== "torneo" || ![2,5,6,7].includes(cards.length) ||
      new Set(cards).size !== cards.length || cards.some(c => !Number.isInteger(c) || c < 0 || c >= 52)) return null;
  const hero: [Card,Card] = [cards[0],cards[1]];
  const board = cards.slice(2);
  const {pot,call,stack} = s.amounts;
  if (board.length) {
    const solo = s.priceOnly && board.length === 3 && s.holding.length === 1 && !s.ring && !s.multiway;
    if ((!solo && (!s.multiway || s.holding.length < 2)) || s.needsPut || !call || !pot || !stack ||
        call <= 0 || call >= stack || pot <= call || s.holding.some(r => s.amounts[r] === 0)) return null;
    return {hero,board,pot,cost:call,opponents:s.holding.length,kind:"postflop"};
  }
  if (!s.ring) return null;
  const {big,small} = s.blinds;
  const {me,positions} = s.ring;
  const {bets,setupStack} = s;
  if (!bets || !setupStack || s.repeat || blindConflict(s) || s.control === "check" ||
      s.rejected.some(r => r.startsWith("apuesta"))) return null;
  const posted = me === 7 ? big : me === 6 ? small : 0;
  const high = Math.max(...Object.values(bets));
  const jam = s.control === "allin";
  const cost = jam ? setupStack : call;
  if (!cost || cost <= 0 || cost > setupStack || high < big ||
      (jam ? high < posted + cost : high !== posted + cost)) return null;
  // Solo contar como participantes confirmados a quienes cubren el precio.
  // Un dorso detrás de nosotros no demuestra que ese jugador haya pagado.
  const matched = s.holding.filter(r => (bets[r] ?? 0) >= posted + cost);
  if (!matched.length || s.holding.some(r => positions[r] === undefined)) return null;
  // Una entrada por 1 BB seguida de una subida. Incluir al jugador que aún
  // puede responder, sin sumar al bote fichas que todavía no ha pagado.
  const pending = s.holding.filter(r => positions[r]! < me && !matched.includes(r));
  if (pending.length && (jam || high <= big || matched.length !== 1 ||
      positions[matched[0]]! >= me || pending.some(r => bets[r] !== big ||
        positions[r]! >= positions[matched[0]]!))) return null;
  if (high === big && !jam && matched.length < 2) return null;
  if (jam && matched.length > 3) return null;
  if (Object.entries(bets).some(([r,v]) => v >= posted + cost && !matched.includes(r as Rival))) return null;
  // Excluir del bote elegible toda ficha que exceda nuestro máximo. Omitir
  // antes no confirmados es conservador. No sumar otra vez las ciegas.
  const eligible = Object.values(bets).reduce((sum,v) => sum + Math.min(v,posted+cost),posted);
  if (eligible <= 0) return null;
  return {hero,board,pot:eligible,cost,opponents:matched.length + pending.length,
    kind:jam ? "allin" : high === big ? "limp" : "raised"};
}

export function fieldDecision(q: FieldAsk) {
  const job = fieldSteps(q);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

export function* fieldSteps(q: FieldAsk) {
  // Dos hipótesis de rango, no perfiles observados. Un rango más cerrado
  // para quien sube y otro para los que pagan. Semilla fija por escenario.
  const cut = {limp:[.40,.70],raised:[.12,.30],allin:[.06,.18],postflop:[.18,.48]}[q.kind];
  const price = q.cost / (q.pot + q.cost);
  const samples = [];
  for (const [i,fraction] of cut.entries()) {
    const first = expandClasses(topRange(fraction));
    const other = expandClasses(topRange(q.kind === "allin" ? fraction : Math.min(.9,fraction+.2)));
    if (i > 0) yield;
    samples.push(monteCarlo({hero:q.hero,board:q.board,villains:Array.from({length:q.opponents},(_,j)=>j ? other : first),
      minSamples:4000,maxSamples:4000,seed:287+i}));
  }
  const low = Math.max(0,Math.min(...samples.map(s=>s.equity-2*s.stdError)));
  const high = Math.min(1,Math.max(...samples.map(s=>s.equity+2*s.stdError)));
  // Margen adicional cuando quedan calles. No confundir equity con EV resuelto.
  const buffer = q.kind === "allin" || q.board.length === 5 ? 0 : .04;
  const action = low > price + buffer ? "call" : high < price ? "fold" : null;
  return {action,price,low,high};
}
