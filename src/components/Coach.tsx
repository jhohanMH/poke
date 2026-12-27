"use client";

import { useEffect, useRef, useState } from "react";
import type { Analysis } from "@/coach/solve";
import { PAIRS, SPOTS, type Spot } from "@/coach/spots";
import { costOfOption, secondOf, secondText, type Priced } from "@/leaks/second";
import { parseCards } from "@/shared/cards";
import { createEngineWorker } from "@/worker/client";
import type { EngineResponse } from "@/worker/protocol";
import { CardFace, cardLabel } from "./CardFace";

const num = (n: number) => n.toLocaleString("es", { maximumFractionDigits: 2 });
const pct = (n: number) => num(100 * n) + " %";
const signed = (v: number) => (v > 0 ? "+" : "") + num(v);
const deck = PAIRS.flatMap((_, index) => [index, index + PAIRS.length]);
type Play = { id: number; loss: number };
/** Las opciones del ejercicio con su precio. La cuenta es exacta, así que no hay margen. */
const priced = ({ lines, best }: Analysis, { model, pot }: Spot): Priced => ({ pot: pot + (model.kind === "defend" ? model.bet : 0), margin: 0, best: lines.findIndex((l) => l.ev === best), options: lines });

function Row({ text, hero = false }: { text: string; hero?: boolean }) {
  const cards = parseCards(text);
  return (
    <div className={hero ? "pocket" : "board"} role="img" aria-label={(hero ? "Tu mano, " : "Mesa, ") + cards.map(cardLabel).join(", ")}>
      {cards.map((card) => <span key={card}><CardFace card={card} /></span>)}
      {!hero && Array.from({ length: 5 - cards.length }, (_, i) => <span className="future" key={"x" + i} />)}
    </div>
  );
}

function Table({ spot }: { spot: Spot }) {
  const { model, board, hero, pot } = spot;
  const call = model.kind === "defend" ? model.bet : 0;
  const street = ["", "", "", "Flop", "Turn", "River"][parseCards(board).length];
  return (
    <section className="coach-table" aria-label="Mesa de práctica">
      <div className="flex items-center justify-between gap-3 text-xs font-bold">
        <span className="uppercase tracking-widest text-emerald-100">{street} · 1 vs. 1</span>
        <span className="rounded-full bg-black/30 px-3 py-1.5 text-amber-200">{call ? "All-in de " + call + " BB" : "Tu rival pasa"}</span>
      </div>
      <div className="my-3 flex items-center justify-center gap-2 text-sm">
        <span className="chips" aria-hidden /> Bote actual <strong className="text-base text-white">{pot + call} BB</strong>
      </div>
      <Row text={board} />
      <div className="mt-4 flex items-center justify-center gap-6">
        <Row text={hero} hero />
        <div className="text-xs text-emerald-100">Tu turno<div className="mt-1 text-sm font-bold text-white">{call ? "Pagar " + call + " BB" : "En posición"}</div></div>
      </div>
    </section>
  );
}

function ModelDetails({ spot }: { spot: Spot }) {
  const { model } = spot;
  return (
    <details className="text-sm text-muted">
      <summary className="cursor-pointer py-2 font-medium text-emerald-300">Ver rangos y supuestos</summary>
      <div className="space-y-2 pb-2 leading-relaxed">
        <p>Ejercicio ficticio de Hold’em. BB significa ciega grande. Sin comisión, premios ni botes secundarios.</p>
        <p>{model.kind === "defend" ? "All-in del rival" : "Rango al pasar"} · <b className="break-words text-ink">{model.range.replaceAll(",", ", ")}</b></p>
        {model.kind === "attack" && <>
          <p>Paga un tercio · <b className="break-words text-ink">{model.small.replaceAll(",", ", ")}</b></p>
          <p>Paga el bote · <b className="break-words text-ink">{model.large.replaceAll(",", ", ")}</b></p>
          <p>Ambos tienen al menos un bote detrás. Si apuestas, el rival solo paga o se retira. Si pasas, se muestran las cartas.</p>
        </>}
        <p>T es 10. La s al final de una clase indica cartas del mismo palo. En una mano específica, s indica picas. El peso 0.5 cuenta la mitad. Se excluyen cartas ya visibles.</p>
      </div>
    </details>
  );
}

function Breakdown({ result, chosen, spot }: { result: Analysis; chosen: number; spot: Spot }) {
  const panel = useRef<HTMLElement>(null);
  useEffect(() => { panel.current?.scrollIntoView({ block: "center" }); }, []);
  const { lines, best, equity, target, tie } = result;
  const optimal = lines.find((l) => l.ev === best)!;
  const prices = priced(result, spot);
  const cost = costOfOption(prices, chosen)!;
  const second = secondOf(prices);
  return (
    <section className="space-y-3 rounded-2xl border border-emerald-300/15 bg-panel p-4" ref={panel} aria-live="polite" data-testid="feedback">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-lg font-bold">{optimal.label}{optimal.label === "Pasar" || optimal.label === "Retirarme" ? "" : " BB"}</h3>
        <span className={`text-sm font-semibold ${cost.kind === "error" ? "text-warn" : "text-accent"}`}>
          {cost.lost === 0 ? "Mejor decisión" : cost.kind === "error" ? `${num(cost.lost)} BB de diferencia` : "Segunda opción"}
        </span>
      </div>
      <p className="text-[15px] leading-relaxed">{spot.lesson}</p>
      <div className="flex flex-wrap gap-x-5 gap-y-2 border-y border-white/10 py-3 text-xs text-muted">
        <span>Tu equity <b className="mt-0.5 block text-base text-ink">{pct(equity)}</b></span>
        {target !== null && <span>Necesitas <b className="mt-0.5 block text-base text-ink">{pct(target)}</b></span>}
        <span>Empates <b className="mt-0.5 block text-base text-ink">{pct(tie)}</b></span>
      </div>
      <div className="flex justify-between text-xs text-muted"><span>Acción</span><span>EV en BB</span></div>
      {lines.map((l, i) => (
        <div key={l.label}>
          <div className={`flex items-center justify-between gap-2 text-sm font-semibold tabular-nums ${l.ev === best ? "text-accent" : "text-ink"}`}>
            <span>{l.label}{chosen === i && <span className="text-xs font-normal text-muted"> · Tú</span>}</span>
            <span>{signed(l.ev)}</span>
          </div>
          {l.foldRate !== undefined && <p className="text-xs text-muted">Abandona {pct(l.foldRate)}{l.whenCalled !== undefined && " · Si paga, tu equity es " + pct(l.whenCalled)}</p>}
        </div>
      ))}
      {second && <p className="border-t border-white/10 pt-3 text-[15px] leading-relaxed" data-testid="second">{secondText(second, lines[second.option].label.toLowerCase())}</p>}
      <p className="text-xs leading-relaxed text-muted">El EV mide el valor medio de tu decisión. Se cuentan {num(result.mass)} combinaciones ponderadas. {target !== null ? "El bote actual incluye la apuesta. Al retirarte conservas las fichas que te quedan." : "Pasar conserva tu parte esperada del bote."} Solo se comparan las opciones de este ejercicio.</p>
    </section>
  );
}

// Un solo worker prepara las 24 decisiones. Se conservan los resultados y se libera el motor.
function useLessons() {
  const [answers, setAnswers] = useState<Analysis[]>([]);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let worker: Worker;
    let active = true;
    try {
      worker = createEngineWorker();
      const cache: Analysis[] = [];
      let count = 0;
      worker.onerror = () => { if (active) setError(true); worker.terminate(); };
      worker.onmessage = ({ data }: MessageEvent<EngineResponse>) => {
        if (!active) return;
        if (data.type === "error") { setError(true); worker.terminate(); return; }
        if (data.type !== "lesson") return;
        cache[data.id] = data.result;
        count++;
        if (count === 1 || count === deck.length) setAnswers(cache.slice());
        if (count === deck.length) worker.terminate();
      };
      for (const id of deck) worker.postMessage({ type: "lesson", id });
    } catch {
      queueMicrotask(() => { if (active) setError(true); });
    }
    return () => { active = false; worker?.terminate(); };
  }, [attempt]);
  return { answers, error, retry: () => { setError(false); setAttempt(attempt + 1); } };
}

function Round({ id, play, onPlay, onNext, nextText, lessons }: {
  id: number; play: Play | null; onPlay: (index: number, loss: number) => void; onNext: () => void; nextText: string;
  lessons: ReturnType<typeof useLessons>;
}) {
  const spot = SPOTS[id];
  const result = lessons.answers[id];
  const [chosen, setChosen] = useState<number | null>(null);
  const choose = (i: number) => {
    if (chosen !== null || !result || play) return;
    setChosen(i);
    // Una segunda opción válida no es un fallo.
    const cost = costOfOption(priced(result, spot), i)!;
    onPlay(id, cost.kind === "error" ? cost.lost : 0);
  };
  return (
    <>
      <h2 className="text-[25px] font-bold leading-tight tracking-tight">{spot.title}</h2>
      <Table spot={spot} />
      <div>
        <div className="mb-1.5 text-[11px] font-bold uppercase tracking-[.14em] text-emerald-300">{id >= PAIRS.length ? "Lectura del rival · B" : "Lectura del rival · A"}</div>
        <p className="text-[15px] leading-relaxed">{spot.read}</p>
        <ModelDetails spot={spot} />
      </div>
      {lessons.error ? <button type="button" className="h-12 rounded-lg bg-panel" onClick={lessons.retry}>Error de cálculo · Reintentar</button>
        : !result ? <p role="status">Preparando la mano…</p>
        : chosen === null ? (
          <div className="flex gap-2">
            {result.lines.map((l, i) => <button className="choice" type="button" key={l.label} onClick={() => choose(i)}>{l.label}{i > 0 ? " BB" : ""}</button>)}
          </div>
        ) : (
          <>
            <Breakdown result={result} chosen={chosen} spot={spot} />
            <button type="button" className="primary" onClick={onNext}>{nextText} →</button>
          </>
        )}
    </>
  );
}

export function Coach() {
  const lessons = useLessons();
  const [order, setOrder] = useState(deck);
  const [plays, setPlays] = useState<Play[]>([]);
  const [i, setI] = useState(0);
  const mistakes = plays.filter((play) => play.loss > 0).sort((a, b) => b.loss - a.loss);
  const next = () => { setI(i + 1); window.scrollTo(0, 0); };
  const start = (indices: number[]) => { setOrder(indices); setPlays([]); setI(0); window.scrollTo(0, 0); };
  const id = order[i];
  if (i === order.length) {
    return <section className="coach space-y-4">
      <h2 className="text-2xl font-bold">Tu sesión</h2>
      <p className="text-4xl font-bold text-accent">{plays.length - mistakes.length} de {plays.length}</p>
      <p>Decisiones con mayor EV según los rangos de práctica. Repasa primero las que más fichas costarían de media.</p>
      {mistakes.map((m) => <div key={m.id} className="flex justify-between gap-2 rounded-xl bg-panel p-3 text-sm"><span>{SPOTS[m.id].title} · {m.id >= PAIRS.length ? 2 : 1}</span><b className="whitespace-nowrap text-warn">{num(m.loss)} BB</b></div>)}
      {!!mistakes.length && <button type="button" className="primary" onClick={() => start(mistakes.map((m) => m.id))}>Repasar errores</button>}
      <button type="button" className="w-full rounded-xl bg-panel py-3" onClick={() => {
        const order = deck.slice();
        for (let n = order.length - 1; n > 0; n--) {
          const j = Math.floor(Math.random() * (n + 1));
          [order[n], order[j]] = [order[j], order[n]];
        }
        start(order);
      }}>Mezclar y volver a jugar</button>
      <button type="button" className="w-full rounded-xl bg-panel py-3" onClick={() => start(deck)}>Nueva sesión por parejas</button>
    </section>;
  }
  return <section className="coach flex flex-col gap-3.5">
    <div className="flex items-center gap-3 text-xs font-semibold text-muted">
      <span>Mano {i + 1} de {order.length}</span>
      <progress aria-label="Progreso de práctica" max={order.length} value={plays.length} className="h-1.5 min-w-0 flex-1 accent-accent" />
      <span className="text-emerald-300">{plays.length - mistakes.length} aciertos</span>
    </div>
    <Round key={id} id={id} lessons={lessons} play={plays[i] ?? null} onPlay={(id, loss) => setPlays([...plays, { id, loss }])} onNext={next}
      nextText={i + 1 === order.length ? "Ver resumen" : id + PAIRS.length === order[i+1] ? "Cambiar una condición" : "Siguiente mano"} />
    {plays[i] ? id + PAIRS.length === order[i+1] && <p className="text-sm text-muted">{PAIRS[id].change}</p>
      : <p className="text-center text-xs leading-relaxed text-muted">Elige tu jugada y compara lo que ganarías de media.<br />Práctica en ciegas grandes (BB) · Sin dinero real</p>}
  </section>;
}
