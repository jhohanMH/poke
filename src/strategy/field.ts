import { splitPots } from "./pots";
import { expandClasses } from "@/gto/hand-index";
import { topRange } from "@/gto/preflop-ranges";
import { monteCarlo } from "@/worker/equity";
import type { Card } from "@/shared/cards";
import type { LiveTable, Rival } from "@/vision/live-table";

export interface FieldAsk {
  hero: [Card,Card];
  board: Card[];
  opponents: number;
  contested?: number;
  pot: number;
  cost: number;
  kind: "limp" | "raised" | "allin" | "postflop";
}

// Tras contrastar el nivel en TableReader, una pareja de ciegas incompatible
// impide usar la tabla anterior aunque el tamaño de apertura esté en tolerancia.
export function blindConflict(s: LiveTable) {
  if (!s.blinds || !s.bets || !s.ring) return false;
  const {small,big,format} = s.blinds;
  if (format !== "torneo" || (s.repeat && s.paid !== undefined)) return false;
  const values = Object.values(s.bets);
  if (values.some(x => x < big && x !== small && values.includes(2*x))) return true;
  return Object.entries(s.ring.positions).some(([seat,p]) => {
    const value = s.bets?.[seat as Rival];
    return !s.short?.includes(seat as Rival) && value !== undefined && p > s.ring!.me &&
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
    if (call === 0 && s.multiway && s.holding.length >= 2 && pot && pot > 0 &&
        !s.needsPut && stack && stack === s.setupStack && s.holding.every(r=>(s.amounts[r] ?? 0)>0))
      return {hero,board,pot,cost:0,opponents:s.holding.length,kind:"postflop"};
    const solo = s.priceOnly && board.length === 3 && s.holding.length === 1 && (s.multiway || !s.ring);
    if ((!solo && (!s.multiway || s.holding.length < 2)) || s.needsPut || !call || !pot || !stack ||
        call <= 0 || call >= stack || pot <= call || s.holding.some(r => s.amounts[r] === 0)) return null;
    return {hero,board,pot,cost:call,opponents:s.holding.length,kind:"postflop"};
  }
  if (!s.ring) {
    if (!s.pricePre || !call || !s.bets || !s.setupStack || call >= s.setupStack || s.control) return null;
    const paid = s.paid ?? 0;
    const high = paid+call;
    const matched = s.holding.filter(r=>s.bets?.[r] === high);
    if (!matched.length || Math.max(...Object.values(s.bets)) !== high ||
        Object.values(s.bets).filter(v=>v===high).length !== matched.length ||
        (s.repeat && matched.length !== s.holding.length)) return null;
    return {hero,board,cost:call,kind:"raised",opponents:matched.length,
      pot:Object.values(s.bets).reduce((sum,v)=>sum+v,paid)};
  }
  const {big,small} = s.blinds;
  const {me,positions} = s.ring;
  const {bets,setupStack} = s;
  if (!bets || !setupStack || (s.repeat && s.paid === undefined) || blindConflict(s) || s.control === "check" ||
      s.rejected.some(r => r.startsWith("apuesta"))) return null;
  const posted = s.repeat ? s.paid! : me === 7 ? big : me === 6 ? small : 0;
  const high = Math.max(...Object.values(bets));
  const jam = s.control === "allin";
  const cost = jam ? setupStack : call;
  if (!cost || cost <= 0 || cost > setupStack || (!s.short?.length && high < big) ||
      (jam ? high < posted + cost : Math.max(big,high) !== posted + cost)) return null;
  // Solo contar como participantes confirmados a quienes cubren el precio.
  // Un dorso detrás de nosotros no demuestra que ese jugador haya pagado.
  const matched = s.holding.filter(r => (bets[r] ?? 0) >= posted + cost);
  const short = jam && s.repeat ? s.holding.filter(r=>s.amounts[r]===0 &&
    (bets[r] ?? 0)>0 && bets[r]! < posted+cost) : s.short ?? [];
  if (!matched.length && !(short.length && high < big && posted + cost === big)) return null;
  if (s.holding.some(r => positions[r] === undefined)) return null;
  // Una entrada por 1 BB seguida de una subida. Incluir al jugador que aún
  // puede responder, sin sumar al bote fichas que todavía no ha pagado.
  const pending = s.holding.filter(r => (s.repeat || positions[r]! < me) && !matched.includes(r) && !short.includes(r));
  const doubleJam = jam && !s.repeat && matched.length === 2 && matched.every(r=>
    s.amounts[r] === 0 && positions[r]! < me && pending.every(l=>positions[l]! < positions[r]!));
  if (pending.length && (s.repeat || (jam && pending.length !== 1) || high <= big || (matched.length !== 1 && !doubleJam) ||
      positions[matched[0]]! >= me || pending.some(r => bets[r] !== big ||
        positions[r]! >= positions[matched[0]]!))) return null;
  if (high === big && !jam && !short.length && matched.length < 2) return null;
  if (jam && matched.length > 4) return null;
  if (Object.entries(bets).some(([r,v]) => v >= posted + cost && !matched.includes(r as Rival))) return null;
  const antes = s.confirmedAntes ?? 0;
  const contributions = Object.entries(bets);
  const folded = contributions.flatMap(([r],i)=>s.holding.includes(r as Rival) ? [] : [i+1]);
  const {layers,refunds} = splitPots([posted+cost,...Object.values(bets)],folded,antes);
  const ours = layers.filter(layer=>layer.eligible.includes(0));
  // El precio anunciado incluye cualquier exceso que se devolvería.
  const eligible = ours.reduce((sum,p)=>sum+p.amount,refunds[0])-cost;
  if (eligible <= 0) return null;
  const shortest = Math.min(...short.map(r=>bets[r]!));
  const seat = contributions.findIndex(([r,v])=>short.includes(r as Rival) && v===shortest)+1;
  return {hero,board,pot:eligible,cost,opponents:matched.length + pending.length + short.length,
    ...(short.length ? {contested:ours.filter(p=>p.eligible.includes(seat)).reduce((sum,p)=>sum+p.amount,0)} : {}),
    kind:jam ? "allin" : high <= big ? "limp" : "raised"};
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
  let high = Math.min(1,Math.max(...samples.map(s=>s.equity+2*s.stdError)));
  // Cota superior para retirarse: incluso ganando siempre la parte lateral.
  if (q.contested) high = 1 - (1-high)*q.contested/(q.pot+q.cost);
  // Margen adicional cuando quedan calles. No confundir equity con EV resuelto.
  const buffer = q.kind === "allin" || q.board.length === 5 ? 0 : .04;
  // Sin coste, evitar apostar por valor si incluso la estimación alta
  // no alcanza la parte proporcional del bote.
  const action = q.cost === 0 ? (high < 1/(q.opponents+1) ? "check" : null) : low > price + buffer ? "call" : high < price ? "fold" : null;
  return {action,price,low,high};
}

// Política para intervalos sin una ventaja clara. Nunca usar la cota superior
// de un bote lateral como si fuera la equidad media del jugador.
export function fieldOrder(q: FieldAsk, result: ReturnType<typeof fieldDecision>) {
  if (result.action) return result.action;
  if (q.cost === 0) return "check";
  if (q.kind === "allin" || q.contested || q.cost >= q.pot) return "fold";
  const buffer = q.board.length === 5 ? 0 : .04;
  return (result.low + result.high)/2 > result.price + buffer ? "call" : "fold";
}
