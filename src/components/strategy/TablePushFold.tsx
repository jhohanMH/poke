"use client";

import { useState } from "react";
import { CLASS_NAMES, expandClasses, handClass } from "@/gto/hand-index";
import { playedShare, type TableInput, type TableSolution } from "@/gto/table-push-fold";
import type { Card } from "@/shared/cards";
import type { StrategyResponse } from "@/strategy/protocol";
import { pct } from "@/strategy/voice";
import { CardPicker } from "../CardPicker";
import { CardSlot } from "../CardSlot";
import { RangeGrid } from "./RangeGrid";
import { useStrategy } from "./useStrategy";
import { Working } from "./Working";

const EARLY = ["UTG", "UTG+1", "UTG+2", "LJ", "HJ", "CO"];
/** Nombre de cada puesto por orden de actuación; el último es la ciega grande. */
const seatName = (i: number, n: number) => (i === n - 1 ? "Ciega grande" : i === n - 2 ? "Ciega pequeña" : i === n - 3 ? "Botón" : EARLY[EARLY.length - (n - 3 - i)]);
const parse = (t: string) => Number(t.replace(",", "."));
const input = "h-11 w-full min-w-0 rounded-lg bg-felt px-3 text-base text-ink tabular-nums";

export function TablePushFold() {
  const [stacks, setStacks] = useState<string[]>(Array<string>(6).fill("10"));
  const [ante, setAnte] = useState("0,1");
  const [prizes, setPrizes] = useState("");
  const [me, setMe] = useState(3);
  const [cards, setCards] = useState<(Card | null)[]>([null, null]);
  const [active, setActive] = useState<0 | 1 | null>(null);
  const [answer, setAnswer] = useState<{ table: TableInput; solution: TableSolution } | null>(null);
  const [asked, setAsked] = useState<TableInput | null>(null);
  const [error, setError] = useState<string | null>(null);
  const strategy = useStrategy((m: StrategyResponse) => {
    if (m.type === "error") setError(m.message);
    if (m.type === "table" && asked) setAnswer({ table: asked, solution: m.solution });
    if (m.type === "error" || m.type === "table") setAsked(null);
  });
  const n = stacks.length;
  const seat = Math.min(me, n - 1);
  const values = stacks.map(parse);
  const money = prizes.split(/[\s;]+/).filter(Boolean).map(parse);
  const problem = values.some((x) => !(x > 0)) || !(parse(ante || "0") >= 0) ? "Revisa los stacks y el ante."
    : money.some((x) => !(x >= 0)) ? "Escribe los premios separados por espacios." : null;
  const change = (update: () => void) => {
    update();
    setAnswer(null);
    setError(null);
    if (asked) {
      strategy.cancel();
      setAsked(null);
    }
  };
  const solve = () => {
    const table: TableInput = { stacks: values, ante: parse(ante || "0"), prizes: money.length ? money : undefined };
    setAsked(table);
    strategy.send({ type: "table", id: 1, table });
  };
  const [a, b] = cards;
  const mine = a !== null && b !== null ? handClass(a, b) : null;
  const say = (p: Float64Array) => (mine === null ? null : p[mine] > 0.95 ? "sí" : p[mine] < 0.05 ? "no" : `a veces (${pct(p[mine])})`);
  const push = answer?.solution.push[seat] ?? null;
  return (
    <section className={`flex flex-col gap-4 ${active !== null ? "pb-72" : ""}`}>
      <div className="flex flex-col gap-3 rounded-2xl bg-panel p-4">
        <h2 className="text-lg font-semibold">All-in o fold con toda la mesa</h2>
        <p className="text-sm leading-relaxed text-muted">El primero que entra va all-in y otro puede pagar. No hay limps, subidas menores ni botes de tres. Se resuelve en tu dispositivo con estos stacks y, si los escribes, con estos premios.</p>
        <div className="grid grid-cols-3 gap-2">
          <label className="flex flex-col gap-1 text-sm text-muted">Jugadores
            <select className={input} value={n} onChange={(e) => change(() => setStacks(Array.from({ length: Number(e.target.value) }, (_, i) => stacks[i] ?? stacks[0])))}>{[2, 3, 4, 5, 6, 7, 8, 9].map((k) => <option key={k}>{k}</option>)}</select>
          </label>
          <label className="flex flex-col gap-1 text-sm text-muted">Todos con<input inputMode="decimal" className={input} value={stacks.every((s) => s === stacks[0]) ? stacks[0] : ""} placeholder="varios" onChange={(e) => change(() => setStacks(stacks.map(() => e.target.value)))} /></label>
          <label className="flex flex-col gap-1 text-sm text-muted">Ante<input inputMode="decimal" className={input} value={ante} onChange={(e) => change(() => setAnte(e.target.value))} /></label>
        </div>
        <details>
          <summary className="min-h-11 py-2.5 text-sm text-accent">Stacks distintos y premios</summary>
          <div className="grid grid-cols-3 gap-2">
            {stacks.map((s, i) => <label key={i} className="flex flex-col gap-1 text-xs text-muted">{seatName(i, n)}<input inputMode="decimal" className={input} value={s} onChange={(e) => change(() => setStacks(stacks.map((x, j) => (j === i ? e.target.value : x))))} /></label>)}
          </div>
          <label className="mt-3 flex flex-col gap-1 text-sm text-muted">Premios por repartir, del primero al último<input inputMode="decimal" className={input} placeholder="50 30 20" value={prizes} onChange={(e) => change(() => setPrizes(e.target.value))} /></label>
        </details>
        <p className="text-xs text-muted">Todo en ciegas grandes.</p>
      </div>
      <div className="flex items-end gap-3 rounded-2xl bg-panel p-4">
        <label className="flex flex-1 flex-col gap-1 text-sm text-muted">Tu puesto
          <select className={input} value={seat} onChange={(e) => setMe(Number(e.target.value))}>{stacks.map((_, i) => <option key={i} value={i}>{seatName(i, n)}</option>)}</select>
        </label>
        <div className="grid w-28 grid-cols-2 gap-2">
          {([0, 1] as const).map((i) => <CardSlot key={i} name={i ? "Carta 2" : "Carta 1"} card={cards[i]} active={active === i} onSelect={() => setActive(i)} />)}
        </div>
      </div>
      {problem && <p role="alert" className="text-warn">{problem}</p>}
      {error && <p role="alert" className="text-warn">{error}</p>}
      {asked ? <Working step={null} /> : !answer && <button type="button" disabled={problem !== null} onClick={solve} className="min-h-12 rounded-xl bg-accent font-semibold text-felt disabled:bg-muted">Resolver la mesa</button>}
      {answer && (
        <div className="flex flex-col gap-3 rounded-2xl bg-panel p-4" data-testid="table-solution">
          {push ? <>
            <h3 className="font-semibold">Si nadie ha entrado, all-in con el {pct(playedShare(push))}</h3>
            {mine !== null && <p className="text-[15px]">{CLASS_NAMES[mine].replaceAll("T", "10")}: <b className="text-accent">{say(push)}</b>.</p>}
            <RangeGrid weights={expandClasses(push)} name="All-in si nadie ha entrado" />
          </> : <h3 className="font-semibold">Eres la ciega grande: solo decides si pagas</h3>}
          {seat > 0 && <>
            <h3 className="mt-1 text-sm font-semibold">Para pagar un all-in</h3>
            <ul className="flex flex-col gap-1.5 text-sm">
              {answer.solution.call[seat].slice(0, seat).map((p, i) => p && (
                <li key={i} className="flex justify-between gap-2"><span className="text-muted">Empuja {seatName(i, n)} con el {pct(playedShare(answer.solution.push[i]!))}</span><span className="tabular-nums">pagas el {pct(playedShare(p))}{mine !== null && <b className="text-accent"> · {say(p)}</b>}</span></li>
              ))}
            </ul>
          </>}
          <p className="text-xs leading-relaxed text-muted">
            Equilibrio aproximado de este juego simplificado: nadie ganaría más de {answer.table.prizes ? `un ${(100 * answer.solution.gain).toLocaleString("es", { maximumSignificantDigits: 1 })} % de los premios` : `${answer.solution.gain.toLocaleString("es", { maximumSignificantDigits: 1 })} BB`} por mano cambiando su estrategia.{answer.table.prizes ? " Los premios se valoran con ICM (Malmuth-Harville)." : ""}
          </p>
        </div>
      )}
      {active !== null && (
        <CardPicker key={active} used={cards.filter((c, i): c is Card => c !== null && i !== active)} onPick={(c) => { setCards(cards.map((x, i) => (i === active ? c : x))); setActive(active === 0 && cards[1] === null ? 1 : null); }}
          onClear={() => { setCards(cards.map((x, i) => (i === active ? null : x))); setActive(null); }} onClose={() => setActive(null)} />
      )}
    </section>
  );
}
