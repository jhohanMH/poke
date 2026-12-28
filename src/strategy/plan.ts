import type { Card } from "@/shared/cards";
import { judge, TOLERANCE, type Doubt } from "@/solver/verdict";
import type { Decision, Solution } from "@/solver/situation";
import { comboIndex } from "@/worker/equity";
import type { Move } from "./betting";

/** Lo que haría en un momento de la calle. */
export interface PlanStep {
  /** Lo que ha hecho el rival justo antes: nada si hablo yo primero o si ya estaba hecho. */
  after: Move | null;
  move: Move;
  /** Lo que falta por pagar en ese momento, y el bote. */
  toCall: number;
  pot: number;
  /** Fichas frente a retirarme, si la cifra es fiable. */
  ev: number | null;
  doubt: Doubt | null;
  /** Otra jugada vale lo mismo, dentro del margen: no hace falta acertar cuál. */
  even: boolean;
  /** La cuenta completa ha cambiado la jugada que di primero, y no por una que valga lo mismo. */
  changed: boolean;
  /** Y después, según lo que conteste. */
  then: PlanStep[];
}

/** Una forma de cerrar la calle con dinero por jugar detrás: lo que hay que contar para seguir en la siguiente. */
export interface Closing {
  line: Move[];
  /** Fichas que puso cada uno en la calle. */
  put: number;
  /** Con qué frecuencia acaba así la calle si los dos juegan la solución. */
  share: number;
}

const sameMove = (a: Move | null, b: Move | null) => a?.kind === b?.kind && Math.abs((a?.to ?? 0) - (b?.to ?? 0)) < 0.01 * Math.max(1, a?.to ?? 0);

/**
 * Lo que haré en esta calle: ahora mismo o, si habla él primero, según lo que haga; y después, según lo que
 * conteste. Todo sale de la misma solución, así que no hay que volver a preguntar cuando él hable.
 *
 * `first` es lo que dije antes de terminar la cuenta. Si aquello vale lo mismo que lo mejor, se mantiene:
 * cambiar de orden por una diferencia que no existe solo confunde.
 */
export function planFrom(s: Solution, seat: 0 | 1, hero: readonly [Card, Card], first: readonly PlanStep[] = [], node?: number): PlanStep[] {
  const combo = comboIndex(hero[0], hero[1]);
  const at = (node: number, after: Move | null, earlier: readonly PlanStep[]): PlanStep[] => {
    const d = s.decisions.get(node);
    if (!d || d.player !== seat || !d.id.includes(combo)) return [];
    const j = judge(s, node, combo);
    const call = d.moves.findIndex((m) => m.kind === "call");
    const said = earlier.find((x) => sameMove(x.after, after));
    const before = said ? d.moves.findIndex((m) => sameMove(m, said.move)) : -1;
    const close = (k: number) => k !== j.pick && j.options[j.pick].raw - j.options[k].raw < TOLERANCE * j.pot;
    const pick = before >= 0 && close(before) ? before : j.pick;
    // Si lo mejor es retirarse, la cifra que importa es lo que costaría pagar.
    const { ev, doubt } = j.options[d.moves[pick].kind === "fold" && call >= 0 ? call : pick];
    const other = pick === j.pick ? j.runnerUp : j.pick;
    return [{
      after, move: d.moves[pick], toCall: call >= 0 ? d.moves[call].to - d.moves[0].to : 0, pot: j.pot, ev, doubt,
      even: other !== pick && j.options[pick].ev !== null && j.options[other].ev !== null && Math.abs(j.options[pick].ev! - j.options[other].ev!) < TOLERANCE * j.pot,
      changed: before >= 0 && before !== pick,
      then: d.moves[pick].kind === "fold" ? [] : his(d.next[pick], said && before === pick ? said.then : []),
    }];
  };
  const his = (node: number, earlier: readonly PlanStep[]): PlanStep[] => {
    const d = s.decisions.get(node);
    return !d || d.player === seat ? [] : d.moves.flatMap((m, k) => (m.kind === "fold" ? [] : at(d.next[k], m, earlier)));
  };
  if (node !== undefined) return at(node, null, first);
  return seat === 0 ? at(0, null, first) : his(0, first);
}

/** Las formas en que puede acabar la calle sin que nadie se retire ni quede all-in, de más a menos frecuente. */
export function closings(s: Solution, stack: number): Closing[] {
  const out: Closing[] = [];
  const total = (d: Decision) => d.id.reduce((t, _, i) => t + d.reach[i] * d.against[i], 0);
  const all = total(s.decisions.get(0)!);
  const walk = (node: number, line: Move[], put: number) => {
    const d = s.decisions.get(node)!;
    d.moves.forEach((m, k) => {
      if (m.kind === "fold") return;
      const next = [...line, m];
      const now = Math.max(put, m.to);
      if (s.decisions.has(d.next[k])) return walk(d.next[k], next, now);
      if (now >= stack - 1e-6) return;
      const share = d.id.reduce((t, _, i) => t + d.reach[i] * d.against[i] * d.play[k][i], 0) / all;
      out.push({ line: next, put: now, share });
    });
  };
  walk(0, [], 0);
  return out.sort((a, b) => b.share - a.share);
}
