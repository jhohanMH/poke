"use client";

import { flushSync } from "react-dom";
import { Capacitor } from "@capacitor/core";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { FieldRun } from "./field-run";
import { blindConflict, fieldAsk, type fieldDecision } from "@/strategy/field";
import { customOpen, groupInfo, preflopAdvice, SEATS } from "./tournament";
import { loadPreflop, nearest, PREFLOP, type PreflopId } from "@/gto/preflop-data";
import { seatName, type PreflopTable } from "@/gto/preflop-tables";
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
import type { Blinds } from "@/vision/blinds";
import type { LiveTable } from "@/vision/live-table";
import { Amounts } from "./Amounts";
import { liveMoney, resolveTable, type Corrections } from "./money";
import { barMessage, foldContext, checking, chipsText, chipOrder, correction, order } from "./messages";
import { CardPad } from "./CardPad";

/** Cartas que hay en la mesa al terminar cada paso. */
const STREETS = [["Tus cartas", 2], ["El flop", 5], ["El turn", 6], ["El river", 7]] as const;
const streetOf = (cards: number) => (cards < 2 ? 0 : cards < 5 ? 1 : cards < 6 ? 2 : 3);
const [BUTTON, BIG] = [5, 7];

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

export function Live({ onClose }: { onClose: () => void }) {
  const [table, setTable] = useState<PreflopTable | null>(null);
  const android = Capacitor.getPlatform() === "android";
  const [read, setRead] = useState<LiveTable | null>(null);
  const [fixedData, setFixedData] = useState<Corrections>(() => android ? { amounts: {} } : { me: BUTTON, him: BIG, amounts: {} });
  const [edit, setEdit] = useState<Corrections | null>(null);
  const [level, setLevel] = useState<Blinds>();
  const [manual, setManual] = useState(false);
  const [loading, setLoading] = useState<PreflopId | null>(null);
  const [blindInput, setBlindInput] = useState("");
  const [stackInput, setStackInput] = useState("");
  const pending = useRef<PreflopId | null>(null);
  const data = resolveTable(read, fixedData);
  data.amounts.blind ??= level?.big;
  const chips = /^\d+([.,]\d{1,2})?$/.test(stackInput) ? Number(stackInput.replace(",", ".")) : NaN;
  const enteredDepth = data.amounts.blind && chips > 0 && chips <= Number.MAX_SAFE_INTEGER
    ? chips / data.amounts.blind : undefined;
  const draft = edit && resolveTable(read, edit);
  const me = data.me ?? -1;
  // Antes del flop, la tabla muestra el cruce elegido o el habitual contra la grande.
  const him = data.him ?? (me === BIG ? BUTTON : BIG);
  const [line, setLine] = useState("");
  const [cards, setCards] = useState<Card[]>([]);
  const [closed, setClosed] = useState<Move[][]>([]);
  const [lastAnswer, setAnswer] = useState<{ key: string; data: LiveAnswer; pace: PaceInfo } | null>(null);
  const [error, setError] = useState<{ key: string; message: string } | null>(null);
  const [adding, setAdding] = useState(true);
  const [needsLine, setNeedsLine] = useState(false);
  const [doubt, setDoubt] = useState<number | null>(null);
  const fixed = useRef(new Map<number, Card>());
  const asked = useRef({ id: 0, at: 0, first: 0, key: "" });
  useAwake();
  useBack(onClose);
  const strategy = useStrategy((m: StrategyResponse) => {
    if (m.type === "error" && (m.id === null || m.id === asked.current.id)) return setError({ key: asked.current.key, message: m.message });
    if (m.type !== "live" || m.id !== asked.current.id) return;
    // Se mide desde el toque hasta que llega aquí, no lo que diga el worker.
    const now = performance.now() - asked.current.at;
    if (!m.final) asked.current.first = now;
    flushSync(() => {
      setError(null);
      setAnswer({ key: asked.current.key, data: m.answer, pace: { final: m.final, firstMs: asked.current.first || now, totalMs: now, failed: m.failed } });
    });
  });
  // Que arranque mientras se elige la mesa.
  const { warm } = strategy;
  useEffect(() => warm(), [warm]);

  // Iniciar la carga de recursos locales con el WebView aún visible.
  useEffect(() => {
    if (android) for (const { id } of PREFLOP) void loadPreflop(id).catch(() => {});
  }, [android]);

  const choose = (id: PreflopId, auto = false) => {
    if (!auto) { setManual(true); setStackInput(""); }
    if (pending.current === id) return;
    pending.current = id;
    setLoading(id);
    void loadPreflop(id).then(t => {
      if (pending.current !== id) return;
      // El repintado puede estar suspendido al volver desde la promesa.
      flushSync(() => {
        setTable(t);
        setLoading(null);
        setError(null);
      });
    }, () => {
      if (pending.current !== id) return;
      pending.current = null;
      flushSync(() => {
        setLoading(null);
        setError({ key: "", message: "No se pudo abrir la tabla. Vuelve a intentarlo." });
      });
    });
  };
  const street = streetOf(cards.length + (adding ? 0 : -1));
  const lines = table && me >= 0 && me !== him ? arrivalsFor(table, me, him) : [];
  const now = lines.find((l) => l.key === line) ?? lines[0];
  const start = table && now && startOf(table, { me, him, line: now.key });

  const money = liveMoney(data, start?.seat ?? 0, closed);
  const block = typeof money === "string" ? money
    : read?.needsPut && fixedData.amounts.put === undefined ? "Indica tu apuesta previa"
    : !start ? "Revisa posición y línea"
    : android && !read ? "Esperando captura" : null;
  // No usar la respuesta de otro importe, ni siquiera mientras el worker cancela.
  const waiting = android && (!read?.turn || read.transition || read.setupStack === 0);
  const group = android && read?.multiway && fixedData.rival === undefined && fixedData.him === undefined;
  const summary = group && read && !adding && !needsLine ? groupInfo(cards, data, read.holding) : null;
  const key = group || adding || block || needsLine || edit || waiting ? "" :
    JSON.stringify([cards, table?.format, table?.stack, me, him, now?.key, closed, money]);
  const answer = key && lastAnswer?.key === key ? lastAnswer : null;
  const ask = useEffectEvent((at: number) => {
    if (!key && !asked.current.key) return;
    asked.current = { id: asked.current.id + 1, key, at, first: 0 };
    if (!key || !start || typeof money === "string") {
      strategy.send({ type: "abort" });
      return;
    }
    const { seat, ranges, initiative } = start;
    strategy.send({ type: "live", id: asked.current.id, quick: QUICK, ask: {
      hero: [cards[0], cards[1]], board: cards.slice(2), seat, ranges, initiative, line: closed, ...money,
    } });
  });
  useEffect(() => { ask(performance.now()); }, [key]);

  /** Vuelve a empezar la mano conservando las `keep` primeras cartas. */
  const reset = (keep = 0) => {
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
  const sit = (p: number) => {
    setFixedData({ ...fixedData, me: p, him: android ? undefined : p === BIG ? BUTTON : BIG });
    setLine("");
  };
  const [draw,setDraw] = useState(() => Math.random());
  const again = (changedTable = false) => {
    setLine("");
    if (android) {
      setDraw(Math.random());
      if (changedTable) { setLevel(undefined); setBlindInput(""); }
      setStackInput("");
      setManual(false);
      pending.current = null;
      setLoading(null);
      setTable(null);
    }
    setEdit(null);
    setRead(null);
    const p = (me + BIG) % (BIG + 1);
    setFixedData({
      ...(!android && { me: p, him: p === BIG ? BUTTON : BIG }),
      amounts: !changedTable && fixedData.amounts.blind ? { blind: fixedData.amounts.blind } : {},
    });
    reset();
  };
  const submit = (all: Card[]) => {
    setCards(all);
    if (all.length >= 5) setAdding(false);
  };
  /** Pasa a la calle siguiente: primero cómo se cerró esta y después la carta. */
  const next = (c: Closing) => {
    setNeedsLine(false);
    setAnswer(null);
    setClosed([...closed, c.line]);
    setAdding(true);
  };

  const [main, ...others] = answer?.data.plan ?? [];
  const plan = main ? [...others, ...main.then].slice(0, 3) : [];
  const [title, upTo] = STREETS[street];
  const missing = upTo - cards.length;
  // Las cartas de una calle ya cerrada no se borran desde aquí.
  const floor = street >= 2 ? upTo - 1 : 0;
  const liveRead = read && {
    ...read, amounts:data.amounts,
    blinds:data.amounts.blind && read.blinds
      ? {...read.blinds,big:data.amounts.blind} : read.blinds,
  };
  const request = table && liveRead && cards.length === 2 && doubt === null && !edit
    ? customOpen(liveRead,table) : null;
  const requestKey = request ? JSON.stringify(request) : "";
  const query = useRef({id:0,key:""});
  const [custom,setCustom] = useState<{key:string;table:PreflopTable}>();
  const run = useRef(new FieldRun());
  const [estimate,setEstimate] = useState<{key:string;ms:number;frames:number;result:ReturnType<typeof fieldDecision> | null}>();
  const pre = useStrategy(m => {
    if (m.type !== "preflop" || m.id !== query.current.id) return;
    const result = {key:query.current.key,table:m.table};
    flushSync(() => setCustom(result));
  });
  const solveOpen = useEffectEvent(() => {
    query.current = {id:query.current.id+1,key:requestKey};
    if (request && requestKey !== custom?.key) pre.send({type:"preflop",id:query.current.id,table:request});
  });
  useEffect(() => { solveOpen(); }, [requestKey]);
  const selected = requestKey && custom?.key === requestKey ? custom.table : table;
  const advice = (!android || read) && selected && cards.length === 2 && (now || read?.turn)
    ? preflopAdvice(selected, me, now?.line ?? [], [cards[0], cards[1]], liveRead, android ? draw : undefined) : null;
  const field = android && liveRead && table && !manual && !edit && doubt === null && !advice && !needsLine &&
    (cards.length === 2 || ((group || (read?.priceOnly && fixedData.rival === undefined && fixedData.him === undefined && fixedData.me === undefined)) && !adding)) && (!requestKey || custom?.key === requestKey)
    ? fieldAsk(liveRead,cards) : null;
  const fieldKey = field ? JSON.stringify(field) : "";
  const advance = () => {
    const completed = run.current.advance(field);
    if (completed) flushSync(() => setEstimate(completed));
  };
  const result = field && estimate?.key === fieldKey ? estimate.result : null;
  const estimateText = field && result?.action ? (result.action === "check" ? "Pasar" : result.action === "fold" ? "Retirarse" :
    field.kind === "allin" ? "Igualar all-in" : "Igualar " + chipsText(field.cost)) : null;
  const pick = (card: Card) => {
    fixed.current.set(cards.length, card);
    setNeedsLine(false);
    setDoubt(null);
    submit([...cards, card]);
  };
  const correct = (i: number) => {
    reset(i);
    setClosed(closed.slice(0, Math.max(0, i - 4)));
    setDoubt(i);
  };
  const receive = (slots: Observation, snapshot: LiveTable | null) => {
    if (!slots) return again(snapshot?.changedTable);
    setRead(snapshot);
    if (snapshot?.blinds) {
      const next = snapshot.blinds;
      const changed = level?.big !== next.big || level.small !== next.small || level.ante !== next.ante || level.format !== next.format || level.inferred !== next.inferred;
      if (changed) {
        if (level && fixedData.amounts.blind !== undefined) {
          const amounts = {...fixedData.amounts};
          delete amounts.blind;
          setBlindInput("");
          setFixedData({...fixedData,amounts});
        }
        setLevel(next);
        if (level) {
          setManual(false);
          pending.current = null;
          setLoading(null);
          setTable(null);
        }
      }
      if (!manual && snapshot.setupStack && (!table || changed)) {
        const depth = snapshot.setupStack / (changed && level ? next.big : fixedData.amounts.blind ?? next.big);
        choose(nearest(next.format, depth).id, true);
      }
    }
    // Una corrección manual conserva su valor hasta el final de esta mano.
    const conflict = cards.findIndex((card, i) => !fixed.current.has(i) &&
      (slots[i].uncertain || (slots[i].card !== null && slots[i].card !== card)));
    if (conflict >= 0) {
      correct(conflict);
      return;
    }
    if (!adding) {
      const nextSlot = slots[cards.length];
      const nextCard = nextSlot?.card;
      const automatic = fixedData.rival === undefined && fixedData.me === undefined &&
        fixedData.him === undefined && Object.values(fixedData.amounts).every(v => v === undefined)
        ? snapshot?.closings?.[cards.length] : undefined;
      if (nextCard != null && !nextSlot.uncertain && !cards.includes(nextCard) && !edit &&
          (snapshot?.multiway && fixedData.rival === undefined && fixedData.him === undefined || automatic)) {
        if (automatic) setClosed([...closed, automatic]);
        setCards([...cards, nextCard]);
        setAnswer(null);
        setNeedsLine(false);
        return;
      }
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
    if (all.length > cards.length) submit(all);
  };
  const fix = correction(block, data);
  const previousStreet = cards.length === 5 ? "flop" : "turn";
  const prompt = summary ? null
    : needsLine ? "¿Cómo acabó el " + previousStreet + "?"
    : group && !adding && !read?.holding.length ? "Revisa rivales"
    : group && !adding ? fix ?? "Revisa importes"
    : !adding ? fix
    : me < 0 && !advice ? "Indica tu posición"
    : cards.length === 2 && !advice ? "Revisa posiciones" : null;
  const decision = group ? null
    : adding ? advice?.text ?? null
    : error?.key === key || !answer || !main || answer.data.rarest < ASSUMPTIONS.unknown ? null
    : chipOrder(main.move,data.amounts.blind,data.amounts.call);
  const overlay = barMessage({
    read, configured: !!table, loading: !!loading, manual, blind:data.amounts.blind, pot:data.amounts.pot,
    cards:cards.length, doubt, editing:!!edit, prompt:estimateText ? null : prompt, decision:estimateText ?? decision,
    calculating: !!key && !answer && error?.key !== key,
  });
  const margin = overlay === checking && field && field.cost > 0 && result && !result.action &&
    !read?.transition && !read?.pendingLevel && !edit && doubt === null;
  const output = margin ? `Eq. ${Math.floor(result.low*100)}–${Math.ceil(result.high*100)}% · coste ${Math.round(result.price*100)}%` : estimateText && overlay === estimateText ? overlay + " · aprox." : overlay;
  const waitReason = !read || !read.turn || (overlay !== checking && overlay !== "Pasar disponible") ? "" :
    edit ? "edición" : read.transition ? "transición" : read.pendingLevel ? "cambio de nivel" :
    read.setupStack === 0 ? "sin fichas" : doubt !== null ? "carta dudosa " + doubt :
    cards.length < 2 ? "cartas" : !table ? (loading ? "cargando" : "sin tabla") :
    read.repeat && adding && !field ? "segunda acción sin confirmar" :
    cards.length === 2 && blindConflict(read) ? "ciegas incompatibles" :
    read.fieldPending ? "confirmando bote" :
    field ? (result ? "equidad sin margen" : estimate?.key === fieldKey ? "error de equidad" : "calculando equidad") :
    requestKey && custom?.key !== requestKey ? "calculando apertura" :
    error?.key === key && key ? "error de cálculo" : prompt ?? (group ? "varios rivales" :
    !answer ? (key ? "calculando" : "sin respuesta") : !main ? "sin plan" : "decisión sin confirmar");
  const trace = waitReason && read ? [
    "espera=" + waitReason, "cartas=" + cards.length, "posición=" + (data.me ?? "?"),
    "rivales=" + read.holding.join(""), "pago=" + (read.control ?? data.amounts.call ?? "?"),
    "bote=" + (data.amounts.pot ?? "?"), "fichas=" + (data.amounts.stack ?? read.setupStack ?? "?"),
    "apuestas=" + JSON.stringify(read.bets ?? {}),
    "aportado=" + (read.paid ?? "?"), "cortas=" + (read.short?.join("") ?? ""),
  ].join(" ") : "";
  const config = [
    manual ? "manual" : "auto", "BB=" + (data.amounts.blind ?? "pendiente"),
    table ? "tabla=" + table.id : loading ? "cargando=" + loading :
      error ? "error al cargar" : "stack=" + (read?.setupStack ?? "pendiente"),
    read?.blinds?.inferred ? "nivel=apuestas" : read?.visibleLevel ? "nivel=rótulo" : "",
    read?.inferredPosition ? "posiciónPor=ciegas" : "",
    read?.turn && read.seatTrace ? "asientos=" + read.seatTrace : "",
    read?.skippedBlind ? "sinReparto=" + read.skippedBlind : "",
    trace,
    field && estimate?.key === fieldKey ? "equidadMs=" + estimate.ms + " fotogramasEquidad=" + estimate.frames : "",
    field && result ? "modelo=" + field.kind + " rivales=" + field.opponents + " precio=" + result.price.toFixed(3) +
      " equidad=" + result.low.toFixed(3) + "-" + result.high.toFixed(3) : "",
    read?.turn && read.ring ? "puestos=" + JSON.stringify(read.ring.positions) : "",
  ].filter(Boolean).join(" ");
  const { controls, gate } = useCapture(receive, output, () => setRead(null), !table && !manual, config, !manual && !fixedData.amounts.blind && !edit, advance,
    !manual && !edit && doubt === null && table && !fixedData.amounts.blind ? foldContext(read,cards) : "");
  const face = (c: Card | undefined, i: number) => <button type="button" key={i} onClick={() => correct(i)} disabled={i >= cards.length} className={`aspect-[5/7] min-w-0 ${i === doubt ? "ring-2 ring-warn" : ""}`} aria-label={c === undefined ? "Carta " + (i+1) : "Corregir " + cardLabel(c)}>{c === undefined ? <span className="block size-full rounded-md border border-dashed border-ink/25" /> : <CardFace card={c} />}</button>;
  return (
    <div role="dialog" aria-modal="true" aria-label="Modo en vivo" className="fixed inset-0 z-20 flex h-dvh flex-col gap-2 overflow-hidden bg-felt px-3 pt-[max(0.5rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <header className="flex shrink-0 items-center justify-between gap-2 text-xs text-muted">
        {controls ?? <span className="leading-snug">Modo en vivo. Para practicar o donde se permita ayuda.</span>}
        <button type="button" onClick={onClose} className="min-h-11 shrink-0 rounded-lg px-3 text-sm font-semibold text-ink">Salir</button>
      </header>
      {gate || (!table ? (
        <div className="mx-auto flex min-h-0 w-full max-w-md flex-1 flex-col gap-4 overflow-y-auto py-4">
          {android && <p role="status" className="text-center text-sm text-muted">
            {loading ? "Cargando tabla…" : level ? "Ciegas " + level.small + "/" + level.big + " · Introduce tus fichas o elige tus BB" :
              "Abre una mesa en BCPoker. La barra muestra la jugada sugerida. Si sigue en «Comprobando…», vuelve aquí para revisar los datos. «aprox.» compara pagar o retirarse por equidad estimada, sin calcular futuras apuestas ni premios. La barra no se puede pulsar."}
          </p>}
          {android && <button type="button" className="min-h-11 rounded-xl bg-panel text-accent" onClick={() => {
            setManual(false);
            setBlindInput("");
            setStackInput("");
            setLoading(null);
            pending.current = null;
            const amounts = { ...fixedData.amounts };
            delete amounts.blind;
            setFixedData({...fixedData,amounts});
            setLevel(undefined);
          }}>Volver a detectar ciegas y stack</button>}
          {android && <label className="text-sm">Ciega grande manual
            <input type="text" inputMode="decimal" placeholder={String(level?.big ?? "Auto")} value={blindInput}
              className="ml-3 w-24 rounded-lg bg-panel p-2" onChange={e => {
                setBlindInput(e.target.value);
                const value = Number(e.target.value.replace(",", "."));
                setFixedData({ ...fixedData, amounts:{ ...fixedData.amounts, blind: Number.isFinite(value) && value > 0 ? value : undefined } });
              }} />
          </label>}
          {android && <>
            <label className="text-sm">Mis fichas
              <input type="text" inputMode="decimal" placeholder="Auto" value={stackInput}
                className="ml-3 w-28 rounded-lg bg-panel p-2" onChange={e => setStackInput(e.target.value)} />
            </label>
            <p className="text-sm text-muted">Escribe las fichas sin separador de miles para calcular tus ciegas grandes (BB). También puedes elegir la tabla más cercana. Se aplica a esta mano.</p>
            {stackInput && !enteredDepth && <p role="alert">Revisa las fichas y la ciega grande.</p>}
          </>}
          {(["torneo", "cash"] as const).map((format) => (
            <div key={format} role="group" aria-label={format === "torneo" ? "Torneo" : "Cash"} className="flex flex-col gap-2">
              <h2 className="text-2xl font-bold">{format === "torneo" ? "Torneo" : "Cash"} <span className="text-sm font-normal text-muted">ciegas que tienes (BB)</span></h2>
              {android && enteredDepth && <button type="button"
                className="mb-2 min-h-11 w-full rounded-xl bg-accent font-semibold text-felt"
                onClick={() => choose(nearest(format,enteredDepth).id)}>
                {num(enteredDepth)} BB · Usar tabla de {nearest(format,enteredDepth).stack} BB
              </button>}
              <div className="grid grid-cols-4 gap-2">
                {PREFLOP.filter((t) => t.format === format).map((t) => <button key={t.id} type="button" onClick={() => choose(t.id)} className="min-h-16 rounded-2xl bg-panel text-2xl font-bold tabular-nums">{t.stack}</button>)}
              </div>
            </div>
          ))}
          {error && <p role="alert" className="text-warn">{error.message}</p>}
        </div>
      ) : (
        <div className="mx-auto flex min-h-0 w-full max-w-md flex-1 flex-col gap-2">
          {android && <button className="min-h-8 text-sm text-accent" onClick={() => { setManual(false); pending.current = null; setTable(null); }}>
            {table.format} · {table.stack} BB · {fixedData.amounts.blind ? "BB manual " + fixedData.amounts.blind : level ? level.small + "/" + level.big + (level.ante ? " (" + level.ante + ")" : "") : "Ciegas manuales"} · Cambiar
          </button>}
          {cards.length < 2 ? <Seats label="Yo" value={me} onPick={sit} /> : street === 1 && adding ? (
            <>
              <Seats label="Él" value={me === -1 ? -1 : him} off={me} onPick={(p) => { setFixedData({ ...fixedData, him: p }); setLine(""); }} />
              <select aria-label="Antes del flop" value={now?.key ?? ""} disabled={!now} onChange={(e) => setLine(e.target.value)} className="h-11 w-full shrink-0 rounded-lg bg-panel px-3 text-base font-semibold">
                {lines.length ? lines.map((l) => <option key={l.key} value={l.key}>{arrivalText(me, l.line, table.players)}</option>) : <option value="">La tabla no tiene ese cruce: elige a otro</option>}
              </select>
            </>
          ) : (
            <button type="button" onClick={() => setEdit(fixedData)} aria-label="Cambiar quién juega" className="flex min-h-11 shrink-0 items-center justify-between gap-2 rounded-lg bg-panel px-3 text-left text-sm">
              <span className="truncate"><b>{me < 0 ? "?" : seatName(me)}</b> contra {data.him === undefined ? "?" : seatName(him)}. {now && arrivalText(me, now.line, table.players)}.</span><span className="shrink-0 font-semibold text-accent">Cambiar</span>
            </button>
          )}
          <button className="min-h-9 shrink-0 rounded-lg bg-panel px-2 text-sm font-semibold text-accent" onClick={() => setEdit(fixedData)}>
            {adding ? "Posición manual · Ciega grande · Corregir" :
              `Bote ${data.amounts.pot ?? "—"} · A pagar ${data.amounts.call ?? "—"} · Corregir`}
          </button>
          {edit && draft && <Amounts fixed={edit} read={read} blind={level?.big} focus={!adding && block === "falta bote" ? data.amounts.pot === undefined ? "pot" : "call" : undefined} onChange={setEdit} onClose={() => setEdit(null)}
            onSave={v => {
              if (group && (v.rival !== undefined || v.him !== undefined) && closed.length < cards.length - 5) {
                // Si se elige simular contra un rival, pedir cada ronda que se saltó la vista informativa.
                setCards(cards.slice(0, 5 + closed.length));
                setNeedsLine(true);
              }
              setBlindInput(String(v.amounts.blind ?? ""));
              setFixedData(v);
              setEdit(null);
            }}>
            <Seats label="Yo" value={draft.me ?? -1} onPick={p => setEdit({ ...edit, me: p, him: p === edit.him ? undefined : edit.him })} />
            <Seats label="Él" value={draft.him ?? -1} off={draft.me} onPick={p => setEdit({ ...edit, him: p })} />
            {android && <button className="min-h-10 text-accent" onClick={() => setEdit({ ...edit, me: undefined, him: undefined })}>Detectar posiciones</button>}
          </Amounts>}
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
                  <p className="text-right leading-tight" data-testid="live-preflop"><span className="block text-sm text-muted">{advice.when}</span><b className="text-2xl font-extrabold text-accent">{advice.text}</b>{advice.mixed && <span className="block text-xs text-muted">la tabla mezcla aquí</span>}</p>
                ) : cards.length < 2 && <button type="button" onClick={() => { setManual(false); pending.current = null; setTable(null); }} className="min-h-11 rounded-lg bg-panel px-3 text-sm font-semibold text-accent">{table.format === "torneo" ? "Torneo" : "Cash"}, {table.stack}</button>}
              </div>
              <CardPad used={cards} blocked={street === 1 && !now && me >= 0} onPick={pick}>
                <button type="button" onClick={() => correct(cards.length - 1)} disabled={cards.length <= floor} className="col-span-4 ml-1 rounded-md bg-panel text-sm font-semibold text-muted disabled:opacity-40">Borrar la última</button>
              </CardPad>
            </>
          ) : summary ? (
            <div className="flex min-h-0 flex-1 flex-col justify-center gap-3 overflow-y-auto">
              <p className="text-2xl font-semibold">{waiting ? "Esperando tu turno" : summary}</p>
              <p className="text-muted">Varios rivales llegaron a esta ronda. La barra muestra tu mano y el coste de seguir. Para simular contra uno, elígelo en Corregir.</p>
              <button type="button" className="min-h-14 rounded-xl bg-panel" onClick={() => again()}>Otra mano</button>
            </div>
          ) : block || needsLine || waiting ? (
            <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
              {waiting && !block && !needsLine && <p role="status">Esperando tu turno</p>}
              {block && <button className="min-h-16 rounded-xl bg-panel p-3 text-xl font-bold text-warn" onClick={() => setEdit(fixedData)}>{fix} · Corregir</button>}
              {needsLine && <p className="text-lg">¿Cómo acabó el {previousStreet}? Indica las apuestas de esa ronda.</p>}
              {needsLine && !lastAnswer?.data.closings.length && <ManualClose seat={start?.seat} onNext={next} />}
              <Next closings={lastAnswer?.data.closings ?? []} seat={start?.seat ?? 0} onNext={next} onAgain={again} />
            </div>
          ) : (
            <Verdict main={main} lines={plan} answer={answer} left={strategy.left} error={error?.key === key ? error.message : null} seat={start?.seat ?? 0} last={cards.length === 7} onNext={next} onAgain={again} />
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
        <p className="text-[clamp(2rem,10vw,4.5rem)] font-extrabold leading-[1.02] tracking-tight" data-testid="live-verdict">{order(main.move, main.toCall)}</p>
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
              <span className="text-right text-lg font-bold leading-tight">{order(s.move, s.toCall)}{money(s) !== null && s.move.kind !== "fold" && <span className="ml-2 text-base font-normal text-accent tabular-nums">{money(s)}</span>}</span>
            </li>
          ))}
        </ul>
      )}
      <PaceNote pace={answer.pace} left={left} />
      {last ? <div className="flex shrink-0">{again}</div> : <Next closings={answer.data.closings} seat={seat} onNext={onNext} onAgain={onAgain} />}
    </div>
  );
}

/** Si faltaron datos durante toda la calle, no habrá cierres calculados. */
function ManualClose({ seat, onNext }: { seat?: 0 | 1; onNext: (closing: Closing) => void }) {
  const [amount, setAmount] = useState("");
  const put = /^\d+([.,]\d+)?$/.test(amount) ? Number(amount.replace(",", ".")) : NaN;
  const close = (bettor?: number) => {
    const check: Move = { kind: "check", to: 0, allIn: false };
    const line: Move[] = bettor === undefined ? [check, check] : [
      ...(bettor === 1 ? [check] : []),
      { kind: "bet", to: put, allIn: false }, { kind: "call", to: put, allIn: false },
    ];
    onNext({ line, share: 0, put: bettor === undefined ? 0 : put });
  };
  return <>
    <button className="min-h-11 rounded-lg bg-panel" onClick={() => close()}>Pasamos los dos</button>
    {seat !== undefined && <>
      <input className="h-11 rounded-lg bg-panel px-2" inputMode="decimal" aria-label="Apuesta anterior en BB" placeholder="Apuesta anterior en BB" value={amount} onChange={e => setAmount(e.target.value)} />
      <div className="flex gap-2">
        {[seat, 1-seat].map(p => <button key={p} className="min-h-11 flex-1 rounded-lg bg-panel disabled:opacity-40" disabled={!Number.isFinite(put) || put <= 0} onClick={() => close(p)}>{p === seat ? "Aposté y pagó" : "Apostó y pagué"}</button>)}
      </div>
    </>}
  </>;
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
