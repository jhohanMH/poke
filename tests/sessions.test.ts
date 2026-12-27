import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Judged } from "@/leaks/record";
import { costOfOption, secondOf, secondText } from "@/leaks/second";
import { parseCards } from "@/shared/cards";
import type { Move } from "@/strategy/betting";
import { costOfPlayed, exported, register, tally } from "@/sessions/register";
import { alertOf, begin, CAP, capAt, markedHands, MINUTE, money, restingUntil, resultOf, type Played } from "@/sessions/session";
import { change, current, forgetSessions, open, sessions, tick } from "@/sessions/store";

const T = Date.UTC(2026, 11, 27, 20);
const at = (minutes: number) => T + minutes * MINUTE;
const move = (kind: Move["kind"], to = 0): Move => ({ kind, to, allIn: false });

describe("segunda opción", () => {
  const spot = (evs: (number | null)[], margin = 0.2) => ({ pot: 10, margin, best: 0, options: evs.map((ev) => ({ ev })) });
  it("por debajo del 3 % del bote es una opción y por encima, un error", () => {
    expect(secondOf(spot([5, 4.71, 1]))).toMatchObject({ option: 1, kind: "option" });
    expect(secondOf(spot([5, 4.69, 1]))).toMatchObject({ option: 1, kind: "error" });
    // Lo que puede fallar la cuenta es el 2 % del bote: por debajo no se distingue.
    expect(secondOf(spot([5, 4.85, 1]))).toMatchObject({ option: 1, kind: "same" });
    // Antes del flop el margen de las tablas es mayor que el 3 % de un bote tan pequeño.
    expect(secondOf(spot([5, 4.6], 0.5))).toMatchObject({ kind: "same" });
  });
  it("sin cifra no hay segunda opción", () => {
    expect(secondOf(spot([5, null, null]))).toBeNull();
    expect(secondOf(spot([null, 4]))).toBeNull();
    expect(costOfOption(spot([5, null]), 1)).toBeNull();
    // La que no tiene cifra no quita el sitio a la que sí.
    expect(secondOf(spot([5, null, 4.9]))).toMatchObject({ option: 2 });
  });
  it("lo dice con su coste", () => {
    expect(secondText(secondOf(spot([5, 4.72]))!, "pagar 7,7")).toBe("Segunda opción: pagar 7,7. Cuesta un 2,8 % del bote.");
    expect(secondText(secondOf(spot([5, 4.92]))!, "pasar")).toBe("Segunda opción: pasar. Cuesta un 0,8 % del bote, menos de lo que puede fallar mi cuenta.");
    expect(secondText(secondOf(spot([5, 4]))!, "retirarme")).toBe("Sin segunda opción: lo siguiente, retirarme, ya es un error y cuesta un 10 % del bote.");
    expect(secondText(secondOf(spot([5, 5]))!, "pasar")).toBe("Segunda opción: pasar. Vale lo mismo.");
  });
});

describe("control de sesión", () => {
  const s = begin(T, 2);
  it("avisa a los 90 y a los 150 minutos, una vez cada uno", () => {
    expect(alertOf(s, at(89))).toBeNull();
    const first = alertOf(s, at(90))!;
    expect(first.title).toBe("Llevas 90 minutos");
    const seen = { ...s, ...first.seen };
    expect(alertOf(seen, at(149))).toBeNull();
    expect(alertOf(seen, at(150))!.title).toBe("Llevas 150 minutos");
    // Si la app ha estado dormida, solo el último.
    expect(alertOf(s, at(170))!.seen).toEqual({ warned: 150 });
    expect(alertOf({ ...s, warned: 150 }, at(179))).toBeNull();
  });
  it("propone parar al perder dos entradas, y otra vez si se pierde una más", () => {
    expect(alertOf({ ...s, busted: 1 }, at(5))).toBeNull();
    const stop = alertOf({ ...s, busted: 2 }, at(95))!;
    expect(stop.title).toBe("2 entradas perdidas: 4 $");
    const stayed = { ...s, busted: 2, ...stop.seen };
    // Dado por visto el dinero, queda el del reloj.
    expect(alertOf(stayed, at(95))!.title).toBe("Llevas 90 minutos");
    expect(alertOf({ ...stayed, busted: 3 }, at(5))!.title).toBe("3 entradas perdidas: 6 $");
  });
  it("se cierra sola a las tres horas aunque la app estuviera cerrada, y después toca descansar", () => {
    expect(capAt(s, at(CAP - 1))).toBe(s);
    const shut = capAt(s, at(600));
    expect(shut).toMatchObject({ end: at(CAP), capped: true });
    expect(alertOf(shut, at(600))).toBeNull();
    expect(restingUntil([shut], at(CAP + 10))).toBe(at(CAP + 60));
    expect(restingUntil([shut], at(CAP + 60))).toBeNull();
    expect(restingUntil([{ ...s, end: at(20) }], at(21))).toBeNull();
  });
  it("una mano marcada es la que se estaba jugando o la que acababa de terminar", () => {
    const hands = [{ start: 10, end: 60 }, { start: 70, end: 100 }, { start: 400, end: 450 }];
    const marked = (...seconds: number[]) => [...markedHands(hands, T, [{ ...s, marks: seconds.map((x) => T + 1000 * x) }])].map((h) => h.start);
    expect(marked(30, 65)).toEqual([10]);
    expect(marked(110)).toEqual([70]);
    expect(marked(5, 300)).toEqual([]);
    expect(marked(410, 95)).toEqual([400, 70]);
  });
});

describe("registro", () => {
  const detail = { pot: 10, toCall: 4, margin: 0.2, options: [{ move: move("fold"), ev: 0 }, { move: move("call", 4), ev: 1 }, { move: move("raise", 12), ev: null }], best: 1, played: move("fold"), story: "Flop: Botón apuesta 4." };
  const decision = (minutes: number, did: number, extra: Partial<Judged> = {}): Judged => ({
    id: `d${minutes}`, at: at(minutes), source: "video", spot: "flop-bet", lost: 1, did: "fold", best: "call", hand: parseCards("Ah Kd"), board: parseCards("7c 8c 2h"), detail: { ...detail, did }, ...extra,
  });
  const night: Played = { ...begin(T, 2), end: at(100), before: 8, after: 9.4, marks: [at(30)], filed: true };

  it("junta cada partida con las decisiones de su grabación", () => {
    const list = register([decision(-5, 0), decision(50, 1), decision(400, 0), decision(60, 0, { source: "rival" })], [night]);
    // La de las 400 se grabó sin abrir la sesión; la de práctica no es una partida.
    expect(list.map((e) => [e.played === null, e.decisions.length])).toEqual([[true, 1], [false, 2]]);
    expect(tally(list[1].decisions)).toEqual({ all: 2, sure: 2, wrong: 1, lost: 1 });
  });
  it("compara lo jugado con lo recomendado y no inventa si falta la cifra", () => {
    expect(costOfPlayed(decision(1, 0))).toMatchObject({ lost: 1, share: 0.1, kind: "error" });
    expect(costOfPlayed(decision(1, 1))).toMatchObject({ lost: 0, kind: "same" });
    expect(costOfPlayed(decision(1, 2))).toBeNull();
    // Anotada antes de guardar el detalle.
    expect(costOfPlayed(decision(1, 0, { detail: undefined }))).toEqual({ lost: 1, share: null, kind: "error" });
  });
  it("exporta las dos cosas, lo recomendado y lo jugado, con el resultado de la sesión", () => {
    const { formato, sesiones: [one] } = JSON.parse(exported(register([decision(50, 0)], [night]), at(200)));
    expect(formato).toBe("apexpoker-sesiones/1");
    expect(one).toMatchObject({ minutos: 100, entrada: 2, saldoInicial: 8, saldoFinal: 9.4, manosMarcadas: ["2026-12-27T20:30:00.000Z"] });
    expect(one.resultado).toBeCloseTo(1.4, 9);
    expect(one.decisiones).toEqual([{
      hora: "2026-12-27T20:50:00.000Z", calle: "flop", mano: "Ah Kd", mesa: "7c 8c 2h", antes: "Flop: Botón apuesta 4.", bote: 10, porPagar: 4,
      recomendado: { jugada: "pagar", hasta: 4 }, jugado: { jugada: "retirarse" }, veredicto: "error", coste: 1, costeEnParteDelBote: 0.1,
      segundaOpcion: { jugada: "retirarse", coste: 1, costeEnParteDelBote: 0.1, esError: true },
    }]);
    expect([resultOf({ ...night, after: null }), money(4), money(1.4), money(-2.8)]).toEqual([null, "4 $", "1,40 $", "−2,80 $"]);
  });
});

describe("sesión guardada", () => {
  beforeEach(() => {
    const saved = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v), removeItem: (k: string) => saved.delete(k) });
    forgetSessions();
  });
  it("solo hay una abierta, y sigue pendiente hasta cerrar su resumen", () => {
    open(T, 2);
    open(at(1), 5);
    expect(sessions()).toHaveLength(1);
    change(T, (s) => ({ marks: [...s.marks, at(3)] }));
    change(T, { end: at(20) });
    expect(current(sessions())).toMatchObject({ end: at(20), marks: [at(3)] });
    change(T, { filed: true });
    expect(current(sessions())).toBeNull();
    open(at(30), 5);
    expect(current(sessions())).toMatchObject({ start: at(30), entry: 5 });
  });
  it("tras el tope no se puede abrir otra hasta haber descansado", () => {
    open(T, 2);
    tick(at(CAP + 5));
    expect(current(sessions())).toMatchObject({ capped: true, end: at(CAP) });
    change(T, { filed: true });
    open(at(CAP + 59), 2);
    expect(sessions()).toHaveLength(1);
    open(at(CAP + 60), 2);
    expect(sessions()).toHaveLength(2);
  });
});
