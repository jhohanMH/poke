import { parseCards, SLOTS, type Card, type SlotId } from "@/shared/cards";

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
}

export const DEMO_STEPS: readonly DemoStep[] = [
  { seconds: 1 },
  { seconds: 1.5, hero: "9d Ad", pot: "1,500", stack: "24.8K" },
  { seconds: 0.2, hero: "9d Ad", board: "Kh Qd 9h", stacked: true, pot: "4,200", stack: "23.4K" },
  { seconds: 1.5, hero: "9d Ad", board: "Kh Qd 9h", pot: "4,200", stack: "23.4K", highlighted: ["hero1", "flop3"] },
  { seconds: 1.5, hero: "9d Ad", board: "Kh Qd 9h Jc", pot: "8,400", stack: "21.3K", dimmed: ["turn"] },
  { seconds: 1.5, hero: "9d Ad", board: "Kh Qd 9h Jc 9c", pot: "16.8K", stack: "17.1K", highlighted: ["hero1", "flop3", "river"], dimmed: ["turn", "flop2"] },
  { seconds: 1 },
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
}

export function scoreDemo(found: readonly { hero: readonly Card[] | null; board: readonly Card[] }[]): DemoScore {
  let cardsCorrect = 0;
  let cardsExpected = 0;
  DEMO_HANDS.forEach((want, i) => {
    const got = found[i];
    const expected = [...want.hero, ...want.board];
    const actual = [...(got?.hero ?? [undefined, undefined]), ...(got?.board ?? [])];
    cardsExpected += expected.length;
    cardsCorrect += expected.filter((c, k) => actual[k] === c).length;
  });
  return { hands: found.length, expectedHands: DEMO_HANDS.length, cardsCorrect, cardsExpected };
}

export function demoCards(step: DemoStep): Partial<Record<SlotId, Card>> {
  const cards = [...parseCards(step.hero ?? ""), ...parseCards(step.board ?? "")];
  if (step.stacked) return { hero1: cards[0], hero2: cards[1], flop1: cards[4] };
  return Object.fromEntries(cards.map((c, i) => [SLOTS[i], c]));
}
