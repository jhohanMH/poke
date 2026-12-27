import { describe, expect, it } from "vitest";
import { cardName, parseCard, parseCards, SLOTS, type Card, type SlotId } from "@/shared/cards";
import { situationAt } from "@/components/RecordingReview";
import { AmountReader, parseAmount } from "@/vision/amount-reader";
import { TILES, type Pixels } from "@/vision/atlas";
import { CardReader } from "@/vision/card-reader";
import { confidenceOf, doubtsOf, fixCard, HandTracker } from "@/vision/hand-tracker";
import { Memo } from "@/vision/memo";
import { BCPOKER_MOBILE, matchesProfile } from "@/vision/profiles/bcpoker-mobile";
import { RecordingAnalyzer } from "@/vision/recording-analyzer";
import { Stabilizer } from "@/vision/stabilizer";
import { drawFrame, toAtlas, type Scene } from "./synthetic";

const reader = new CardReader(BCPOKER_MOBILE.cards);
/** Un emoji encima de la carta, como los que lanzan los jugadores. */
function cover(px: Pixels, id: SlotId, [r, g, b] = [240, 180, 40]) {
  const t = TILES[id];
  for (let y = 0; y < t.height; y++)
    for (let x = 0; x < t.width; x++) if (Math.hypot(x - 38, y - 55) < 36) px.data.set([r, g, b], ((t.y + y) * px.width + t.x + x) * 4);
}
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
  it("distingue una carta tapada de un hueco vacío", () => {
    for (const dimmed of [[], ["turn" as const]]) {
      const px = scene({ cards: { turn: parseCard("Qh") }, dimmed });
      cover(px, "turn");
      expect(reader.read(px, TILES.turn), dimmed.join()).toMatchObject({ card: null, present: true, dimmed: dimmed.length > 0 });
      expect(reader.read(px, TILES.river)).toMatchObject({ card: null, present: false });
    }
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

it("solo relee una zona cuando cambia alguno de sus píxeles", () => {
  // El mismo fotograma se reescribe encima, como hace la lectura con FFmpeg.
  const px: Pixels = { data: new Uint8ClampedArray(4 * 20 * 10), width: 20, height: 10 };
  const [a, b] = [{ x: 2, y: 1, width: 5, height: 4 }, { x: 7, y: 1, width: 5, height: 4 }];
  const memo = new Memo();
  let reads = 0;
  const look = () => [a, b].map((zone) => memo.read(px, zone, () => ++reads));
  const paint = (x: number, y: number, v: number) => (px.data[4 * (y * px.width + x) + 1] = v);
  expect(look()).toEqual([1, 2]);
  expect(look()).toEqual([1, 2]);
  paint(6, 4, 1);
  expect(look()).toEqual([3, 2]);
  paint(1, 1, 9);
  paint(12, 4, 9);
  paint(7, 5, 9);
  expect(look()).toEqual([3, 2]);
  paint(7, 1, 1);
  paint(11, 4, 1);
  expect(look()).toEqual([3, 4]);
  // Volver a lo de antes también es un cambio.
  paint(6, 4, 0);
  expect(look()).toEqual([5, 4]);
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

describe("confianza de cada carta", () => {
  const [h1, h2, a, b, c, d] = parseCards("9d Ad Kh Qd 9h Jc");
  /** Una mano de cinco segundos en la que algo tapa una zona parte del tiempo. */
  const play = (slot: SlotId | null, from = 0, to = Infinity) => {
    const analyzer = new RecordingAnalyzer();
    const steps: [number, Scene][] = [[0.5, {}], [1.5, { cards: { hero1: h1, hero2: h2 } }], [1.5, { cards: { hero1: h1, hero2: h2, flop1: a, flop2: b, flop3: c } }], [2, { cards: { hero1: h1, hero2: h2, flop1: a, flop2: b, flop3: c, turn: d } }], [0.5, {}]];
    let time = 0;
    for (const [seconds, s] of steps) {
      const clean = scene(s);
      const dirty = scene(s);
      if (slot && s.cards?.[slot] !== undefined) cover(dirty, slot);
      for (let i = 0; i < Math.round(seconds * 10); i++, time += 0.1) analyzer.push(time >= from && time < to ? dirty : clean, time);
    }
    return analyzer.hands;
  };
  it("sube con los fotogramas que coinciden y no llega a cien por cien sola", () => {
    const [hand] = play(null);
    expect(doubtsOf(hand)).toEqual([]);
    const sure = hand.evidence.slice(0, 6).map((e) => confidenceOf(e!));
    expect(Math.min(...sure)).toBeGreaterThan(0.9);
    expect(Math.max(...sure)).toBeLessThan(1);
    // Mis cartas se ven toda la mano; el turn, dos segundos.
    expect(sure[0]).toBeGreaterThan(sure[5]);
    expect(hand.evidence[6]).toBeNull();
  });
  it("una carta que nunca se deja leer se señala y no desaparece", () => {
    const [hand, ...others] = play("flop2");
    expect(others).toEqual([]);
    expect(hand.evidence[3]).toMatchObject({ card: null });
    expect(doubtsOf(hand)).toEqual([3]);
    // La calle existe, pero la mesa no se da por leída hasta que se corrija.
    expect(hand.streets.map((s) => s.cards)).toEqual([3, 4]);
    expect(hand.board).toEqual([]);
    const fixed = fixCard(hand, 3, b);
    expect(fixed.board).toEqual([a, b, c, d]);
    expect(doubtsOf(fixed)).toEqual([]);
    expect(confidenceOf(fixed.evidence[3]!)).toBe(1);
  });
  it("tapar una de mis cartas no borra la mano", () => {
    const [hand, ...others] = play("hero2");
    expect(others).toEqual([]);
    expect([hand.hero, hand.board]).toEqual([null, [a, b, c, d]]);
    expect(doubtsOf(hand, 3)).toEqual([1]);
    expect(fixCard(hand, 1, h2).hero).toEqual([h1, h2]);
  });
  it("lo que tapa una carta ya leída baja su confianza sin cambiarla", () => {
    const [clean] = play(null);
    const [hand] = play("flop1", 3, 4.2);
    expect(hand.board).toEqual([a, b, c, d]);
    expect(confidenceOf(hand.evidence[2]!)).toBeLessThan(confidenceOf(clean.evidence[2]!) - 0.2);
    expect(doubtsOf(hand)).toEqual([2]);
  });
  it("con lecturas contradictorias gana la que más se repite, y queda marcada", () => {
    const t = new HandTracker();
    const at = (time: number, flop: string) => t.push({ time, cards: [h1, h2, ...parseCards(flop), null, null], pot: null, stack: null });
    for (let i = 0; i < 4; i++) at(i, "2c 3c 4c");
    for (let i = 4; i < 12; i++) at(i, "2c 3h 4c");
    expect(t.hands[0].board).toEqual(parseCards("2c 3h 4c"));
    expect(doubtsOf(t.hands[0])).toEqual([3]);
  });
});

it("solo acepta la proporción comprobada", () => {
  expect([matchesProfile(1080, 2340), matchesProfile(540, 1170), matchesProfile(1920, 1080), matchesProfile(1080, 2400)]).toEqual([true, true, false, false]);
});

it.each(["1.150","1.140"])("recupera %s solo como fichas de torneo con doble segmentación", stack => {
  const px = scene({stack});
  expect(amounts.readLive(px,TILES.stack,"white",.9).value).toBeNull();
  expect(amounts.readLive(px,TILES.stack,"white",.9,true)).toMatchObject({raw:stack,value:Number(stack.replace(".",""))});
});
