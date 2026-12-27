import { parseCards, SLOTS, type Card, type SlotId } from "@/shared/cards";
import type { TableAction, TableHand } from "@/vision/table-line";

/**
 * Sesión inventada para el modo de demostración. `scripts/make-demo.mts` la dibuja en
 * public/demo y la app la usa como verdad para comprobar la lectura en cada dispositivo.
 */
export interface DemoStep {
  seconds: number;
  hero?: string;
  board?: string;
  dimmed?: SlotId[];
  highlighted?: SlotId[];
  pot?: string;
  stack?: string;
  /** Solo la tercera carta del flop sobre el primer hueco, como en el reparto real. */
  stacked?: boolean;
  /** Rivales por su posición en `spots` del perfil de visión. */
  seats?: Partial<Record<number, DemoSeat>>;
  heroDeals?: boolean;
}

export interface DemoSeat {
  stack: string;
  holding?: boolean;
  label?: "green" | "red";
  shown?: string;
}

/** Asientos de la primera mano: ciega pequeña, ciega grande y el que habla primero. */
const [SMALL, BIG, FIRST] = [1, 4, 7];
const seat = (stack: string, more: Omit<DemoSeat, "stack"> = {}): DemoSeat => ({ stack, ...more });
const IN = { holding: true };
const folded = { [SMALL]: seat("7,850"), [FIRST]: seat("7,000") };
const AD = { hero: "9d Ad", heroDeals: true };
/** Una mano entera con sus apuestas: botón contra ciega grande, con farol fallido del rival en el river. */
const PLAYED: readonly DemoStep[] = [
  { seconds: 1, heroDeals: true, stack: "9,300", seats: { [SMALL]: seat("8,000"), [BIG]: seat("9,400"), [FIRST]: seat("7,000") } },
  { seconds: 1, heroDeals: true, stack: "9,300", pot: "450", seats: { [SMALL]: seat("7,850"), [BIG]: seat("9,100"), [FIRST]: seat("7,000") } },
  { seconds: 1.2, ...AD, stack: "9,300", pot: "450", seats: { [SMALL]: seat("7,850", IN), [BIG]: seat("9,100", IN), [FIRST]: seat("7,000", IN) } },
  { seconds: 0.8, ...AD, stack: "9,300", pot: "450", seats: { [SMALL]: seat("7,850", IN), [BIG]: seat("9,100", IN), [FIRST]: seat("7,000") } },
  { seconds: 0.8, ...AD, stack: "8,550", pot: "1,200", seats: { [SMALL]: seat("7,850", IN), [BIG]: seat("9,100", IN), [FIRST]: seat("7,000") } },
  { seconds: 0.8, ...AD, stack: "8,550", pot: "1,200", seats: { ...folded, [BIG]: seat("9,100", IN) } },
  { seconds: 0.8, ...AD, stack: "8,550", pot: "1,650", seats: { ...folded, [BIG]: seat("8,650", { ...IN, label: "green" }) } },
  { seconds: 0.2, ...AD, board: "Kh Qd 9h", stacked: true, stack: "8,550", pot: "1,650", seats: { ...folded, [BIG]: seat("8,650", IN) } },
  { seconds: 1, ...AD, board: "Kh Qd 9h", stack: "8,550", pot: "1,650", highlighted: ["hero1", "flop3"], seats: { ...folded, [BIG]: seat("8,650", IN) } },
  { seconds: 0.8, ...AD, board: "Kh Qd 9h", stack: "8,550", pot: "1,650", seats: { ...folded, [BIG]: seat("8,650", { ...IN, label: "green" }) } },
  { seconds: 0.8, ...AD, board: "Kh Qd 9h", stack: "7,650", pot: "2,550", seats: { ...folded, [BIG]: seat("8,650", { ...IN, label: "green" }) } },
  { seconds: 0.8, ...AD, board: "Kh Qd 9h", stack: "7,650", pot: "3,450", seats: { ...folded, [BIG]: seat("7,750", { ...IN, label: "green" }) } },
  { seconds: 1.4, ...AD, board: "Kh Qd 9h Jc", stack: "7,650", pot: "3,450", dimmed: ["turn"], seats: { ...folded, [BIG]: seat("7,750", IN) } },
  { seconds: 1, ...AD, board: "Kh Qd 9h Jc 9c", stack: "7,650", pot: "3,450", dimmed: ["turn"], highlighted: ["hero1", "flop3", "river"], seats: { ...folded, [BIG]: seat("7,750", IN) } },
  { seconds: 1, ...AD, board: "Kh Qd 9h Jc 9c", stack: "7,650", pot: "5,750", dimmed: ["turn", "flop2"], seats: { ...folded, [BIG]: seat("5,450", { ...IN, label: "red" }) } },
  { seconds: 1, ...AD, board: "Kh Qd 9h Jc 9c", stack: "5,350", pot: "8,050", dimmed: ["turn", "flop2"], seats: { ...folded, [BIG]: seat("5,450", IN) } },
  { seconds: 1, ...AD, board: "Kh Qd 9h Jc 9c", stack: "13,400", pot: "0", dimmed: ["turn", "flop2"], seats: { ...folded, [BIG]: seat("5,450", { shown: "Jh 8h" }) } },
];
/** Lo que tiene que reconstruir la app de esa mano. Formato de research/bcpoker/evidence. */
export const DEMO_LINE = {
  button: "YO",
  0: "H f, YO r750, B f, E c750",
  3: "E x, YO b900, E c900",
  4: "E x, YO x",
  5: "E b2300, YO c2300",
} as const;

export const DEMO_STEPS: readonly DemoStep[] = [
  ...PLAYED,
  { seconds: 1.5 },
  { seconds: 1.2, hero: "10s As", pot: "1,500", stack: "33.9K" },
  { seconds: 1.2, hero: "10s As", dimmed: ["hero1", "hero2"], pot: "3,750", stack: "33.9K" },
  { seconds: 1 },
  { seconds: 1.2, hero: "8h 8c", pot: "1,500", stack: "33.3K" },
  { seconds: 0.2, hero: "8h 8c", board: "8d 3c Ks", stacked: true, pot: "6,900", stack: "30.6K" },
  { seconds: 1.5, hero: "8h 8c", board: "8d 3c Ks", highlighted: ["hero1", "hero2", "flop1"], pot: "6,900", stack: "30.6K" },
  { seconds: 1.5, hero: "8h 8c", board: "8d 3c Ks 2h", highlighted: ["hero1", "hero2", "flop1"], dimmed: ["turn"], pot: "15.2K", stack: "26.4K" },
  { seconds: 1 },
  { seconds: 1.2, hero: "7c 6c", pot: "1,500", stack: "41.6K" },
  { seconds: 0.2, hero: "7c 6c", board: "5h 4s Jd", stacked: true, pot: "4,200", stack: "40.2K" },
  { seconds: 1.5, hero: "7c 6c", board: "5h 4s Jd", pot: "4,200", stack: "40.2K" },
  { seconds: 1.5, hero: "7c 6c", board: "5h 4s Jd 10h", pot: "9,600", stack: "37.5K" },
  { seconds: 1.5, hero: "7c 6c", board: "5h 4s Jd 10h 3s", highlighted: ["hero1", "hero2", "flop1", "flop2", "river"], pot: "24.1K", stack: "30.2K" },
  { seconds: 1 },
];

export interface DemoHand {
  hero: Card[];
  board: Card[];
}

export const DEMO_HANDS: readonly DemoHand[] = DEMO_STEPS.reduce<{ key: string; hand: DemoHand }[]>((out, s) => {
  if (!s.hero) return out;
  const hand = { hero: parseCards(s.hero), board: parseCards(s.board ?? "") };
  const last = out[out.length - 1];
  if (last?.key === s.hero) last.hand = hand;
  else out.push({ key: s.hero, hand });
  return out;
}, []).map((h) => h.hand);

export interface DemoScore {
  hands: number;
  expectedHands: number;
  cardsCorrect: number;
  cardsExpected: number;
  actionsCorrect: number;
  actionsExpected: number;
}

interface FoundHand {
  hero: readonly Card[] | null;
  board: readonly Card[];
  table?: TableHand | null;
}

const LETTERS = { check: "x", call: "c", bet: "b", raise: "r", fold: "f" } as const;
/** Una acción en el formato de las anotaciones: «A b900». */
export const actionCode = ({ seat, kind, to }: Pick<TableAction, "seat" | "kind" | "to">) =>
  `${seat === 0 ? "YO" : "ABCDEFGHI"[seat - 1]} ${LETTERS[kind]}${kind === "check" || kind === "fold" ? "" : to}`;

export function scoreDemo(found: readonly FoundHand[]): DemoScore {
  let cardsCorrect = 0;
  let cardsExpected = 0;
  DEMO_HANDS.forEach((want, i) => {
    const got = found[i];
    const expected = [...want.hero, ...want.board];
    const actual = [...(got?.hero ?? [undefined, undefined]), ...(got?.board ?? [])];
    cardsExpected += expected.length;
    cardsCorrect += expected.filter((c, k) => actual[k] === c).length;
  });
  const actions = found[0]?.table?.actions ?? [];
  let [actionsCorrect, actionsExpected] = [0, 0];
  for (const street of [0, 3, 4, 5] as const) {
    const got = actions.filter((a) => a.street === street).map(actionCode);
    const want = DEMO_LINE[street].split(", ");
    actionsExpected += want.length;
    actionsCorrect += want.filter((text, i) => got[i] === text).length;
  }
  return { hands: found.length, expectedHands: DEMO_HANDS.length, cardsCorrect, cardsExpected, actionsCorrect, actionsExpected };
}

export function demoCards(step: DemoStep): Partial<Record<SlotId, Card>> {
  const cards = [...parseCards(step.hero ?? ""), ...parseCards(step.board ?? "")];
  if (step.stacked) return { hero1: cards[0], hero2: cards[1], flop1: cards[4] };
  return Object.fromEntries(cards.map((c, i) => [SLOTS[i], c]));
}

/** El paso completo como escena para el dibujante. */
export function demoScene(step: DemoStep) {
  const { dimmed, highlighted, pot, stack, heroDeals } = step;
  const seats = Object.fromEntries(Object.entries(step.seats ?? {}).map(([i, s]) => [i, s && { ...s, shown: s.shown ? (parseCards(s.shown) as [Card, Card]) : undefined }]));
  return { cards: demoCards(step), dimmed, highlighted, pot, stack, heroDeals, seats, table: true };
}
