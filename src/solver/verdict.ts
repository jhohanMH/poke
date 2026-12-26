import type { Move } from "@/strategy/betting";
import type { Decision, Solution } from "./situation";

/**
 * Qué cifra se puede enseñar y cuál no. Lo usan igual la app y el arnés que valida cada compilación
 * (`scripts/validate-ev.mts`): si una cifra enseñada se aparta más de TOLERANCE del bote de la solución
 * exacta, la compilación falla.
 */
export const TOLERANCE = 0.02;

/** Por qué una jugada va sin cifra. */
export type Doubt =
  /** Es la primera respuesta: vale para elegir, y la cifra aún se está calculando. */
  | "early"
  /** El equilibrio casi nunca llega hasta aquí, así que no fija una respuesta única. */
  | "rare"
  /** El número aún se movía al terminar el cálculo. */
  | "unsettled"
  /** Resuelto dos veces, el número cambia: hay varias soluciones igual de buenas o depende demasiado del rango. */
  | "fragile"
  /** Un rango con tan pocas manos admite muchas soluciones igual de buenas. */
  | "narrow"
  /** Vale varios botes: el veredicto es claro, pero cuánto cobra depende de detalles que bailan. */
  | "huge";

export interface Estimate {
  move: Move;
  /** Fichas que gana de media respecto a retirarse ahora. null si no hay cifra fiable. */
  ev: number | null;
  doubt: Doubt | null;
  /** Lo que sale del cálculo aunque no se enseñe: sirve para ordenar jugadas, no para citarlo. */
  raw: number;
  /** Frecuencia con la que la usan esta mano y mi rango entero en el equilibrio. */
  frequency: number;
  usage: number;
}

export interface Judgement {
  options: Estimate[];
  /** Jugada que más gana en la solución. */
  pick: number;
  runnerUp: number;
  /** La jugada cuya cifra sostiene el veredicto. Retirarse vale cero siempre: lo que hay que saber es qué costaría pagar. */
  basis: number;
  /** Bote en el momento de decidir. */
  pot: number;
  /** Con qué frecuencia llegan aquí el rival (contra mi mano) y mi rango. */
  rival: number;
  mine: number;
}

/**
 * Cuándo se enseña una cifra. Se fijaron con las situaciones `tuned` de validation/spots.json, resueltas
 * con mucho y con poco esfuerzo, de forma que el límite siga valiendo si un móvil lento corta antes.
 */
interface Limit {
  /** Con qué frecuencia tiene que llegar el equilibrio hasta la jugada si esta mano la usa… */
  reach: number;
  /**
   * …y si no la usa. Entonces el equilibrio solo dice que no vale más que las que sí usa, y su EV exacto
   * depende de cómo conteste el rival, que está más fijado cuanto más la use el resto de mi rango.
   */
  unused: number;
  /** Botes que puede valer como mucho. */
  size: number;
  /** Cuánto puede bailar el número, en botes, sumándole `global` veces el error de la solución entera. */
  doubt: number;
  global: number;
  /** Lo mismo si el cálculo se cortó antes de tiempo. Cero: entonces no hay cifras. */
  hurry: number;
}
const LIMITS: Readonly<Record<3 | 4 | 5, Limit>> = {
  3: { reach: 0.2, unused: 0.2, size: 1, doubt: 0.0065, global: 0.5, hurry: 0 },
  4: { reach: 0.1, unused: 0.15, size: 2, doubt: 0.005, global: 5, hurry: 0.002 },
  5: { reach: 0.1, unused: 0.2, size: 1.5, doubt: 0.0035, global: 20, hurry: 0 },
};
/** Botes que puede cambiar una cifra al resolver por segunda vez. */
const SWAY = 0.005;
/** Manos que necesita cada rango antes del river. Con menos, solo está fijado lo que hacen en conjunto. */
const NARROW = 60;
/** A partir de qué frecuencia se da por usada una jugada, y cuál hace falta para que sea el veredicto. */
const USED = 0.05;
const PLAYED = 0.15;

/** Nodo al que se llega desde la raíz con unos movimientos, por posición en la lista de cada decisión. */
export function follow(s: Solution, line: readonly Move[]): { node: number; path: { decision: Decision; move: number }[] } {
  let node = 0;
  const path: { decision: Decision; move: number }[] = [];
  for (const seen of line) {
    const decision = s.decisions.get(node);
    if (!decision) throw new RangeError("La calle terminó antes de lo que dice la línea");
    const move = matchMove(decision.moves, seen);
    path.push({ decision, move });
    node = decision.next[move];
  }
  return { node, path };
}

/** Posición del movimiento que corresponde a uno observado: mismo tipo y el importe más cercano. */
export function matchMove(moves: readonly Move[], seen: Move): number {
  let best = -1;
  moves.forEach((m, i) => {
    if (m.kind === seen.kind && (best < 0 || Math.abs(m.to - seen.to) < Math.abs(moves[best].to - seen.to))) best = i;
  });
  if (best < 0) throw new RangeError(`La línea no es posible: ${seen.kind}`);
  return best;
}

/** Peso total de un rango al empezar la calle y el rival compatible con cada mano, antes de actuar nadie. */
interface Start {
  own: number;
  hands: number;
  against: ReadonlyMap<number, number>;
}
const starts = new WeakMap<Solution, readonly [Start, Start]>();
function startOf(s: Solution, player: 0 | 1): Start {
  let pair = starts.get(s);
  if (!pair) {
    const { ranges, board } = s.situation;
    const alive: [number, number, number][][] = [[], []];
    const sums = [0, 1].map((p) => {
      const held = new Float64Array(52);
      let all = 0;
      for (let b = 1, i = 0; b < 52; b++)
        for (let a = 0; a < b; a++, i++) {
          const w = ranges[p][i];
          if (!(w > 0) || board.includes(a) || board.includes(b)) continue;
          alive[p].push([i, a, b]);
          held[a] += w;
          held[b] += w;
          all += w;
        }
      return { held, all };
    });
    const start = (p: 0 | 1): Start => {
      const { held, all } = sums[1 - p];
      return { own: sums[p].all, hands: alive[p].length, against: new Map(alive[p].map(([i, a, b]) => [i, all - held[a] - held[b] + ranges[1 - p][i]])) };
    };
    starts.set(s, (pair = [start(0), start(1)]));
  }
  return pair[player];
}

/** Lo que dice la solución para una mano concreta en una decisión, y qué parte se puede enseñar. */
export function judge(s: Solution, node: number, combo: number): Judgement {
  const d = s.decisions.get(node);
  if (!d) throw new RangeError("Ahí no hay ninguna decisión");
  const h = d.id.indexOf(combo);
  if (h < 0) throw new RangeError("Esa mano no está en el rango");
  const { board, pot: start } = s.situation;
  const { own, hands, against } = startOf(s, d.player);
  const call = d.moves.find((m) => m.kind === "call");
  const put = d.moves[0].to;
  const pot = start + put + (call ? call.to : put);
  const rival = d.against[h] / (against.get(combo) || 1);
  const sum = (weights: ArrayLike<number>, by?: ArrayLike<number>) => {
    let t = 0;
    for (let i = 0; i < weights.length; i++) t += by ? weights[i] * by[i] : weights[i];
    return t;
  };
  const mine = sum(d.reach) / own;
  const river = board.length === 5;
  const limit = LIMITS[board.length as 3 | 4 | 5];
  const spread = limit.global * s.error;
  const settled = s.cut ? limit.hurry : limit.doubt;
  const narrow = !river && Math.min(hands, startOf(s, d.player === 0 ? 1 : 0).hands) < NARROW;
  const options = d.moves.map((move, m): Estimate => {
    // Los EV cuentan desde el principio de la calle; retirarse ahora cuesta lo ya puesto.
    const raw = d.ev[m][h] + put;
    const usage = sum(d.reach, d.play[m]) / own;
    // Pagar o pasar para enseñar las cartas no depende de cuánto lo haga mi rango.
    const closes = river && (move.kind === "call" || (move.kind === "check" && d.player === 1));
    const reach = Math.min(rival, mine, closes ? 1 : usage);
    const doubt: Doubt | null = move.kind === "fold" ? null
      : s.rough ? "early"
      : narrow ? "narrow"
      : reach < (d.play[m][h] > USED ? limit.reach : limit.unused) ? "rare"
      : Math.abs(raw) > limit.size * pot ? "huge"
      : !(d.doubt[m][h] / pot + spread <= settled) ? "unsettled"
      : !(d.sway[m][h] <= SWAY * pot) ? "fragile" : null;
    return { move, ev: doubt ? null : move.kind === "fold" ? 0 : raw, doubt, raw: move.kind === "fold" ? 0 : raw, frequency: d.play[m][h], usage };
  });
  const order = options.map((_, i) => i).filter((i) => !Number.isNaN(options[i].raw)).sort((a, b) => options[b].raw - options[a].raw);
  const top = Math.max(...options.map((o) => o.frequency));
  const pick = order.find((i) => options[i].frequency >= Math.min(PLAYED, top)) ?? order[0] ?? 0;
  // La alternativa que se compara: mejor una con cifra que una sin ella.
  const rest = order.filter((i) => i !== pick);
  const basis = d.moves[pick].kind === "fold" && call ? d.moves.indexOf(call) : pick;
  return { options, pick, runnerUp: rest.find((i) => options[i].ev !== null) ?? rest[0] ?? pick, basis, pot, rival, mine };
}
