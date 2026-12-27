/**
 * Una partida jugada fuera de la app. Mientras está abierta solo hay reloj, dinero y manos marcadas: la app no
 * dice nada sobre cómo jugar. Eso llega después, al revisar la grabación.
 */
export interface Played {
  /** Cuándo empezó, en ms. También la identifica. */
  start: number;
  /** null mientras está abierta. */
  end: number | null;
  /** Precio de una entrada en la moneda de la sala, y cuántas se han perdido. */
  entry: number;
  busted: number;
  /** Momentos de las manos marcadas para repasar. */
  marks: number[];
  /** Último aviso de tiempo ya visto, en minutos, y entradas perdidas cuando se decidió seguir. */
  warned: number;
  stayed: number;
  /** La cerró el tope de tiempo. */
  capped: boolean;
  /** Saldo al empezar y al terminar; null si no se apuntó. */
  before: number | null;
  after: number | null;
  /** Ya se ha pasado por el resumen final. */
  filed: boolean;
}

export const MINUTE = 60_000;
/** Minutos a los que se avisa. */
export const WARNINGS = [90, 150] as const;
/** Minutos a los que la sesión se cierra sola. */
export const CAP = 180;
/** Minutos de descanso tras llegar al tope. Sin ellos, bastaría con abrir otra. */
export const REST = 60;
/** Entradas perdidas con las que se propone parar. */
export const STOP = 2;
/** Precios de entrada entre los que se elige con un toque; la primera vez va el segundo. */
export const ENTRIES = [1, 2, 5, 10] as const;

export const begin = (now: number, entry: number): Played => ({
  start: now, end: null, entry, busted: 0, marks: [], warned: 0, stayed: 0, capped: false, before: null, after: null, filed: false,
});

export const minutesOf = (s: Played, now: number) => Math.max(0, Math.floor(((s.end ?? now) - s.start) / MINUTE));

/** La cierra si ha pasado del tope, aunque la app llevara rato dormida. */
export function capAt(s: Played, now: number): Played {
  return s.end === null && now - s.start >= CAP * MINUTE ? { ...s, end: s.start + CAP * MINUTE, capped: true } : s;
}

export interface Alert {
  title: string;
  text: string;
  /** Lo que cambia al darse por enterado. */
  seen: Partial<Played>;
}

/** «4 $», «−2,80 $». */
export const money = (x: number) => `${x < 0 ? "−" : ""}${Math.abs(x).toLocaleString("es", { minimumFractionDigits: Number.isInteger(x) ? 0 : 2, maximumFractionDigits: 2 })} $`;

/** El aviso que toca, si no se ha visto ya. El dinero va antes que el reloj. */
export function alertOf(s: Played, now: number): Alert | null {
  if (s.end !== null) return null;
  if (s.busted >= STOP && s.busted > s.stayed)
    return { title: `${s.busted} entradas perdidas: ${money(s.busted * s.entry)}`, text: "Es el límite que pusiste. Toca parar por hoy.", seen: { stayed: s.busted } };
  const due = WARNINGS.findLast((m) => minutesOf(s, now) >= m);
  if (due === undefined || due <= s.warned) return null;
  return {
    title: `Llevas ${due} minutos`,
    text: due === WARNINGS[0] ? "Levántate un momento antes de la próxima mano." : `A estas alturas se decide peor. Ve cerrando: a las ${CAP / 60} horas se acaba.`,
    seen: { warned: due },
  };
}

/** Hasta cuándo toca descansar, si la última llegó al tope hace poco. */
export function restingUntil(all: readonly Played[], now: number): number | null {
  const last = all.at(-1);
  const until = last?.capped && last.end !== null ? last.end + REST * MINUTE : 0;
  return until > now ? until : null;
}

export const resultOf = ({ before, after }: Played) => (before === null || after === null ? null : after - before);

/** Una mano marcada es la última que había empezado, si no acabó hace demasiado. En segundos de la grabación. */
export function markedHands<T extends { start: number; end: number }>(hands: readonly T[], startedAt: number, all: readonly Played[]): Set<T> {
  const out = new Set<T>();
  for (const mark of all.flatMap((s) => s.marks)) {
    const at = (mark - startedAt) / 1000;
    const hand = hands.findLast((h) => h.start <= at);
    if (hand && at - hand.end <= 120) out.add(hand);
  }
  return out;
}
