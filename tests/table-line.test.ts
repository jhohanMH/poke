import { describe, expect, it } from "vitest";
import { actionCode } from "@/demo/scenario";
import { parseCards, type Card } from "@/shared/cards";
import { AmountReader } from "@/vision/amount-reader";
import { CardReader } from "@/vision/card-reader";
import type { HandRecord } from "@/vision/hand-tracker";
import { BCPOKER_MOBILE as P } from "@/vision/profiles/bcpoker-mobile";
import { SeatReader, type SeatReading } from "@/vision/seats";
import { reconstruct, TableRecorder } from "@/vision/table-line";
import { drawFrame, toSeats, type Scene } from "./synthetic";

const reader = new SeatReader(P.strips, P.frame, new AmountReader(P.digits), new CardReader(P.cards));

describe("lectura de un asiento", () => {
  const read = (seats: Scene["seats"], noise = 0) => {
    const px = toSeats(drawFrame({ seats, noise }));
    return P.spots.map((s) => reader.read(px, s));
  };
  const card = (t: string) => parseCards(t) as [Card, Card];

  it("lee fichas, dorsos, botón y etiqueta en todos los puestos", () => {
    // Una mesa de 8 y una de 6 no comparten las filas de arriba: se dibujan por separado.
    for (const spots of [[0, 1, 3, 4, 5, 7, 8], [0, 2, 4, 6, 8]])
      for (const noise of [0, 10]) {
        const stacks = ["9,125", "12.4K", "30.6K", "850", "7,005", "104.2K", "18.4K", "2.36", "64.8K"];
        const got = read(Object.fromEntries(spots.map((i) => [i, { stack: stacks[i], holding: i % 2 === 0, dealer: i === 4, label: i === 0 ? "green" : i === 8 ? "red" : undefined }])), noise);
        for (const i of spots) {
          expect(got[i]).toEqual({
            stack: Number(stacks[i].replace("K", "").replace(",", "")) * (stacks[i].endsWith("K") ? 1000 : 1),
            holding: i % 2 === 0, dealer: i === 4, label: i === 0 ? "green" : i === 8 ? "red" : null, shown: null,
          });
        }
      }
  });
  it("lee las cartas enseñadas y no las confunde con dorsos", () => {
    const got = read({ 1: { stack: "0", shown: card("Ah 10s") }, 4: { stack: "850", shown: card("9c 9d") }, 7: { stack: "2,100", shown: card("Kd 2c") } });
    expect([got[1], got[4], got[7]].map((s) => s.shown)).toEqual([card("Ah 10s"), card("9c 9d"), card("Kd 2c")]);
    expect(got[1].holding).toBe(false);
  });
  it("solo mira su zona, así que mientras no cambie no hace falta releerlo", () => {
    const scenes: Scene["seats"][] = [
      { 0: { stack: "9,125", holding: true, label: "green" }, 1: { stack: "0", shown: card("Ah 10s") }, 4: { stack: "7,005", holding: true, dealer: true }, 7: { stack: "18.4K", shown: card("Kd 2c") }, 8: { stack: "64.8K", label: "red" } },
      { 2: { stack: "30.6K", shown: card("9c 9d") }, 3: { stack: "850", holding: true }, 5: { stack: "104.2K", shown: card("Qh Jh") }, 6: { stack: "2.36", dealer: true } },
    ];
    for (const seats of scenes) {
      const px = toSeats(drawFrame({ seats, noise: 10 }));
      for (const s of P.spots) {
        const fresh = new SeatReader(P.strips, P.frame, new AmountReader(P.digits), new CardReader(P.cards));
        const { x, y, width, height } = fresh.area(s);
        const seen = { inside: 0, outside: 0 };
        const data = new Proxy(px.data, {
          get(target, key) {
            const i = typeof key === "string" ? Number(key) >> 2 : NaN;
            const [col, row] = [i % px.width, Math.floor(i / px.width)];
            seen[col >= x && col < x + width && row >= y && row < y + height ? "inside" : "outside"]++;
            return Reflect.get(target, key, target);
          },
        });
        expect(fresh.read({ ...px, data }, s)).toEqual(reader.read(px, s));
        expect(seen.inside).toBeGreaterThan(1000);
        expect(seen.outside).toBe(0);
      }
    }
  });
  it("un asiento vacío no aporta nada", () => {
    expect(read({}).every((s) => s.stack === null && !s.holding && !s.dealer && !s.label && !s.shown)).toBe(true);
  });
});

type Event = [time: number, seat: number, patch: Partial<SeatReading>];

/** Cinco muestras por segundo de una mesa cuyos asientos cambian en los momentos indicados. */
function record(start: Record<number, number>, events: Event[], end: number) {
  const table = new TableRecorder();
  const now: SeatReading[] = Array.from({ length: 10 }, (_, i) => ({ stack: start[i] ?? null, holding: false, dealer: false, label: null, shown: null }));
  const queue = [...events].sort((a, b) => a[0] - b[0]);
  for (let t = 0; t <= end; t += 0.2) {
    while (queue.length && queue[0][0] <= t + 1e-9) {
      const [, seat, patch] = queue.shift()!;
      now[seat] = { ...now[seat], ...patch };
    }
    table.push(t, now);
  }
  return table.changes;
}
const hand = (start: number, end: number, streets: [number, number][], pots: [number, number][] = [], hero = true): HandRecord => ({
  start, end, hero: hero ? [0, 5] : null, board: [], evidence: Array.from({ length: 7 }, (_, i) => (hero && i < 2 ? { card: 5 * i, seen: 50, agree: 50 } : null)), streets: streets.map(([cards, time]) => ({ cards, time })),
  pots: pots.map(([time, value]) => ({ time, value })), stacks: [], conflicts: 0,
});
const line = (t: ReturnType<typeof reconstruct>, street: number) => t!.actions.filter((a) => a.street === street).map((a) => actionCode(a) + (a.inferred ? "*" : "")).join(", ");
const deal = (seats: number[], time = 4): Event[] => seats.map((s) => [time, s, { holding: true }]);

describe("reconstrucción de la mano", () => {
  it("sigue antes, ciegas, subidas y retiradas, y deduce quién pasó", () => {
    // Botón en 6; ciegas en 8 y 0 (yo). El asiento 3 sube, pago, y en el flop apuesta él.
    const t = reconstruct(hand(4.2, 30, [[3, 14], [4, 22]]), record({ 0: 5000, 3: 5000, 6: 5000, 8: 5000 }, [
      [1, 6, { dealer: true }],
      [2, 0, { stack: 4775 }], [2, 3, { stack: 4975 }], [2, 6, { stack: 4975 }], [2, 8, { stack: 4875 }],
      ...deal([0, 3, 6, 8]),
      [6, 3, { stack: 4475 }], [8, 6, { holding: false }], [9, 8, { holding: false }], [11, 0, { stack: 4475 }],
      [17, 3, { stack: 3875 }], [19, 0, { stack: 3875 }],
      [25, 3, { stack: 2675 }], [27, 0, { holding: false }], [28.4, 3, { stack: 5075, holding: false }],
    ], 33))!;
    expect(t).toMatchObject({ dealer: 6, ante: 25, blind: 200, problems: [], winners: [{ seat: 3, amount: 2400 }] });
    expect(t.players.map((p) => [p.seat, p.place])).toEqual([[8, 1], [0, 2], [3, 3], [6, 0]]);
    expect(line(t, 0)).toBe("C r500, F f, H f, YO c500");
    expect(line(t, 3)).toBe("YO x*, C b600, YO c600");
    expect(line(t, 4)).toBe("YO x*, C b1200, YO f");
    expect(t.streets.map((s) => s.players.map((p) => [p.seat, p.stack]))).toEqual([[[0, 4475], [3, 4475]], [[0, 3875], [3, 3875]]]);
  });
  it("mano a mano, el botón habla primero antes del flop y último después", () => {
    const t = reconstruct(hand(4, 20, [[3, 9]]), record({ 0: 1000, 5: 1000 }, [
      [1, 0, { dealer: true }], [2, 0, { stack: 990 }], [2, 5, { stack: 980 }], ...deal([0, 5]),
      [6, 0, { stack: 940 }], [7, 5, { stack: 940 }], [11, 5, { stack: 880 }], [13, 0, { stack: 820, }], [16, 5, { holding: false }], [17, 0, { stack: 1180 }],
    ], 24))!;
    expect(line(t, 0)).toBe("YO r60, E c60");
    expect(line(t, 3)).toBe("E b60, YO r120, E f");
    expect(t.problems).toEqual([]);
  });
  it("reparte botes laterales y no inventa apuestas cuando ya no quedan fichas", () => {
    const t = reconstruct(hand(4, 26, [[3, 14], [4, 16], [5, 18]], [[13, 5100], [22, 5100]]), record({ 0: 3000, 2: 900, 5: 2000, 7: 3000 }, [
      [1, 7, { dealer: true }], [2, 0, { stack: 2950 }], [2, 2, { stack: 800 }], ...deal([0, 2, 5, 7]),
      [5, 5, { stack: 0 }], [7, 7, { holding: false }], [9, 0, { stack: 1000 }], [11, 2, { stack: 0 }],
      [20, 2, { shown: [8, 12], holding: false }], [20, 5, { shown: [20, 25], holding: false }],
      [22, 2, { stack: 2900 }], [22.4, 0, { stack: 3200 }], [25, 5, { stack: 2000 }],
    ], 30))!;
    expect(line(t, 0)).toBe("E r2000, G f, YO c2000, B c900");
    expect(t.actions.filter((a) => a.street > 0)).toEqual([]);
    expect(t.actions.map((a) => a.allIn)).toEqual([true, false, false, true]);
    // El que perdió todo se vuelve a sentar con 2000: eso no es ganar la mano.
    expect(t.winners).toEqual([{ seat: 2, amount: 2900 }, { seat: 0, amount: 2200 }]);
    expect(t.shown).toHaveLength(2);
  });
  it("no toma por retirada unas cartas tapadas un momento", () => {
    const t = reconstruct(hand(4, 16, [[3, 10]]), record({ 0: 1000, 4: 1000, 8: 1000 }, [
      [1, 0, { dealer: true }], [2, 4, { stack: 990 }], [2, 8, { stack: 980 }], ...deal([0, 4, 8]),
      [5, 8, { holding: false }], [5.6, 8, { holding: true }],
      [6, 0, { stack: 940 }], [7, 4, { holding: false }], [8, 8, { stack: 940 }], [12, 8, { label: "green" }], [15, 0, { stack: 1070 }],
    ], 20))!;
    expect(line(t, 0)).toBe("YO r60, D f, H c60");
    expect(line(t, 3)).toBe("H x, YO x*");
  });
  it("ajusta con el bote lo que esconde un montón redondeado", () => {
    const t = reconstruct(hand(4, 16, [[3, 8]], [[3, 450], [6, 1050], [7, 1650], [10, 2513]]), record({ 0: 9000, 3: 12340 }, [
      [1, 0, { dealer: true }], [2, 0, { stack: 8850 }], [2, 3, { stack: 12040 }], ...deal([0, 3]),
      [5.8, 0, { stack: 8250 }], [6.8, 3, { stack: 11590 }], [9.8, 3, { stack: 10730 }], [12, 0, { stack: 7387 }], [15, 0, { stack: 10763 }],
    ], 20))!;
    expect(line(t, 0)).toBe("YO r750, C c750");
    expect(line(t, 3)).toBe("C b863, YO c863");
  });
  it("avisa cuando algo no cuadra y no adivina sin botón o sin reparto", () => {
    const events: Event[] = [[1, 0, { dealer: true }], [2, 4, { stack: 990 }], [2, 8, { stack: 980 }], ...deal([0, 4, 8]), [6, 0, { stack: 940 }], [7, 4, { holding: false }]];
    const lost = reconstruct(hand(4, 20, [[3, 10], [4, 14]]), record({ 0: 1000, 4: 1000, 8: 1000 }, [...events, [16, 8, { stack: 900 }]], 24))!;
    expect(lost.problems).toContain("Falta una acción en preflop");
    expect(reconstruct(hand(4, 20, []), record({ 0: 1000, 4: 1000 }, deal([0, 4]), 24))).toBeNull();
    const late = reconstruct(hand(4, 20, [[3, 4]], [], false), record({ 4: 1000, 8: 1000 }, [[0, 4, { dealer: true }], ...deal([4, 8], 0.6)], 24));
    expect(late === null || late.problems.length > 0).toBe(true);
  });
});
