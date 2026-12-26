import type { MoveKind } from "@/strategy/betting";
import { SPOTS, type Judged, type SpotKind } from "./record";

/** Tras dos horas sin decidir nada empieza otra sesión. */
export const SESSION_GAP = 2 * 60 * 60 * 1000;

export interface Session {
  from: number;
  to: number;
  /** Decisiones con cifra, y ciegas perdidas en ellas. */
  decisions: number;
  lost: number;
}

/** Lo que más se repite dentro de una fuga. */
export interface Habit {
  did: MoveKind;
  best: MoveKind;
  times: number;
}

export interface Leak {
  spot: SpotKind;
  decisions: number;
  mistakes: number;
  lost: number;
  habit: Habit;
  /** La decisión más cara, para volver a verla. */
  worst: Judged;
}

export interface Report {
  sessions: Session[];
  /** Decisiones con cifra, las que no la tienen y ciegas perdidas. */
  decisions: number;
  unsure: number;
  mistakes: number;
  lost: number;
  /** Todas las familias con algún error, de más a menos caras. */
  leaks: Leak[];
}

/** Parte la lista, ya en orden, en sesiones. */
export function sessionsOf(all: readonly Judged[]): Judged[][] {
  const out: Judged[][] = [];
  for (const [i, d] of all.entries()) {
    if (i === 0 || d.at - all[i - 1].at > SESSION_GAP) out.push([]);
    out[out.length - 1].push(d);
  }
  return out;
}

/** Resumen de las últimas `count` sesiones. Solo suma lo que tiene cifra: lo demás se cuenta aparte. */
export function reportOf(all: readonly Judged[], count: number): Report {
  const sessions = sessionsOf([...all].sort((a, b) => a.at - b.at)).slice(-count);
  const sum = (list: readonly Judged[]) => list.reduce((s, d) => s + (d.lost ?? 0), 0);
  const sure = (list: readonly Judged[]) => list.filter((d) => d.lost !== null);
  const flat = sessions.flat();
  const families = new Map<SpotKind, Judged[]>();
  for (const d of sure(flat)) families.set(d.spot, [...(families.get(d.spot) ?? []), d]);
  const leaks = [...families].flatMap(([spot, list]): Leak[] => {
    const wrong = list.filter((d) => d.lost! > 0);
    if (!wrong.length) return [];
    const habits = new Map<string, Habit & { lost: number }>();
    for (const { did, best, lost } of wrong) {
      const h = habits.get(did + best) ?? { did, best, times: 0, lost: 0 };
      habits.set(did + best, { ...h, times: h.times + 1, lost: h.lost + lost! });
    }
    const { did, best, times } = [...habits.values()].reduce((a, b) => (b.lost > a.lost ? b : a));
    return [{ spot, decisions: list.length, mistakes: wrong.length, lost: sum(list), habit: { did, best, times }, worst: wrong.reduce((a, b) => (b.lost! > a.lost! ? b : a)) }];
  });
  return {
    sessions: sessions.map((s) => ({ from: s[0].at, to: s[s.length - 1].at, decisions: sure(s).length, lost: sum(s) })),
    decisions: sure(flat).length, unsure: flat.length - sure(flat).length, mistakes: leaks.reduce((n, l) => n + l.mistakes, 0), lost: sum(flat),
    leaks: leaks.sort((a, b) => b.lost - a.lost),
  };
}

const HABITS: Partial<Record<`${MoveKind}-${MoveKind}`, string>> = {
  "call-fold": "pagas cuando tocaba retirarte",
  "fold-call": "te retiras cuando tocaba pagar",
  "fold-raise": "te retiras cuando tocaba subir",
  "raise-fold": "subes cuando tocaba retirarte",
  "call-raise": "pagas cuando tocaba subir",
  "raise-call": "subes cuando tocaba pagar",
  "check-bet": "pasas cuando tocaba apostar",
  "bet-check": "apuestas cuando tocaba pasar",
  "check-raise": "pasas cuando tocaba subir",
  "raise-check": "subes cuando tocaba pasar",
  "bet-bet": "apuestas con el tamaño que no era",
  "raise-raise": "subes al tamaño que no era",
};

/** «En 4 de 6 errores pagas cuando tocaba retirarte.» Con un solo caso todavía no hay costumbre. */
export function habitText({ habit, mistakes }: Leak): string {
  const what = HABITS[`${habit.did}-${habit.best}`] ?? "eliges otra jugada";
  if (mistakes === 1) return `Un solo error: ${what}. Con uno aún no se puede hablar de costumbre.`;
  return habit.times === mistakes ? `Siempre lo mismo: ${what}.` : `En ${habit.times} de ${mistakes} errores ${what}.`;
}
export const spotName = (s: SpotKind) => SPOTS[s];
