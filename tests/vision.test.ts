import { describe, expect, it } from "vitest";
import { cardName, parseCard, parseCards, SLOTS, type Card, type SlotId } from "@/shared/cards";
import { situationAt } from "@/components/RecordingReview";
import { AmountReader, parseAmount } from "@/vision/amount-reader";
import { TILES } from "@/vision/atlas";
import { CardReader } from "@/vision/card-reader";
import { HandTracker } from "@/vision/hand-tracker";
import { BCPOKER_MOBILE, matchesProfile } from "@/vision/profiles/bcpoker-mobile";
import { RecordingAnalyzer } from "@/vision/recording-analyzer";
import { Stabilizer } from "@/vision/stabilizer";
import { drawFrame, toAtlas, type Scene } from "./synthetic";

const reader = new CardReader(BCPOKER_MOBILE.cards);
const amounts = new AmountReader(BCPOKER_MOBILE.digits);
const scene = (s: Scene) => toAtlas(drawFrame(s));
const read = (s: Scene, id: SlotId) => reader.read(scene(s), TILES[id]);

describe("lector de cartas", () => {
  it("reconoce las 52 cartas, normales y atenuadas con ruido", () => {
    for (let c = 0; c < 52; c += 7) {
      const cards = Object.fromEntries(SLOTS.map((s, i) => [s, (c + i) % 52])) as Record<SlotId, Card>;
      for (const dimmed of [[], [...SLOTS]]) {
        const px = scene({ cards, dimmed, noise: 8 });
        for (const s of SLOTS) {
          const r = reader.read(px, TILES[s]);
          expect(r.card === null ? "--" : cardName(r.card), `${s} ${dimmed.length ? "atenuada" : ""}`).toBe(cardName(cards[s]));
          expect(r.dimmed).toBe(dimmed.length > 0);
        }
      }
    }
  });
  it("tolera el borde dorado y otro tapete", () => {
    const s: Scene = { cards: { flop1: parseCard("10h") }, highlighted: ["flop1"], felt: [82, 107, 52] };
    expect(read(s, "flop1").card).toBe(parseCard("10h"));
  });
  it("no inventa cartas en huecos vacíos ni durante el movimiento", () => {
    expect(read({ noise: 10 }, "turn")).toMatchObject({ card: null, present: false });
    for (const shift of [-60, -25, 25, 60]) expect(read({ cards: { flop2: 30 }, shift: { flop2: shift } }, "flop2").card).toBeNull();
  });
});

describe("lector de importes", () => {
  it.each(["475", "10.65K", "1,440", "116.16K", "$0.52", "$1.95", "9,960"])("lee %s", (t) => {
    const px = scene({ pot: t, stack: t });
    expect(amounts.read(px, TILES.pot, "yellow")).toBe(parseAmount(t));
    expect(amounts.read(px, TILES.stack, "white")).toBe(parseAmount(t));
  });
  it("rechaza un importe cortado por el borde en vez de leer otro", () =>
    expect(amounts.read(scene({ stack: "1,116.16K" }), TILES.stack, "white")).toBeNull());
  it.each([["10.65K", 10650], ["1,440", 1440], ["$0.52", 0.52], ["1.2M", 1.2e6], ["1,44", null], ["", null], ["K", null], ["12.345", null]])(
    "interpreta %s",
    (t, n) => expect(parseAmount(t)).toBe(n),
  );
});

describe("estabilizador", () => {
  const r = (card: Card | null, present = card !== null) => ({ card, present, dimmed: false, confidence: 1 });
  it("ignora lo que dura menos que el umbral", () => {
    const s = new Stabilizer(1);
    expect([0, 100, 200].map((t) => s.push([r(5)], t)[0])).toEqual([null, null, null]);
    expect([300, 400, 500, 600].map((t) => s.push([r(9)], t)[0])).toEqual([null, null, null, 9]);
  });
  it("conserva el valor cuando la carta está pero no se lee", () => {
    const s = new Stabilizer(1);
    for (const t of [0, 100, 200, 300]) s.push([r(5)], t);
    for (const t of [400, 900, 5000]) expect(s.push([r(null, true)], t)[0]).toBe(5);
  });
  it("nunca publica la misma carta en dos zonas", () => {
    const s = new Stabilizer(2);
    for (const t of [0, 300, 600]) expect(s.push([r(5), r(5)], t)).toEqual([null, null]);
  });
});

describe("seguimiento de manos", () => {
  const cards = (hero: string, board = "") => {
    const h = parseCards(hero);
    const b = parseCards(board);
    return SLOTS.map((_, i) => (i < 2 ? h[i] : b[i - 2]) ?? null);
  };
  const run = (steps: [number, string, string?, number?][]) => {
    const t = new HandTracker();
    for (const [time, hero, board, pot] of steps) t.push({ time, cards: cards(hero, board), pot: pot ?? null, stack: null });
    return t.hands;
  };
  it("separa manos y registra las calles", () => {
    const hands = run([[0, ""], [1, "As Kd"], [5, "As Kd", "2c 3c 4c"], [6, "As Kd", "2c 3c 4c 5d"], [8, ""], [9, "7h 7d"]]);
    expect(hands).toHaveLength(2);
    expect(hands[0].streets).toEqual([{ cards: 3, time: 5 }, { cards: 4, time: 6 }]);
  });
  it("retoma la mano tras una interrupción breve", () => {
    expect(run([[0, "As Kd"], [3, ""], [6, "As Kd"]])).toHaveLength(1);
    expect(run([[0, "As Kd"], [3, ""], [60, "As Kd"]])).toHaveLength(2);
  });
  it("sigue manos sin cartas propias y señala contradicciones", () => {
    expect(run([[0, "", "2c 3c 4c"], [1, "", "2c 3c 4c 5d"], [2, ""], [3, "As Kd"]])).toHaveLength(2);
    expect(run([[0, "As Kd", "2c 3c 4c"], [1, "As Kd", "2c 3h 4c"]])[0].conflicts).toBe(1);
  });
  it("exige leer dos veces un importe", () => {
    const [h] = run([[0, "As Kd", "", 100], [1, "As Kd", "", 100], [2, "As Kd", "", 137], [3, "As Kd", "", 300], [4, "As Kd", "", 300]]);
    expect(h.pots).toEqual([{ time: 0, value: 100 }, { time: 3, value: 300 }]);
  });
  it("prepara el estudio de cada calle con su bote", () => {
    const [h] = run([[0, "As Kd", "", 100], [1, "As Kd", "", 100], [5, "As Kd", "2c 3c 4c", 300], [6, "As Kd", "2c 3c 4c", 300]]);
    expect(situationAt(h, 0)).toMatchObject({ table: { pot: 100, toCall: 0 }, cards: { flop1: null } });
    // En la grabación real el bote se actualiza justo antes de confirmarse la calle.
    const [real] = run([[0, "Kd 5d", "", 1.04], [1, "Kd 5d", "", 1.04], [9.8, "Kd 5d", "", 1.56], [9.9, "Kd 5d", "", 1.56], [10, "Kd 5d", "10d 2s Kh", 1.56], [15, "Kd 5d", "10d 2s Kh", 2.73], [16, "Kd 5d", "10d 2s Kh", 2.73]]);
    expect(situationAt(real, 3).table.pot).toBe(1.56);
    expect(situationAt(h, 3)).toMatchObject({ table: { pot: 300 }, cards: { flop1: parseCard("2c") } });
  });
});

it("reconstruye una mano completa desde píxeles, con reparto apilado", () => {
  const [h1, h2, a, b, c, d] = parseCards("9d Ad Kh Qd 9h Jc");
  const hero = { hero1: h1, hero2: h2 };
  const script: [number, Scene][] = [
    [0.5, {}],
    [1, { cards: hero, pot: "2,000", stack: "8,420" }],
    // En BCPoker la tercera carta del flop cubre la primera durante unas décimas.
    [0.2, { cards: { ...hero, flop1: c }, pot: "2,000" }],
    [1, { cards: { ...hero, flop1: a, flop2: b, flop3: c }, pot: "10.42K" }],
    [1, { cards: { ...hero, flop1: a, flop2: b, flop3: c, turn: d }, dimmed: ["flop2"], pot: "10.42K" }],
    [0.5, {}],
  ];
  const analyzer = new RecordingAnalyzer();
  let time = 0;
  for (const [seconds, s] of script) {
    const px = scene(s);
    for (let i = 0; i < Math.round(seconds * 10); i++, time += 0.1) analyzer.push(px, time);
  }
  expect(analyzer.hands).toHaveLength(1);
  expect(analyzer.hands[0]).toMatchObject({ hero: [h1, h2], board: [a, b, c, d], conflicts: 0 });
  expect(analyzer.hands[0].pots.map((p) => p.value)).toEqual([2000, 10420]);
});

it("solo acepta la proporción comprobada", () => {
  expect([matchesProfile(1080, 2340), matchesProfile(540, 1170), matchesProfile(1920, 1080), matchesProfile(1080, 2400)]).toEqual([true, true, false, false]);
});
