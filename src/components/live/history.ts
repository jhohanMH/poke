import type { Move } from "@/strategy/betting";
import type { LiveTable, Rival } from "@/vision/live-table";

type Decision = {
  count: number; me: number; him: number; rival: Rival; blind: number;
  pot: number; call: number; stack: number; opponent: number;
};

function observed(s: LiveTable, count: number): Decision | null {
  const { pot, call, stack } = s.amounts;
  const [rival] = s.holding;
  const opponent = s.amounts[rival];
  const him = s.ring?.positions[rival];
  if (!s.turn || !s.ring || !s.blinds || s.holding.length !== 1 || him === undefined ||
      pot === undefined || call === undefined || stack === undefined || opponent === undefined ||
      stack <= call || opponent <= 0 || pot <= call) return null;
  return { count, me:s.ring.me, him, rival, blind:s.blinds.big, pot, call, stack, opponent };
}

const equal = (a: number, b: number) => Math.abs(a - b) < 1e-7;
const check: Move = { kind:"check", to:0, allIn:false };

/** Solo dos jugadores, mismos puestos y contabilidad exacta, sin redondear fichas.
 * El nuevo total ya incluye cualquier apuesta pendiente de la nueva ronda. */
function closing(a: Decision, b: Decision): Move[] | undefined {
  if (b.count !== a.count + 1 || a.me !== b.me || a.him !== b.him || a.rival !== b.rival ||
      a.blind !== b.blind || !equal(a.stack - a.call, b.stack) ||
      !equal(a.opponent, b.opponent + b.call) || !equal(a.pot + a.call, b.pot - b.call)) return;
  if (!a.call) return [check, check];
  const to = a.call / a.blind;
  const first = (a.me + 2) % 8 < (a.him + 2) % 8;
  return [...(first ? [check] : []), { kind:"bet", to, allIn:false }, { kind:"call", to, allIn:false }];
}

/** Una instancia por reparto. Nunca deduce las acciones a partir de una sugerencia. */
export class LiveHistory {
  private candidate = "";
  private fieldPrice = "";
  private ring?: LiveTable["ring"];
  private completed: Partial<Record<number, Move[]>> = {};
  private last?: Decision;
  private start?: Decision;
  private multi = false;
  private flopStack?: number;
  private flopRival?: string;
  private preflopTurn = false;
  private initial?: { rounded?:boolean; stack:number; forced:number; cost:number; big:number; me:number };
  private checked?: { pot:number; stack:number; rivals:Rival[] };
  private away = 0;
  private returned = false;

  observe(s: LiveTable, count: number) {
    // La posición no cambia durante una mano, aunque se vacíe un asiento.
    if (count >= 2 && s.blinds) {
      if (count === 2 && !this.returned && s.skippedBlind && s.setupStack &&
          (s.control || s.amounts.call)) this.ring = s.ring;
      this.ring ??= s.ring;
      if (this.ring && s.holding.every(r => this.ring?.positions[r] !== undefined)) s.ring = this.ring;
    }
    if (count === 2) {
      if (s.turn) {
        if (this.preflopTurn && this.away >= 4) this.returned = true;
        this.preflopTurn = true;
        this.away = 0;
      } else this.away++;
      s.repeat = this.returned;
      delete s.paid;
      if (s.turn && !s.transition && !s.pendingLevel && s.blinds?.format === "torneo" &&
          s.setupStack && s.bets && !s.rejected.some(x => x.startsWith("apuesta"))) {
        const {big,small} = s.blinds;
        const me = s.ring?.me ?? -1;
        const forced = me === 7 ? big : me === 6 ? small : 0;
        const high = Math.max(big,...Object.values(s.bets));
        const cost = s.amounts.call;
        // Sin posición, solo comparar el precio ante BB y una subida verificadas.
        const open = !s.ring && s.visibleLevel && high > big && cost === high &&
          Object.keys(s.bets).length === 2 && [big,high].every(v=>s.holding.some(r=>s.bets?.[r] === v));
        if (!s.repeat && open) s.pricePre = true;
        if (!s.repeat && (s.ring || open) && cost !== undefined && cost >= 0 && cost < s.setupStack && cost+forced === high) {
          this.initial ??= {rounded:s.roundedStack,stack:s.setupStack,forced,cost,big,me};
        }
        const a = this.initial;
        if (s.repeat && a && a.big === big && a.me === me) {
          let delta = a.stack - s.setupStack;
          // Dos saldos con centésimas de K pierden hasta 9 fichas en la resta.
          if (a.rounded && s.roundedStack && cost && high-cost === a.forced+a.cost &&
              Math.abs(delta-a.cost)<10) delta = a.cost;
          const paid = a.forced + delta;
          if (Number.isSafeInteger(delta) && delta >= a.cost && high > paid &&
              (s.control === "allin" ? high >= paid+s.setupStack : cost === high-paid)) {
            s.paid = paid;
            if (!s.ring && s.visibleLevel && cost && high === paid+cost) s.pricePre = true;
          }
        }
      }
    }
    if (count >= 5 && s.holding.length > 1) this.multi = true;
    s.multiway = this.multi;
    // La comparación de precio en el flop no depende del botón. Excluir
    // segundas aportaciones, cambios de rival y posibles botes laterales.
    const [r] = s.holding;
    const stack = s.amounts.stack;
    s.priceOnly = false;
    if (count === 5 && s.turn && s.holding.length === 1 && stack && s.setupStack === stack) {
      this.flopStack ??= stack;
      this.flopRival ??= r;
      s.priceOnly = !this.multi && !s.ring && this.flopStack === stack && this.flopRival === r &&
        s.blinds?.format === "torneo" && (s.amounts[r] ?? 0) > 0;
    }
    const price = (s.multiway || s.priceOnly) && s.turn && count >= 5
      ? JSON.stringify([count,s.holding,s.amounts.call,s.amounts.stack,s.amounts.pot,s.blinds]) : "";
    s.fieldPending = !!(s.multiway || s.priceOnly) && (!price || price !== this.fieldPrice);
    this.fieldPrice = price;
    if (count === 5 && this.multi && s.turn && stack && stack === s.setupStack && s.amounts.pot) {
      if (!s.fieldPending && s.holding.length > 1 && s.amounts.call === 0)
        this.checked ??= {stack,pot:s.amounts.pot,rivals:[...s.holding]};
      const a = this.checked;
      if (a && a.stack === stack && s.holding.length === 1 && a.rivals.includes(r) &&
          s.amounts.call && a.pot + s.amounts.call === s.amounts.pot) s.priceOnly = true;
    }
    if (!this.multi && this.start?.count === count && s.amounts.stack !== undefined &&
        s.amounts.stack < this.start.stack && s.amounts.call) s.needsPut = true;
    const d = count >= 5 && !this.multi ? observed(s, count) : null;
    const key = JSON.stringify(d);
    const stable = key === this.candidate;
    this.candidate = key;
    if (!d || !stable) return;
    if (this.last && d.count === this.last.count + 1 && this.start &&
        this.start.stack === this.last.stack && this.start.rival === this.last.rival &&
        (this.start.call === 0 || this.start.call === this.last.call) &&
        equal(this.start.pot - this.start.call, this.last.pot - this.last.call)) {
      const line = closing(this.last, d);
      if (line) this.completed = { ...this.completed, [this.last.count]: line };
    }
    if (!this.start || this.start.count !== count) this.start = d;
    this.last = d;
    s.closings = this.completed;
  }
}
