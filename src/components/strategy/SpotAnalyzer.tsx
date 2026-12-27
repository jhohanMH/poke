"use client";

import { useRef, useState } from "react";
import { SLOTS, type Card, type SlotId } from "@/shared/cards";
import { closestOption, judged, ledBy, pricedOf, type Judged } from "@/leaks/record";
import { costOfOption } from "@/leaks/second";
import { note } from "@/leaks/store";
import type { Move } from "@/strategy/betting";
import { streetCost, streetState } from "@/strategy/line";
import { QUICK, type Note, type SpotQuery, type StrategyResponse } from "@/strategy/protocol";
import { rangeWeights, type RangeSpec } from "@/strategy/ranges";
import type { Study } from "@/strategy/session";
import type { Beliefs } from "@/strategy/tendencies";
import type { PlayedDecision } from "@/vision/decisions";
import { num } from "@/strategy/voice";
import { startFrom } from "../preflop/arrival";
import { ArrivalPicker, FIRST_CHOICE } from "../preflop/ArrivalPicker";
import { CardPicker } from "../CardPicker";
import { CardSlot } from "../CardSlot";
import { PaceNote, type PaceInfo } from "./PaceNote";
import { Reasoning } from "./Reasoning";
import { RivalProfile } from "./RivalProfile";
import { useStrategy } from "./useStrategy";
import { Segments, Working } from "./Working";

export interface SpotDraft {
  cards: Record<SlotId, Card | null>;
  seat: 0 | 1;
  pot: number;
  stack: number;
  unit: string;
  ranges: readonly [RangeSpec, RangeSpec];
  /** Calle en la que valen el bote, el stack y los rangos: 3 flop, 4 turn, 5 river. */
  from: 3 | 4 | 5;
  /** Quien apostó por última vez antes de esa calle. */
  initiative: 0 | 1 | null;
  /** Acciones por calle desde `from`. */
  line: Move[][];
  notes: { folds: [number, number]; bluffs: [number, number] };
  tournament: { on: boolean; stacks: string; prizes: string };
  /** De dónde salió, si no la escribió el usuario, y lo que se jugó de verdad. */
  source?: string;
  played?: Move;
  /** La mano contada hasta ahí, para el registro. */
  told?: string;
  /** Con qué nombre y fecha se anota en las fugas. */
  record?: Pick<Judged, "id" | "at">;
}

const NAMES: Record<SlotId, string> = { hero1: "Tu carta 1", hero2: "Tu carta 2", flop1: "Flop 1", flop2: "Flop 2", flop3: "Flop 3", turn: "Turn", river: "River" };
const STREETS = ["Flop", "Turn", "River"];
const streetName = (d: SpotDraft, s: number) => STREETS[d.from - 3 + s];
const band = (from: number, to: number): RangeSpec => ({ kind: "band", from, to });
export const EMPTY_DRAFT: SpotDraft = {
  cards: Object.fromEntries(SLOTS.map((s) => [s, null])) as SpotDraft["cards"],
  seat: 1, pot: 6, stack: 97, unit: "BB", ranges: [band(0.06, 0.45), band(0, 0.42)], initiative: 1, from: 3, line: [[]],
  notes: { folds: [0, 0], bluffs: [0, 0] }, tournament: { on: false, stacks: "", prizes: "" },
};

/** Con una apuesta de dos tercios: abandonos que la harían gratis y parte de faroles que deja indiferente a quien paga. */
const REFERENCE = { folds: 0.4, bluffs: 0.29 };
/** Reglas de la grabación: la decisión vista en el video, convertida en borrador editable. */
export function draftFrom(d: PlayedDecision, cards: SpotDraft["cards"]): SpotDraft {
  const [fold] = d.notes;
  const from = d.ranges[0].kind === "table" ? `los rangos salen de mis tablas preflop (${d.ranges.map((r) => (r.kind === "table" ? r.name : "")).join(" y ")})` : "los rangos son una suposición mía: revísalos abajo";
  return {
    ...EMPTY_DRAFT, cards, seat: d.seat, pot: d.pot, stack: d.stack, unit: "BB", ranges: d.ranges, initiative: d.initiative, from: d.from, line: d.line, played: d.played, told: d.told,
    notes: { folds: fold ? [fold.times, fold.chances] : [0, 0], bluffs: [0, 0] },
    source: `Del video, en ciegas grandes (1 BB = ${num(d.blind)}). ${d.story}. La línea es la que se jugó; ${from}.${fold ? ` En manos anteriores, ese asiento se retiró ${fold.times} de ${fold.chances} veces ante una apuesta. Si ha cambiado el jugador, bórralo.` : ""}`,
  };
}
const numbers = (text: string) => text.split(/[\s;/]+|,(?=\s)/).filter(Boolean).map((t) => Number(t.replace(",", ".")));

/** Fichas y bote al empezar cada calle. */
function amounts(d: SpotDraft, street: number) {
  let { pot, stack } = d;
  for (const moves of d.line.slice(0, street)) {
    const put = streetCost(moves, stack);
    pot += 2 * put;
    stack -= put;
  }
  return { pot, stack };
}

/** La consulta lista para analizar, o lo que falta por completar. */
export function toQuery(d: SpotDraft): SpotQuery | string {
  const [h1, h2, ...common] = SLOTS.map((s) => d.cards[s]);
  if (h1 === null || h2 === null) return "Elige tus dos cartas.";
  const board = common.filter((c): c is Card => c !== null);
  if (board.length < 3 || common.slice(0, board.length).some((c) => c === null)) return "Completa el flop, y después turn y river en orden.";
  if (board.length < d.from) return `Falta la carta del ${STREETS[d.from - 3].toLowerCase()}.`;
  if (!(d.pot > 0) || !(d.stack > 0)) return `Indica el bote y el stack al empezar el ${STREETS[d.from - 3].toLowerCase()}.`;
  if (d.line.length !== board.length - d.from + 1) return "Escribe lo que pasó en cada calle.";
  for (let s = 0; s < d.line.length; s++) {
    const { stack } = amounts(d, s);
    const state = streetState(d.line[s], stack);
    const last = s === d.line.length - 1;
    if (!last && state.player !== null) return `Falta cerrar el ${streetName(d, s).toLowerCase()}.`;
    if (!last && (state.folded !== null || state.allIn)) return `La mano terminó en el ${streetName(d, s).toLowerCase()}.`;
    if (last && state.player !== d.seat) return state.player === null ? "En la última calle tiene que tocarte a ti." : "Falta lo que hizo él antes de tu turno.";
  }
  try {
    d.ranges.forEach(rangeWeights);
  } catch (e) {
    return e instanceof Error ? e.message : "Revisa los rangos.";
  }
  let tournament: SpotQuery["tournament"];
  if (d.tournament.on) {
    const [stacks, prizes] = [numbers(d.tournament.stacks), numbers(d.tournament.prizes)];
    if (stacks.length < 2 || stacks.length > 10 || !prizes.length || [...stacks, ...prizes].some((x) => !(x >= 0))) return "Para contar los premios escribe tu stack, el del rival, los demás y los premios.";
    if (Math.min(stacks[0], stacks[1]) < d.stack - 0.01) return "El stack efectivo no puede superar al tuyo ni al del rival.";
    tournament = { stacks, prizes };
  }
  const notes: Note[] = [];
  const add = (key: Note["key"], [times, chances]: [number, number], reference: number) => {
    if (chances > 0) notes.push({ key, times: Math.min(times, chances), chances, reference });
  };
  add("fold", d.notes.folds, REFERENCE.folds);
  add("bluff", d.notes.bluffs, REFERENCE.bluffs);
  return { hero: [h1, h2], board, seat: d.seat, from: d.from, ranges: d.ranges, pot: d.pot, stack: d.stack, initiative: d.initiative, line: d.line, notes, tournament, unit: d.unit };
}

const input = "h-11 w-full min-w-0 rounded-lg bg-felt px-3 text-base text-ink tabular-nums";

function NumberField({ label, value, onChange, max = Infinity }: { label: string; value: number; onChange: (n: number) => void; max?: number }) {
  const [text, setText] = useState(String(value));
  const parse = (t: string) => Number(t.replace(",", "."));
  const shown = parse(text) === value ? text : String(value);
  return (
    <label className="flex flex-col gap-1 text-sm text-muted">
      {label}
      <input inputMode="decimal" value={shown} onFocus={(e) => e.target.select()} className={input} onChange={(e) => {
        const n = parse(e.target.value || "0");
        if (!(n >= 0 && n <= max)) return;
        setText(e.target.value);
        onChange(n);
      }} />
    </label>
  );
}

function RangeField({ label, value, onChange }: { label: string; value: RangeSpec; onChange: (r: RangeSpec) => void }) {
  let problem: string | null = null;
  try { rangeWeights(value); } catch { problem = "Rango no válido"; }
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 flex w-full items-center justify-between text-sm font-semibold">{label}
        <button type="button" className="min-h-9 px-2 text-xs font-normal text-accent" onClick={() => onChange(value.kind === "band" ? { kind: "text", text: "22+,A2s+,KTo+,QTs+" } : band(0.05, 0.4))}>{value.kind === "band" ? "Escribir manos" : "Usar porcentajes"}</button>
      </legend>
      {value.kind === "band" ? (
        <div className="grid grid-cols-2 gap-2">
          <NumberField label="Quita el mejor %" value={Math.round(value.from * 100)} max={99} onChange={(n) => onChange({ ...value, from: n / 100 })} />
          <NumberField label="Llega hasta el %" value={Math.round(value.to * 100)} max={100} onChange={(n) => onChange({ ...value, to: n / 100 })} />
        </div>
      ) : value.kind === "table" ? <p className="rounded-lg bg-felt px-3 py-2.5 text-sm">{value.name}</p>
      : <input aria-label={label} value={value.text} onChange={(e) => onChange({ kind: "text", text: e.target.value })} autoCapitalize="off" autoCorrect="off" spellCheck={false} className={input} />}
      {problem && <span role="alert" className="text-sm text-warn">{problem}</span>}
    </fieldset>
  );
}

const said = (m: Move, mine: boolean, toCall: number) => {
  const who = mine ? "Tú" : "Él";
  return m.kind === "check" ? `${who} ${mine ? "pasas" : "pasa"}` : m.kind === "call" ? `${who} ${mine ? "pagas" : "paga"} ${num(toCall)}`
    : m.kind === "bet" ? `${who} ${mine ? "apuestas" : "apuesta"} ${num(m.to)}` : m.kind === "raise" ? `${who} ${mine ? "subes" : "sube"} a ${num(m.to)}` : `${who} ${mine ? "te retiras" : "se retira"}`;
};

function StreetLine({ name, moves, seat, pot, stack, last, onChange }: {
  name: string; moves: Move[]; seat: 0 | 1; pot: number; stack: number; last: boolean; onChange: (m: Move[]) => void;
}) {
  const [size, setSize] = useState("");
  const state = streetState(moves, stack);
  const mine = state.player === seat;
  const high = Math.max(...state.invested);
  const typed = Number(size.replace(",", "."));
  const valid = typed > high && typed <= stack + 1e-9;
  const add = (kind: Move["kind"], to: number) => {
    onChange([...moves, { kind, to, allIn: to >= stack - 1e-9 }]);
    setSize("");
  };
  const now = pot + state.invested[0] + state.invested[1];
  const texts = moves.map((m, i) => said(m, i % 2 === seat, streetState(moves.slice(0, i), stack).toCall));
  const action = "min-h-11 rounded-lg bg-felt px-2 text-sm";
  return (
    <fieldset className="flex flex-col gap-2 border-t border-ink/10 pt-3 first:border-0 first:pt-0">
      <legend className="float-left w-full text-sm font-semibold">{name}<span className="ml-2 text-xs font-normal text-muted tabular-nums">Bote {num(now)}</span></legend>
      {texts.length > 0 && (
        <p className="flex items-center justify-between gap-2 text-sm">{texts.join(" · ")}<button type="button" onClick={() => onChange(moves.slice(0, -1))} className="min-h-9 shrink-0 px-2 text-xs text-accent">Deshacer</button></p>
      )}
      {state.player !== null && (
        <>
          <p className={`text-xs ${mine && last ? "text-accent" : "text-muted"}`}>{!mine ? "¿Qué hizo él?" : last ? "Te toca decidir. Si ya actuaste, añádelo:" : "¿Qué hiciste tú?"}</p>
          <div className="grid grid-cols-[1fr_1fr_1.4fr] gap-2">
            {state.toCall > 0
              ? <><button type="button" className={action} onClick={() => add("fold", state.invested[state.player!])}>{mine ? "Retirarme" : "Se retira"}</button><button type="button" className={action} onClick={() => add("call", high)}>{mine ? "Pagar" : "Paga"} {num(state.toCall)}</button></>
              : <button type="button" className={action} onClick={() => add("check", 0)}>{mine ? "Pasar" : "Pasa"}</button>}
            {high < stack && (
              <div className={`flex gap-1 ${state.toCall > 0 ? "" : "col-span-2"}`}>
                <input inputMode="decimal" aria-label={`${name}: ${state.toCall > 0 ? "sube a" : "apuesta"}`} placeholder={num(state.toCall > 0 ? 3 * high : 0.66 * now)} value={size} onChange={(e) => setSize(e.target.value)} className="h-11 w-full min-w-0 rounded-lg bg-felt px-2 text-base tabular-nums" />
                <button type="button" disabled={!valid} className={`${action} shrink-0 disabled:opacity-40`} onClick={() => add(state.toCall > 0 ? "raise" : "bet", Math.min(stack, typed))}>{state.toCall > 0 ? "Sube a" : "Apuesta"}</button>
              </div>
            )}
          </div>
        </>
      )}
    </fieldset>
  );
}

export function SpotAnalyzer({ draft, onChange }: { draft: SpotDraft; onChange: (d: SpotDraft) => void }) {
  const [active, setActive] = useState<SlotId | null>(null);
  const [arrival, setArrival] = useState(FIRST_CHOICE);
  const [result, setResult] = useState<{ draft: SpotDraft; study: Study; beliefs: Beliefs; pace: PaceInfo } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const asked = useRef<{ id: number; draft: SpotDraft }>({ id: 0, draft });
  const strategy = useStrategy((m: StrategyResponse) => {
    if (m.type !== "spot" && m.type !== "error") return;
    if (m.id !== null && m.id !== asked.current.id) return;
    setBusy(m.type === "spot" && !m.final);
    if (m.type === "error") return setError(m.message);
    const { played, record, told = "", cards: shown, initiative, seat } = asked.current.draft;
    const chosen = played ? closestOption(m.study.analysis.options, played) : null;
    if (m.final && record && played && chosen !== null) {
      const [a, b, ...board] = SLOTS.map((s) => shown[s]).filter((c): c is Card => c !== null);
      note(judged(m.study.analysis, chosen, { ...record, source: "video", hand: [a, b], board, initiative: ledBy(m.study.analysis, seat, initiative), real: { played, story: told } }));
    }
    // La primera respuesta manda en el tiempo: la segunda solo añade las cifras.
    setResult((old) => {
      const early = m.final && old && !old.pace.final ? old : null;
      const { options, verdict } = m.study.analysis;
      const said = early && options.findIndex(({ move }) => move.kind === early.study.analysis.options[early.study.analysis.verdict.base].move.kind && Math.abs(move.to - early.study.analysis.options[early.study.analysis.verdict.base].move.to) < 0.01);
      const changed = said !== null && said >= 0 && options[verdict.base].raw - options[said].raw > m.study.analysis.margin;
      return { draft: asked.current.draft, study: m.study, beliefs: m.beliefs, pace: { final: m.final, firstMs: early?.pace.firstMs ?? m.elapsedMs, totalMs: m.elapsedMs, changed, failed: m.failed } };
    });
  });
  const { cards, line, ranges, notes, tournament } = draft;
  const set = (patch: Partial<SpotDraft>) => {
    setError(null);
    // Si cambia la línea, lo que se jugó en el video ya no corresponde a esta decisión.
    const played = patch.line || patch.cards ? undefined : draft.played;
    onChange({ ...draft, ...patch, played, record: played && draft.record });
  };
  const query = toQuery(draft);
  const board = SLOTS.slice(2).filter((s) => cards[s] !== null).length;
  const pick = (card: Card | null) => {
    if (!active) return;
    strategy.warm();
    const next = { ...cards, [active]: card };
    const shown = SLOTS.slice(2).filter((s) => next[s] !== null).length;
    // Cada carta común nueva abre su calle; quitarla borra lo que se escribió en ella.
    const streets = Math.max(1, shown - draft.from + 1);
    set({ cards: next, line: Array.from({ length: streets }, (_, i) => line[i] ?? []) });
    const after = SLOTS[SLOTS.indexOf(active) + 1];
    setActive(card !== null && after && cards[after] === null && after !== "turn" && after !== "river" ? after : null);
  };
  const analyse = () => {
    if (typeof query === "string") return;
    asked.current = { id: asked.current.id + 1, draft };
    setBusy(true);
    setResult(null);
    setError(null);
    strategy.send({ type: "spot", id: asked.current.id, spot: query, quick: QUICK });
  };
  const slot = (id: SlotId) => <CardSlot key={id} name={NAMES[id]} card={cards[id]} active={active === id} onSelect={() => setActive(id)} />;
  const lines = result?.study.analysis.options ?? [];
  const played = (draft.played && closestOption(lines, draft.played)) ?? undefined;
  const cost = result && played !== undefined ? costOfOption(pricedOf(result.study.analysis), played) : null;
  const count = (label: string, of: string, value: [number, number], change: (v: [number, number]) => void) => (
    <div className="grid grid-cols-2 gap-2">
      <NumberField label={label} value={value[0]} max={value[1] || 999} onChange={(n) => change([Math.round(n), Math.max(value[1], Math.round(n))])} />
      <NumberField label={of} value={value[1]} max={999} onChange={(n) => change([Math.min(value[0], Math.round(n)), Math.round(n)])} />
    </div>
  );
  return (
    <div className={`flex flex-col gap-4 ${active ? "pb-72" : ""}`}>
      {draft.source && <p className="rounded-2xl border border-amber-300/30 bg-panel p-4 text-sm leading-relaxed">{draft.source}</p>}
      <section aria-label="Cartas de la jugada" className="flex flex-col gap-3">
        <div className="mx-auto grid w-2/5 grid-cols-2 gap-2">{SLOTS.slice(0, 2).map(slot)}</div>
        <div className="grid grid-cols-5 gap-2">{SLOTS.slice(2).map(slot)}</div>
      </section>
      <section aria-label="Cómo empezó" className="flex flex-col gap-3 rounded-2xl bg-panel p-4">
        <details>
          <summary className="min-h-11 py-2.5 text-sm font-semibold text-accent">Rellenar desde las tablas preflop</summary>
          <div className="flex flex-col gap-3 pt-1">
            <ArrivalPicker value={arrival} onChange={setArrival} />
            <button type="button" className="min-h-11 rounded-xl bg-felt px-3 text-sm font-semibold text-accent" onClick={async () => {
              const start = await startFrom(arrival).catch(() => null);
              if (!start) return setError("Esa tabla no tiene ese cruce.");
              const { seat, pot, stack, initiative, ranges: r } = start;
              set({ seat, pot, stack, initiative, ranges: r, unit: "BB", from: 3, source: undefined, line: Array.from({ length: Math.max(1, board - 2) }, () => []) });
            }}>Usar estos rangos, bote y stack</button>
          </div>
        </details>
        <label className="flex flex-col gap-1 text-sm text-muted">{draft.from === 3 ? "Quién subió antes del flop" : "Quién apostó por última vez antes"}
          <select className={input} value={draft.initiative === null ? "" : draft.initiative === draft.seat ? "me" : "him"} onChange={(e) => set({ initiative: e.target.value === "" ? null : e.target.value === "me" ? draft.seat : ((1 - draft.seat) as 0 | 1) })}>
            <option value="me">Yo</option><option value="him">Él</option><option value="">Nadie, o no lo sé</option>
          </select>
        </label>
        <Segments label="Orden" value={String(draft.seat) as "0" | "1"} options={[["0", "Hablo primero"], ["1", "Hablo después"]]} onChange={(v) => set({ seat: Number(v) as 0 | 1, initiative: draft.initiative === null ? null : draft.initiative === draft.seat ? (Number(v) as 0 | 1) : ((1 - Number(v)) as 0 | 1), line: line.map(() => []) })} />
        <div className="grid grid-cols-3 gap-2">
          <NumberField label={`Bote en el ${STREETS[draft.from - 3].toLowerCase()}`} value={draft.pot} onChange={(pot) => set({ pot })} />
          <NumberField label="Stack efectivo" value={draft.stack} onChange={(stack) => set({ stack, line: line.map(() => []) })} />
          <label className="flex flex-col gap-1 text-sm text-muted">Unidad
            <select className={input} value={draft.unit} onChange={(e) => set({ unit: e.target.value })}><option value="BB">BB</option><option value="fichas">fichas</option></select>
          </label>
        </div>
        <label className="flex flex-col gap-1 text-sm text-muted">Contar desde
          <select className={input} value={draft.from} onChange={(e) => {
            const from = Number(e.target.value) as SpotDraft["from"];
            set({ from, line: Array.from({ length: Math.max(1, board - from + 1) }, () => []) });
          }}>{STREETS.map((n, i) => <option key={n} value={i + 3}>{i ? `El ${n.toLowerCase()}: no sé qué pasó antes` : "El flop"}</option>)}</select>
        </label>
      </section>
      {board >= draft.from && (
        <section aria-label="La línea" className="flex flex-col gap-3 rounded-2xl bg-panel p-4">
          {line.map((moves, s) => {
            let at: { pot: number; stack: number };
            try { at = amounts(draft, s); } catch { return null; }
            const before = s === 0 || line.slice(0, s).every((m, i) => { const x = streetState(m, amounts(draft, i).stack); return x.player === null && x.folded === null && !x.allIn; });
            return before ? <StreetLine key={s} name={streetName(draft, s)} moves={moves} seat={draft.seat} pot={at.pot} stack={at.stack} last={s === line.length - 1}
              onChange={(m) => set({ line: line.map((l, i) => (i === s ? m : i > s ? [] : l)) })} /> : null;
          })}
        </section>
      )}
      <details className="rounded-2xl bg-panel p-4">
        <summary className="-my-1 min-h-11 py-2.5 text-sm font-semibold">Rangos supuestos al llegar al flop</summary>
        <div className="flex flex-col gap-4 pt-2">
          <RangeField label="Él" value={ranges[1 - draft.seat]} onChange={(r) => set({ ranges: draft.seat === 1 ? [r, ranges[1]] : [ranges[0], r] })} />
          <RangeField label="Tú, visto por él" value={ranges[draft.seat]} onChange={(r) => set({ ranges: draft.seat === 0 ? [r, ranges[1]] : [ranges[0], r] })} />
          <p className="text-xs leading-relaxed text-muted">Los porcentajes ordenan las 169 manos por su equity contra una mano cualquiera. «Quita el mejor 6 %» describe a quien habría resubido con eso. Son tu suposición: cámbiala y mira si cambia la jugada. Con las tablas preflop salen de cada puesto y cada stack.</p>
        </div>
      </details>
      <details className="rounded-2xl bg-panel p-4">
        <summary className="-my-1 min-h-11 py-2.5 text-sm font-semibold">Lo que le has visto hacer</summary>
        <div className="flex flex-col gap-3 pt-2">
          {count("Se retiró", "de estas apuestas", notes.folds, (folds) => set({ notes: { ...notes, folds } }))}
          {count("Enseñó farol", "de estas apuestas", notes.bluffs, (bluffs) => set({ notes: { ...notes, bluffs } }))}
          <p className="text-xs leading-relaxed text-muted">Se compara con lo que dicta la aritmética ante dos tercios de bote: 40 % de abandonos y 29 % de faroles. Con pocas veces, la lectura pesa poco.</p>
        </div>
      </details>
      <details className="rounded-2xl bg-panel p-4" open={tournament.on || undefined}>
        <summary className="-my-1 min-h-11 py-2.5 text-sm font-semibold">Torneo con premios (ICM)</summary>
        <div className="flex flex-col gap-3 pt-2">
          <label className="flex min-h-11 items-center justify-between text-sm">Contar los premios<input type="checkbox" className="size-6 accent-accent" checked={tournament.on} onChange={(e) => set({ tournament: { ...tournament, on: e.target.checked } })} /></label>
          {tournament.on && <>
            <label className="flex flex-col gap-1 text-sm text-muted">Fichas al empezar el flop: tú, él y los demás<input inputMode="decimal" placeholder="97 97 40 12" className={input} value={tournament.stacks} onChange={(e) => set({ tournament: { ...tournament, stacks: e.target.value } })} /></label>
            <label className="flex flex-col gap-1 text-sm text-muted">Premios por repartir, del primero al último<input inputMode="decimal" placeholder="50 30 20" className={input} value={tournament.prizes} onChange={(e) => set({ tournament: { ...tournament, prizes: e.target.value } })} /></label>
          </>}
        </div>
      </details>
      {typeof query === "string" && <p className="text-sm text-muted" data-testid="missing">{query}</p>}
      {error && <p role="alert" className="text-warn">{error}</p>}
      {busy ? (
        <>
          <Working step={strategy.step} />
          <button type="button" className="min-h-11 text-sm text-muted" onClick={() => { strategy.send({ type: "abort" }); setBusy(false); }}>{result ? "Dejar de calcular la cifra" : "Cancelar"}</button>
        </>
      ) : (
        <button type="button" disabled={typeof query === "string"} onClick={analyse} className="min-h-12 rounded-xl bg-accent px-3 font-semibold text-felt disabled:bg-muted">Pensar la jugada</button>
      )}
      {result && result.draft === draft && (
        <>
          {played !== undefined && (
            <p role="status" data-testid="versus" className={`font-semibold ${cost === null ? "text-muted" : cost.kind === "error" ? "text-warn" : "text-accent"}`}>{cost === null ? "Lo que hiciste en el video queda sin comparar: falta una cifra fiable." : cost.kind === "error" ? `En el video elegiste otra cosa: cuesta ${num(cost.lost)} ${draft.unit} de media con estos supuestos.` : cost.kind === "option" ? "En el video jugaste una segunda opción válida." : "En el video hiciste esto o algo equivalente."}</p>
          )}
          <PaceNote pace={result.pace} left={strategy.left} />
          <Reasoning study={result.study} unit={draft.unit} chosen={played} />
          {result.beliefs.seen.length > 0 && <RivalProfile beliefs={result.beliefs} />}
        </>
      )}
      {active && (
        <CardPicker key={active} used={SLOTS.filter((s) => s !== active).map((s) => cards[s]).filter((c): c is Card => c !== null)} onPick={pick} onClear={() => pick(null)} onClose={() => setActive(null)} />
      )}
    </div>
  );
}
