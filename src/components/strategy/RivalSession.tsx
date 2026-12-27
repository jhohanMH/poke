"use client";

import { useRef, useState } from "react";
import { judged, pricedOf } from "@/leaks/record";
import { costOfOption } from "@/leaks/second";
import { noteNow } from "@/leaks/store";
import type { StrategyResponse } from "@/strategy/protocol";
import type { Round, Step, Study } from "@/strategy/session";
import type { Tilt } from "@/strategy/policy";
import type { Beliefs } from "@/strategy/tendencies";
import { moveName, num } from "@/strategy/voice";
import { CardFace, cardLabel } from "../CardFace";
import { Reasoning } from "./Reasoning";
import { RivalProfile } from "./RivalProfile";
import { useStrategy } from "./useStrategy";
import { Working } from "./Working";

const STREETS: Record<number, string> = { 4: "Turn", 5: "River" };
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function stepText({ mine, move, toCall }: Step): string {
  const who = mine ? "tú" : "él";
  switch (move.kind) {
    case "check": return `${who} ${mine ? "pasas" : "pasa"}`;
    case "fold": return `${who} ${mine ? "te retiras" : "se retira"}`;
    case "call": return `${who} ${mine ? "pagas" : "paga"} ${num(toCall)}`;
    case "bet": return `${who} ${mine ? "apuestas" : "apuesta"} ${num(move.to)}${move.allIn ? " (all-in)" : ""}`;
    case "raise": return `${who} ${mine ? "subes" : "sube"} a ${num(move.to)}${move.allIn ? " (all-in)" : ""}`;
  }
}

function Felt({ round }: { round: Round }) {
  const { board, hero, scenario, pot, end, log, behind } = round;
  const streets = [4, 5].map((s) => [s, log.filter((l) => l.street === s)] as const).filter(([, l]) => l.length);
  const cards = (list: readonly number[], hidden: number) => [
    ...list.map((c) => <span key={c}><CardFace card={c} /></span>),
    ...Array.from({ length: hidden }, (_, i) => <span className="future" key={"x" + i} />),
  ];
  return (
    <section className="coach-table" aria-label="Mesa contra el rival" data-testid="felt">
      <div className="flex items-center justify-between gap-3 text-xs font-bold">
        <span className="uppercase tracking-widest text-emerald-100">{board.length === 4 ? "Turn" : "River"}</span>
        <span className="rounded-full bg-black/30 px-3 py-1.5 text-amber-200">{scenario.seat === 0 ? "Hablas primero" : "Hablas después"}</span>
      </div>
      <div className="my-3 flex items-center justify-center gap-2 text-sm"><span className="chips" aria-hidden /> Bote <strong className="text-base text-white tabular-nums">{num(pot)} BB</strong></div>
      <div className="board" role="img" aria-label={`Mesa, ${board.map(cardLabel).join(", ")}`}>{cards(board, 5 - board.length)}</div>
      <div className="mt-4 flex items-center justify-center gap-6">
        <div className="pocket" role="img" aria-label={`Tu mano, ${hero.map(cardLabel).join(", ")}`}>{cards(hero, 0)}</div>
        {end ? <div className="pocket" role="img" aria-label={`Mano del rival, ${end.villain.map(cardLabel).join(", ")}`}>{cards(end.villain, 0)}</div>
          : <div className="text-xs text-emerald-100">Te quedan<div className="mt-1 text-sm font-bold text-white tabular-nums">{num(behind)} BB</div></div>}
      </div>
      <p className="mt-3 text-center text-xs leading-relaxed text-emerald-100">
        Flop: los dos pasáis.{streets.map(([s, l]) => ` ${STREETS[s]}: ${l.map(stepText).join(", ")}.`)}
      </p>
    </section>
  );
}

interface Tally {
  decisions: number;
  mistakes: number;
  lost: number;
  hands: number;
}
const FRESH: Tally = { decisions: 0, mistakes: 0, lost: 0, hands: 0 };

export function RivalSession() {
  const [round, setRound] = useState<Round | null>(null);
  const [study, setStudy] = useState<Study | null>(null);
  const [beliefs, setBeliefs] = useState<Beliefs | null>(null);
  const [truth, setTruth] = useState<Tilt | null>(null);
  const [chosen, setChosen] = useState<number | null>(null);
  const [tally, setTally] = useState(FRESH);
  const [over, setOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);
  const top = useRef<HTMLDivElement>(null);

  /** La cuenta se anota cuando ya hay elección y solución, que llegan en cualquier orden. */
  const settle = ({ analysis }: Study, choice: number, { log, board, hero }: Round) => {
    const before = log.filter((l) => l.street === board.length - 1);
    noteNow(judged(analysis, choice, { source: "rival", hand: hero, board, initiative: before.findLast((l) => l.move.kind === "bet" || l.move.kind === "raise")?.mine ?? false }));
    const cost = costOfOption(pricedOf(analysis), choice);
    if (cost) setTally((t) => ({ ...t, decisions: t.decisions + 1, mistakes: t.mistakes + (cost.kind === "error" ? 1 : 0), lost: t.lost + cost.lost }));
  };
  const strategy = useStrategy((m: StrategyResponse) => {
    if (m.type === "error") return setError(m.message);
    if (m.type === "study") {
      if (chosen !== null && round) settle(m.study, chosen, round);
      return setStudy(m.study);
    }
    if (m.type !== "round") return;
    setRound(m.round);
    setBeliefs(m.beliefs);
    setTruth(m.truth);
    setStudy(null);
    setChosen(null);
    setWaiting(false);
    if (m.round.end) setTally((t) => ({ ...t, hands: t.hands + 1 }));
  });
  const cost = study && chosen !== null ? costOfOption(pricedOf(study.analysis), chosen) : null;

  const start = () => {
    strategy.cancel();
    setRound(null);
    setStudy(null);
    setTruth(null);
    setOver(false);
    setError(null);
    setTally(FRESH);
    setBeliefs(null);
    setWaiting(true);
    strategy.send({ type: "start", seed: Math.floor(Math.random() * 2 ** 31) });
  };
  const go = (request: { type: "deal" } | { type: "play"; choice: number }) => {
    setWaiting(true);
    strategy.send(request);
    top.current?.scrollIntoView({ block: "start" });
  };

  if (error) return (
    <section className="flex flex-col gap-3 rounded-2xl bg-panel p-4">
      <p role="alert" className="text-warn">{error}</p>
      <button type="button" className="h-12 rounded-xl bg-accent font-semibold text-felt" onClick={start}>Empezar de nuevo</button>
    </section>
  );
  if (!round) return (
    <section className="flex flex-col gap-3 rounded-2xl bg-panel p-5">
      <h2 className="text-xl font-bold">Contra un rival</h2>
      <p className="text-[15px] leading-relaxed">Se sienta alguien que no juega perfecto: quizá se retira de más, quizá farolea poco. No te lo digo. Y puede cambiar a mitad de sesión.</p>
      <p className="text-[15px] leading-relaxed">Decides en turn y river. Después te cuento qué haría yo, qué he aprendido de él y cuándo cambiaría de plan.</p>
      {waiting ? <Working step={strategy.step} /> : <button type="button" className="h-12 rounded-xl bg-accent font-semibold text-felt" onClick={start}>Sentarme a jugar</button>}
      <p className="text-xs leading-relaxed text-muted">Manos inventadas. Los rangos de salida son supuestos del ejercicio, no estadísticas. Sin dinero real.</p>
    </section>
  );

  const { end } = round;
  if (over && beliefs) return (
    <section className="flex flex-col gap-4">
      <h2 className="text-xl font-bold">Así ha ido</h2>
      <p className="text-[15px] leading-relaxed">{tally.hands} manos y {tally.decisions} decisiones. {tally.decisions ? `En ${tally.decisions - tally.mistakes} de las que tienen cifra elegiste lo mejor o algo equivalente. El resto te costó ${num(tally.lost)} BB de media.` : ""}</p>
      <RivalProfile beliefs={beliefs} truth={truth} />
      <button type="button" className="h-12 rounded-xl bg-accent font-semibold text-felt" onClick={start}>Otro rival</button>
    </section>
  );
  return (
    <div ref={top} className="coach flex scroll-mt-4 flex-col gap-4">
      <div className="flex items-center justify-between gap-3 text-xs font-semibold text-muted"><span>Mano {round.hand}</span><span className="tabular-nums">{tally.decisions - tally.mistakes} de {tally.decisions} aciertos</span></div>
      <h2 className="text-lg font-bold leading-tight">{round.scenario.title}</h2>
      <Felt round={round} />
      {waiting ? <Working step={strategy.step} /> : end ? (
        <>
          <p role="status" className="text-lg font-semibold">
            {end.kind === "fold" ? (end.winner === "me" ? "Se retira." : "Te retiras.") : end.winner === "tie" ? "Mismo valor: repartís." : end.winner === "me" ? "Ganas al enseñar." : "Gana él al enseñar."}{" "}
            <span className={`tabular-nums ${end.net >= 0 ? "text-accent" : "text-warn"}`}>{end.net > 0 ? "+" : ""}{num(end.net)} BB</span>
          </p>
          {end.kind === "fold" && <p className="-mt-3 text-xs text-muted">Sus cartas se enseñan para estudiar. En la mesa no las habrías visto, así que no cuentan para la lectura.</p>}
          {beliefs && <RivalProfile beliefs={beliefs} />}
          <button type="button" className="primary" onClick={() => go({ type: "deal" })}>Siguiente mano</button>
          <button type="button" className="min-h-12 rounded-xl bg-panel" onClick={() => setOver(true)}>Terminar y ver cómo jugaba</button>
        </>
      ) : chosen === null ? (
        <div className="grid grid-cols-2 gap-2" role="group" aria-label="Tu jugada">
          {round.options.map((m, i) => <button className="choice" type="button" key={i} onClick={() => { setChosen(i); if (study) settle(study, i, round); }}>{cap(moveName(m, round.toCall))}</button>)}
        </div>
      ) : !study ? <Working step={strategy.step} /> : (
        <>
          <p role="status" className={`font-semibold ${cost === null ? "text-muted" : cost.kind === "error" ? "text-warn" : "text-accent"}`} data-testid="verdict">{cost === null ? "Sin cifra fiable aquí: no te lo cuento como acierto ni como error." : cost.kind === "error" ? `Tu jugada cuesta ${num(cost.lost)} BB de media.` : cost.kind === "option" ? "Vale: es una segunda opción." : "Bien jugado: es la mejor o vale lo mismo."}</p>
          <Reasoning study={study} unit="BB" chosen={chosen} />
          <button type="button" className="primary" onClick={() => go({ type: "play", choice: chosen })}>Seguir con mi jugada</button>
        </>
      )}
    </div>
  );
}
