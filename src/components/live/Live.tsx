"use client";

import { useEffect, useRef, useState } from "react";
import { handClass } from "@/gto/hand-index";
import { loadPreflop, PREFLOP, type PreflopId } from "@/gto/preflop-data";
import { seatName, spotKey, type PreflopAct, type PreflopTable } from "@/gto/preflop-tables";
import type { Card } from "@/shared/cards";
import type { Doubt } from "@/solver/verdict";
import { ASSUMPTIONS } from "@/strategy/assumptions";
import type { Move } from "@/strategy/betting";
import type { Closing, PlanStep } from "@/strategy/plan";
import { QUICK, type LiveAnswer, type StrategyResponse } from "@/strategy/protocol";
import { num } from "@/strategy/voice";
import { CardFace, cardLabel } from "../CardFace";
import { arrivalsFor, arrivalText, startOf } from "../preflop/arrival";
import { PaceNote, type PaceInfo } from "../strategy/PaceNote";
import { useStrategy } from "../strategy/useStrategy";
import { useBack } from "../useBack";
import { useCapture, type Observation } from "./Capture";
import { CardPad } from "./CardPad";

/** Cartas que hay en la mesa al terminar cada paso. */
const STREETS = [["Tus cartas", 2], ["El flop", 5], ["El turn", 6], ["El river", 7]] as const;
const streetOf = (cards: number) => (cards < 2 ? 0 : cards < 5 ? 1 : cards < 6 ? 2 : 3);
const SEATS = ["UTG", "+1", "LJ", "HJ", "CO", "BTN", "SB", "BB"] as const;
const [BUTTON, BIG] = [5, 7];

/** La jugada en imperativo y con las mínimas palabras: tiene que leerse a un metro. */
export function order(move: Move, toCall: number): string {
  if (move.allIn && move.kind !== "call") return "All-in";
  return { fold: "Tira", check: "Pasa", call: `Paga ${num(toCall)}`, bet: `Apuesta ${num(move.to)}`, raise: `Sube a ${num(move.to)}` }[move.kind];
}
const said = (m: Move) => (m.kind === "check" ? "Si pasa" : m.kind === "call" ? "Si paga" : m.allIn ? "Si va all-in" : m.kind === "bet" ? `Si apuesta ${num(m.to)}` : `Si sube a ${num(m.to)}`);
const money = (step: PlanStep) => (step.ev === null ? null : `${step.ev > 0.05 ? "+" : ""}${num(step.ev)}`);

/** Por qué no hay cifra, en lo que cabe de un vistazo. */
const SHORT: Record<Doubt, string> = {
  early: "Calculando la cifra…", rare: "Sin cifra: aquí casi nunca se llega", unsettled: "Sin cifra: aún bailaba", fragile: "Sin cifra: hay varias soluciones", narrow: "Sin cifra: rango muy corto", huge: "Ventaja muy clara: más de un bote",
};

/** Cómo se cerró una calle, desde mi asiento. */
export function closingText({ line }: Closing, seat: 0 | 1): string {
  if (line.every((m) => m.kind === "check")) return "Pasamos los dos";
  const words = line.map((m, i) => {
    const mine = i % 2 === seat;
    return { check: "", bet: `${mine ? "apuesto" : "apuesta"} ${num(m.to)}`, raise: `${mine ? "subo" : "sube"} a ${num(m.to)}`, call: mine ? "pago" : "paga", fold: "" }[m.kind];
  });
  const text = words.filter(Boolean).join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Lo que dice la tabla para mi primera decisión de esa línea: si nadie ha entrado, o si ya ha subido él. */
function preflopAdvice(table: PreflopTable, me: number, line: readonly PreflopAct[], hero: readonly [Card, Card]): { when: string; text: string; mixed: boolean } | null {
  const first = line.findIndex((a) => a.player === me);
  const before = first < 0 ? line : line.slice(0, first);
  const spot = table.spots.get(spotKey(me, before));
  if (!spot) return null;
  const c = handClass(hero[0], hero[1]);
  const k = spot.play.reduce((best, p, i) => (p[c] > spot.play[best][c] ? i : best), 0);
  const { kind, to } = spot.moves[k];
  const limped = kind === "call" && before.length === 1 && before[0].kind === "call";
  return {
    when: before.length ? `Si ${before[0].kind === "call" ? "completa" : "sube"} ${SEATS[before[0].player]}` : "Si nadie ha entrado",
    text: limped ? "Pasa" : { fold: "Tira", call: before.length ? "Paga" : "Completa", raise: `Sube a ${num(to)}`, allin: "All-in" }[kind],
    mixed: spot.play[k][c] < 0.85,
  };
}

/** Mientras está abierto, la pantalla no se apaga. Si el sistema no lo permite, no pasa nada. */
function useAwake() {
  useEffect(() => {
    let lock: { release(): Promise<void> } | null = null;
    let live = true;
    const nav = navigator as { wakeLock?: { request(type: "screen"): Promise<{ release(): Promise<void> }> } };
    nav.wakeLock?.request("screen").then((l) => (live ? (lock = l) : void l.release()), () => undefined);
    return () => {
      live = false;
      void lock?.release().catch(() => undefined);
    };
  }, []);
}

function Seats({ label, value, off, onPick }: { label: string; value: number; off?: number; onPick: (p: number) => void }) {
  return (
    <div role="group" aria-label={label} className="flex shrink-0 items-center gap-1">
      <span className="w-9 shrink-0 text-base font-semibold text-muted">{label}</span>
      {SEATS.map((s, p) => (
        <button key={s} type="button" aria-label={seatName(p)} aria-pressed={value === p} disabled={p === off} onClick={() => onPick(p)}
          className={`h-11 min-w-0 flex-1 rounded-lg text-[13px] font-bold disabled:opacity-25 ${value === p ? "bg-accent text-felt" : "bg-panel text-muted"}`}>{s}</button>
      ))}
    </div>
  );
}

/**
 * Tres pasos: mi puesto y mis cartas, quién juega y la mesa, y el veredicto. Sin desplazarse y sin nada que
 * escribir. El veredicto llega primero sin cifra y se completa solo. Se rellena a mano y se ve de lejos.
 */
export function Live({ onClose }: { onClose: () => void }) {
  const [table, setTable] = useState<PreflopTable | null>(null);
  const [me, setMe] = useState(BUTTON);
  const [him, setHim] = useState(BIG);
  const [line, setLine] = useState("");
  const [cards, setCards] = useState<Card[]>([]);
  const [closed, setClosed] = useState<Move[][]>([]);
  const [answer, setAnswer] = useState<{ data: LiveAnswer; pace: PaceInfo } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(true);
  const [needsLine, setNeedsLine] = useState(false);
  const [doubt, setDoubt] = useState<number | null>(null);
  const fixed = useRef(new Map<number, Card>());
  const asked = useRef({ id: 0, at: 0, first: 0 });
  useAwake();
  useBack(onClose);
  const strategy = useStrategy((m: StrategyResponse) => {
    if (m.type === "error") return setError(m.message);
    if (m.type !== "live" || m.id !== asked.current.id) return;
    // Se mide desde el toque hasta que llega aquí, no lo que diga el worker.
    const now = performance.now() - asked.current.at;
    if (!m.final) asked.current.first = now;
    setAnswer({ data: m.answer, pace: { final: m.final, firstMs: asked.current.first || now, totalMs: now, failed: m.failed } });
  });
  // Que arranque mientras se elige la mesa.
  const { warm } = strategy;
  useEffect(() => warm(), [warm]);

  const choose = (id: PreflopId) => void loadPreflop(id).then((t) => { setTable(t); setError(null); }, () => setError("No se pudo abrir la tabla. Vuelve a intentarlo."));
  const street = streetOf(cards.length + (adding ? 0 : -1));
  const lines = table ? arrivalsFor(table, me, him) : [];
  const now = lines.find((l) => l.key === line) ?? lines[0];
  const start = table && startOf(table, { me, him, line: now?.key ?? "" });

  /** Vuelve a empezar la mano conservando las `keep` primeras cartas. */
  const reset = (keep = 0) => {
    strategy.send({ type: "abort" });
    asked.current.id++;
    for (const i of fixed.current.keys()) if (i >= keep) fixed.current.delete(i);
    setNeedsLine(false);
    setDoubt(null);
    setCards(cards.slice(0, keep));
    setClosed([]);
    setAnswer(null);
    setError(null);
    setAdding(true);
  };
  /** Sin decir otra cosa: contra la ciega grande, o contra el botón si la grande soy yo. */
  const sit = (p: number) => {
    setMe(p);
    setHim(p === BIG ? BUTTON : BIG);
    setLine("");
  };
  const again = () => {
    setLine("");
    reset();
    // El botón avanza un asiento en cada mano, así que yo hablo un puesto antes.
    sit((me + BIG) % (BIG + 1));
  };
  const submit = (all: Card[], at: number) => {
    setCards(all);
    if (all.length < 5 || !start) return;
    asked.current = { id: asked.current.id + 1, at, first: 0 };
    setAnswer(null);
    setError(null);
    setAdding(false);
    const { seat, pot, stack, initiative, ranges } = start;
    strategy.send({ type: "live", id: asked.current.id, quick: QUICK, ask: { hero: [all[0], all[1]], board: all.slice(2), seat, ranges, pot, stack, initiative, line: closed } });
  };
  /** Pasa a la calle siguiente: primero cómo se cerró esta y después la carta. */
  const next = (c: Closing) => {
    setNeedsLine(false);
    setClosed([...closed, c.line]);
    setAdding(true);
  };

  const [main, ...others] = answer?.data.plan ?? [];
  const plan = main ? [...others, ...main.then].slice(0, 3) : [];
  const [title, upTo] = STREETS[street];
  const missing = upTo - cards.length;
  // Las cartas de una calle ya cerrada no se borran desde aquí.
  const floor = street >= 2 ? upTo - 1 : 0;
  const advice = table && now && cards.length >= 2 ? preflopAdvice(table, me, now.line, [cards[0], cards[1]]) : null;
  const pick = (card: Card, at: number) => {
    fixed.current.set(cards.length, card);
    setNeedsLine(false);
    setDoubt(null);
    submit([...cards, card], at);
  };
  const correct = (i: number) => {
    reset(i);
    setClosed(closed.slice(0, Math.max(0, i - 4)));
    setDoubt(i);
  };
  const receive = (slots: Observation, at: number) => {
    if (!slots) {
      setLine("");
      reset();
      return;
    }
    if (!table) return;
    // Una corrección manual conserva su valor hasta el final de esta mano.
    const conflict = cards.findIndex((card, i) => !fixed.current.has(i) &&
      (slots[i].uncertain || (slots[i].card !== null && slots[i].card !== card)));
    if (conflict >= 0) {
      correct(conflict);
      return;
    }
    if (!adding) {
      const nextSlot = slots[cards.length];
      setNeedsLine(Boolean(nextSlot && (nextSlot.card !== null || nextSlot.uncertain)));
      return;
    }
    const all = [...cards];
    let mark: number | null = null;
    while (all.length < upTo) {
      const i = all.length;
      const slot = slots[i];
      if (slot.uncertain || (slot.card !== null && all.includes(slot.card))) {
        mark = i;
        break;
      }
      if (slot.card === null) break;
      all.push(slot.card);
    }
    setDoubt(mark);
    if (all.length > cards.length && (all.length < 5 || start)) submit(all, at);
  };
  const overlay = doubt !== null ? "Toca " + (doubt + 1)
    : needsLine ? "Línea"
    : adding ? (cards.length >= 2 && cards.length < 5 ? advice?.text : "") ?? ""
    : main && answer && answer.data.rarest >= ASSUMPTIONS.unknown ? order(main.move, main.toCall) : "";
  const { controls, gate } = useCapture(receive, table ? overlay : "Elige mesa");
  const face = (c: Card | undefined, i: number) => <button type="button" key={i} onClick={() => correct(i)} disabled={i >= cards.length} className={`aspect-[5/7] min-w-0 ${i === doubt ? "ring-2 ring-warn" : ""}`} aria-label={c === undefined ? "Carta " + (i+1) : "Corregir " + cardLabel(c)}>{c === undefined ? <span className="block size-full rounded-md border border-dashed border-ink/25" /> : <CardFace card={c} />}</button>;
  return (
    <div role="dialog" aria-modal="true" aria-label="Modo en vivo" className="fixed inset-0 z-20 flex h-dvh flex-col gap-2 overflow-hidden bg-felt px-3 pt-[max(0.5rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <header className="flex shrink-0 items-center justify-between gap-2 text-xs text-muted">
        {controls ?? <span className="leading-snug">Modo en vivo. Para practicar o donde se permita ayuda.</span>}
        <button type="button" onClick={onClose} className="min-h-11 shrink-0 rounded-lg px-3 text-sm font-semibold text-ink">Salir</button>
      </header>
      {gate || (!table ? (
        <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-5">
          {(["torneo", "cash"] as const).map((format) => (
            <div key={format} role="group" aria-label={format === "torneo" ? "Torneo" : "Cash"} className="flex flex-col gap-2">
              <h2 className="text-2xl font-bold">{format === "torneo" ? "Torneo" : "Cash"} <span className="text-base font-normal text-muted">ciegas que tienes</span></h2>
              <div className="grid grid-cols-4 gap-2">
                {PREFLOP.filter((t) => t.format === format).map((t) => <button key={t.id} type="button" onClick={() => choose(t.id)} className="min-h-16 rounded-2xl bg-panel text-2xl font-bold tabular-nums">{t.stack}</button>)}
              </div>
            </div>
          ))}
          {error && <p role="alert" className="text-warn">{error}</p>}
        </div>
      ) : (
        <div className="mx-auto flex min-h-0 w-full max-w-md flex-1 flex-col gap-2">
          {cards.length < 2 ? <Seats label="Yo" value={me} onPick={sit} /> : street === 1 && adding ? (
            <>
              <Seats label="Él" value={him} off={me} onPick={(p) => { setHim(p); setLine(""); }} />
              <select aria-label="Antes del flop" value={now?.key ?? ""} disabled={!now} onChange={(e) => setLine(e.target.value)} className="h-11 w-full shrink-0 rounded-lg bg-panel px-3 text-base font-semibold">
                {lines.length ? lines.map((l) => <option key={l.key} value={l.key}>{arrivalText(me, l.line, table.players)}</option>) : <option value="">La tabla no tiene ese cruce: elige a otro</option>}
              </select>
            </>
          ) : (
            <button type="button" onClick={() => reset(2)} aria-label="Cambiar quién juega" className="flex min-h-11 shrink-0 items-center justify-between gap-2 rounded-lg bg-panel px-3 text-left text-sm">
              <span className="truncate"><b>{seatName(me)}</b> contra {seatName(him)}. {now && arrivalText(me, now.line, table.players)}.</span><span className="shrink-0 font-semibold text-accent">Cambiar</span>
            </button>
          )}
          {/* Las cartas se ajustan al ancho: con uno fijo, en una pantalla de 360 las mías se pegaban a las de la mesa. */}
          <div className="grid shrink-0 grid-cols-[1fr_1fr_0.35fr_repeat(5,1fr)] gap-1" data-testid="live-cards">
            {[0, 1].map((i) => face(cards[i], i))}<span aria-hidden />{[2, 3, 4, 5, 6].map((i) => face(cards[i], i))}
          </div>
          {doubt !== null && <p role="alert" className="text-warn">Toca en la baraja la carta {doubt + 1} marcada</p>}
          {adding ? (
            <>
              <div className="flex min-h-12 shrink-0 items-center justify-between gap-2">
                <h2 className="text-2xl font-bold leading-tight">{title}<span className="block text-sm font-normal text-muted">{missing === 1 ? "falta 1" : `faltan ${missing}`}</span></h2>
                {cards.length >= 2 && cards.length < 5 && advice ? (
                  <p className="text-right leading-tight" data-testid="live-preflop"><span className="block text-sm text-muted">{advice.when}</span><b className="text-3xl font-extrabold text-accent">{advice.text}</b>{advice.mixed && <span className="block text-xs text-muted">la tabla mezcla aquí</span>}</p>
                ) : cards.length < 2 && <button type="button" onClick={() => setTable(null)} className="min-h-11 rounded-lg bg-panel px-3 text-sm font-semibold text-accent">{table.format === "torneo" ? "Torneo" : "Cash"}, {table.stack}</button>}
              </div>
              <CardPad used={cards} blocked={street === 1 && !now} onPick={pick}>
                <button type="button" onClick={() => correct(cards.length - 1)} disabled={cards.length <= floor} className="col-span-4 ml-1 rounded-md bg-panel text-sm font-semibold text-muted disabled:opacity-40">Borrar la última</button>
              </CardPad>
            </>
          ) : (
            <Verdict main={main} lines={plan} answer={answer} left={strategy.left} error={error} seat={start?.seat ?? 0} last={cards.length === 7} onNext={next} onAgain={again} />
          )}
        </div>
      ))}
    </div>
  );
}

function Verdict({ main, lines, answer, left, error, seat, last, onNext, onAgain }: {
  main: PlanStep | undefined;
  lines: readonly PlanStep[];
  answer: { data: LiveAnswer; pace: PaceInfo } | null;
  left: number | null;
  error: string | null;
  seat: 0 | 1;
  last: boolean;
  onNext: (c: Closing) => void;
  onAgain: () => void;
}) {
  const strange = answer !== null && answer.data.rarest < ASSUMPTIONS.unknown;
  const again = <button type="button" onClick={onAgain} className="min-h-14 flex-1 rounded-2xl bg-accent text-lg font-bold text-felt">Otra mano</button>;
  if (error) return <div className="flex flex-1 flex-col justify-center gap-4"><p role="alert" className="text-xl text-warn">{error}</p><div className="flex">{again}</div></div>;
  if (!answer) return <p role="status" className="flex flex-1 items-center justify-center text-4xl font-bold text-muted">Pensando…</p>;
  if (!main || strange) return (
    <div className="flex flex-1 flex-col justify-center gap-4">
      <p className="text-5xl font-extrabold text-warn" data-testid="live-verdict">Sin veredicto</p>
      <p className="text-lg text-muted">{strange ? "Esta línea casi no existe en el equilibrio: cualquier respuesta sería inventada." : "La solución no recoge este momento."}</p>
      <div className="flex">{again}</div>
    </div>
  );
  const ev = money(main);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex min-h-0 flex-1 flex-col justify-center" aria-live="polite">
        <p className="text-2xl text-muted">{main.after ? said(main.after) : "Ahora"}</p>
        <p className="text-[clamp(3rem,17vw,5.5rem)] font-extrabold leading-[1.02] tracking-tight" data-testid="live-verdict">{order(main.move, main.toCall)}</p>
        <p className="mt-1 text-3xl font-bold text-accent tabular-nums" data-testid="live-ev">
          {main.move.kind === "fold" && ev !== null ? `Pagar da ${ev} BB` : ev !== null ? `${ev} BB` : <span className="text-lg font-normal text-muted">{answer.pace.failed ? "Sin cifra en este dispositivo" : SHORT[main.doubt ?? "early"]}</span>}
        </p>
        {main.changed ? <p className="text-lg font-semibold text-warn">Cambio lo que dije: con la cuenta completa esto gana más.</p>
          : main.even && <p className="text-lg text-muted">Hay otra jugada que vale lo mismo.</p>}
      </div>
      {lines.length > 0 && (
        <ul className="flex shrink-0 flex-col gap-1.5" data-testid="live-plan">
          {lines.map((s, i) => (
            <li key={i} className="flex items-center justify-between gap-2 rounded-xl bg-panel px-3 py-2">
              <span className="text-lg leading-tight text-muted">{said(s.after!)}</span>
              <span className="text-right text-2xl font-bold leading-tight">{order(s.move, s.toCall)}{money(s) !== null && s.move.kind !== "fold" && <span className="ml-2 text-base font-normal text-accent tabular-nums">{money(s)}</span>}</span>
            </li>
          ))}
        </ul>
      )}
      <PaceNote pace={answer.pace} left={left} />
      {last ? <div className="flex shrink-0">{again}</div> : <Next closings={answer.data.closings} seat={seat} onNext={onNext} onAgain={onAgain} />}
    </div>
  );
}

/** Para seguir a la calle siguiente basta con decir cómo acabó esta. Las más frecuentes, primero. */
function Next({ closings, seat, onNext, onAgain }: { closings: readonly Closing[]; seat: 0 | 1; onNext: (c: Closing) => void; onAgain: () => void }) {
  const [open, setOpen] = useState(false);
  if (!open) return (
    <div className="flex shrink-0 gap-2">
      <button type="button" onClick={onAgain} className="min-h-14 flex-1 rounded-2xl bg-panel text-lg font-bold">Otra mano</button>
      {closings.length > 0 && <button type="button" onClick={() => setOpen(true)} className="min-h-14 flex-[1.4] rounded-2xl bg-accent text-lg font-bold text-felt">Sigue la mano</button>}
    </div>
  );
  return (
    <div className="absolute inset-x-3 bottom-3 z-10 flex flex-col gap-2 rounded-2xl bg-panel p-3 shadow-[0_-8px_32px_rgb(0_0_0/0.6)]" role="group" aria-label="Cómo acabó la calle">
      <p className="text-lg font-bold">¿Cómo acabó esta calle?</p>
      <div className="grid grid-cols-2 gap-2">
        {closings.slice(0, 6).map((c, i) => <button key={i} type="button" onClick={() => onNext(c)} className="min-h-14 rounded-xl bg-felt px-2 text-base font-semibold leading-tight">{closingText(c, seat)}</button>)}
      </div>
      <button type="button" onClick={() => setOpen(false)} className="min-h-11 text-sm text-muted">Volver</button>
    </div>
  );
}
