"use client";

import { useState } from "react";
import { CLASS_COMBOS, handClass } from "@/gto/hand-index";
import { bestMove, marginOf, rangeAfter, seatName, spotKey, trusted, type PreflopAct, type PreflopTable } from "@/gto/preflop-tables";
import { judgePreflop } from "@/gto/preflop-video";
import { secondOf, secondText } from "@/leaks/second";
import { noteNow } from "@/leaks/store";
import { makeCard, type Card } from "@/shared/cards";
import { num, pct } from "@/strategy/voice";
import { CardFace, cardLabel } from "../CardFace";
import { moveText } from "./ActionGrid";
import { lineText, linesFor } from "./TableView";

/** Con menos diferencia que esta entre las dos mejores, la mano es de las que hacen pensar. */
const HARD = 0.6;

interface Question {
  seat: number;
  line: PreflopAct[];
  hand: [Card, Card];
}

const pickOne = <T,>(list: readonly T[], weight: (x: T) => number, random: () => number): T => {
  let left = random() * list.reduce((s, x) => s + weight(x), 0);
  for (const x of list) if ((left -= weight(x)) <= 0 && weight(x) > 0) return x;
  return list[list.length - 1];
};

/** Una decisión al azar de la tabla, con una mano que llega hasta ahí. Las dudosas salen más. */
export function question(table: PreflopTable, random: () => number = Math.random): Question {
  // Solo se pregunta donde hay cifra con la que contestar.
  const all = Array.from({ length: table.players }, (_, p) => linesFor(table, p).map((line) => ({ seat: p, line }))).flat().filter((x) => trusted(table, x.seat, x.line).includes(true));
  // La mitad de las veces se decide ante una subida; un tercio, sin nadie dentro.
  const share = [0.33, 0.47, 0.2];
  const group = (l: readonly PreflopAct[]) => Math.min(2, l.length);
  const sizes = share.map((_, g) => all.filter((x) => group(x.line) === g).length);
  const { seat, line } = pickOne(all, (x) => share[group(x.line)] / sizes[group(x.line)], random);
  const { ev } = table.spots.get(spotKey(seat, line))!;
  const reach = rangeAfter(table, seat, line);
  const hard = (c: number) => {
    const [a, b] = ev.map((row) => row[c]).sort((x, y) => y - x);
    return a - b < HARD;
  };
  const classes = Array.from({ length: 169 }, (_, c) => c);
  const c = pickOne(classes, (k) => CLASS_COMBOS[k] * (reach ? (reach[k] > 0.05 ? reach[k] : 0) : 1) * (hard(k) ? 1 : 0.2), random);
  const [row, col] = [Math.floor(c / 13), c % 13];
  const first = Math.floor(random() * 4);
  const second = row < col ? first : (first + 1 + Math.floor(random() * 3)) % 4;
  return { seat, line, hand: [makeCard(12 - Math.min(row, col), first), makeCard(12 - Math.max(row, col), second)] };
}

/** Una mano, un puesto y lo que ha pasado: ¿qué haces? */
export function Drill({ table }: { table: PreflopTable }) {
  const [asked, setAsked] = useState(() => question(table));
  const [chosen, setChosen] = useState<number | null>(null);
  const [score, setScore] = useState({ right: 0, all: 0, lost: 0 });
  const { seat, line, hand } = asked;
  const spot = table.spots.get(spotKey(seat, line))!;
  const c = handClass(hand[0], hand[1]);
  const check = line.length === 1 && line[0].kind === "call";
  const sure = trusted(table, seat, line);
  const best = bestMove(spot, sure, c);
  const judge = (k: number) => judgePreflop(table, { seat, line, sizes: line.map((a, i) => table.spots.get(spotKey(a.player, line.slice(0, i)))!.moves.find((m) => m.kind === a.kind)!.to), did: spot.moves[k].kind, to: spot.moves[k].to }, hand, marginOf(table));
  const choose = (k: number) => {
    const { lost, did, best: right, spot: kind } = judge(k);
    setChosen(k);
    setScore((s) => ({ right: s.right + (lost === 0 ? 1 : 0), all: s.all + 1, lost: s.lost + (lost ?? 0) }));
    noteNow({ source: "preflop", spot: kind, lost, did, best: right ?? did, hand: [...hand], board: [] });
  };
  const lost = chosen === null ? 0 : judge(chosen).lost;
  const priced = chosen === null ? undefined : judge(chosen).detail;
  const second = priced ? secondOf(priced) : null;
  const right = moveText(spot.moves[best].kind, spot.moves[best].to, check).toLowerCase();
  return (
    <section className="flex flex-col gap-4" aria-label="Practicar preflop">
      <div className="flex items-baseline justify-between text-sm text-muted"><span>{table.format === "torneo" ? "Torneo" : "Cash"}, {num(table.stack)} ciegas</span><span className="tabular-nums">{score.right} de {score.all}{score.lost > 0 && ` · −${num(score.lost)} BB`}</span></div>
      <div className="flex flex-col items-center gap-4 rounded-2xl bg-panel p-5">
        <p className="text-center text-lg leading-snug"><b>{seatName(seat)}</b><br />{lineText(seat, line, table.players)}.</p>
        <div className="flex gap-2" role="img" aria-label={`Tu mano, ${hand.map(cardLabel).join(", ")}`}>{hand.map((x) => <span key={x} className="h-24 w-[4.3rem] text-4xl"><CardFace card={x} /></span>)}</div>
      </div>
      {chosen === null ? (
        <div className="grid grid-cols-2 gap-2" role="group" aria-label="Tu jugada">
          {spot.moves.map((m, k) => <button key={k} type="button" className="min-h-14 rounded-xl bg-panel px-3 text-lg font-semibold" onClick={() => choose(k)}>{moveText(m.kind, m.to, check)}</button>)}
        </div>
      ) : (
        <>
          <p role="status" className={`text-lg font-bold ${lost === 0 ? "text-accent" : "text-warn"}`} data-testid="drill-verdict">{lost === null ? `Casi nadie hace eso aquí, así que no sé cuánto cuesta. Mejor: ${right}.` : lost ? `Cuesta ${num(lost)} BB. Mejor: ${right}.` : chosen === best ? "Bien: es la mejor." : "Bien: vale lo mismo que la mejor."}</p>
          <ul className="flex flex-col gap-1 rounded-2xl bg-panel p-4 text-sm tabular-nums">
            {spot.moves.map((m, k) => (
              <li key={k} className={`grid grid-cols-[1fr_4rem_5rem] ${k === best ? "font-semibold text-accent" : ""}`}><span>{moveText(m.kind, m.to, check)}{k === chosen && <span className="text-xs font-normal text-muted"> · Tú</span>}</span><span className="text-right">{pct(spot.play[k][c])}</span><span className="text-right">{sure[k] ? `${spot.ev[k][c] > 0 ? "+" : ""}${num(spot.ev[k][c])} BB` : "sin cifra"}</span></li>
            ))}
          </ul>
          {second && <p className="text-sm leading-relaxed text-muted" data-testid="second">{secondText(second, moveText(spot.moves[second.option].kind, spot.moves[second.option].to, check).toLowerCase())}</p>}
          <button type="button" className="min-h-12 rounded-xl bg-accent font-semibold text-felt" onClick={() => { setAsked(question(table)); setChosen(null); }}>Siguiente</button>
        </>
      )}
    </section>
  );
}
