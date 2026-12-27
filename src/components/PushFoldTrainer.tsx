"use client";

import { useState } from "react";
import { handClass, CLASS_NAMES } from "@/gto/hand-index";
import { pushFold, PUSH_FOLD_STACKS } from "@/gto/preflop-ranges";
import type { Card } from "@/shared/cards";
import { CardFace, cardLabel } from "./CardFace";

interface Question {
  cards: [Card, Card];
  stack: number;
  role: "push" | "call";
}

function ask(): Question {
  const a = Math.floor(Math.random() * 52);
  const b = (a + 1 + Math.floor(Math.random() * 51)) % 52;
  return {
    cards: [a, b],
    stack: PUSH_FOLD_STACKS[Math.floor(Math.random() * PUSH_FOLD_STACKS.length)],
    role: Math.random() < 0.5 ? "push" : "call",
  };
}

export function PushFoldTrainer() {
  const [question, setQuestion] = useState<Question | null>(null);
  const [choice, setChoice] = useState<boolean | null>(null);
  const [score, setScore] = useState({ right: 0, total: 0 });
  const next = () => {
    setQuestion(ask());
    setChoice(null);
  };
  if (!question)
    return (
      <section className="flex flex-col gap-4 rounded-2xl bg-panel p-5">
        <h2 className="text-lg font-semibold">All-in o fold, mano a mano</h2>
        <p className="text-muted">
          Equilibrio calculado para un juego concreto: la ciega pequeña solo puede ir all-in o retirarse, sin ante y con fichas a valor lineal. No sirve para mesas de más jugadores.
        </p>
        <button type="button" onClick={next} className="h-12 rounded-lg bg-accent font-semibold text-felt">Empezar</button>
      </section>
    );
  const { cards, stack, role } = question;
  const solution = pushFold(stack)!;
  const frequency = solution[role][handClass(...cards)];
  // Con frecuencias intermedias ambas jugadas valen lo mismo en equilibrio.
  const right = choice === null ? null : frequency > 0.05 && frequency < 0.95 ? true : choice === frequency > 0.5;
  const answer = (value: boolean) => {
    setChoice(value);
    const ok = (frequency > 0.05 && frequency < 0.95) || value === frequency > 0.5;
    setScore((s) => ({ right: s.right + (ok ? 1 : 0), total: s.total + 1 }));
  };
  const action = role === "push" ? "All-in" : "Pagar";
  return (
    <section className="flex flex-col gap-5 rounded-2xl bg-panel p-5">
      <p>
        {role === "push" ? "Eres la ciega pequeña." : "Eres la ciega grande y el rival va all-in."} Stack efectivo: <strong className="tabular-nums">{stack.toLocaleString("es")} ciegas</strong>.
      </p>
      <div className="mx-auto flex h-28 gap-2" role="img" aria-label={cards.map(cardLabel).join(" y ")}>
        {cards.map((c) => (
          <span key={c} className="aspect-[5/7] h-full"><CardFace card={c} /></span>
        ))}
      </div>
      {choice === null ? (
        <div className="grid grid-cols-2 gap-3">
          <button type="button" onClick={() => answer(false)} className="h-14 rounded-lg bg-felt font-semibold">Retirarse</button>
          <button type="button" onClick={() => answer(true)} className="h-14 rounded-lg bg-accent font-semibold text-felt">{action}</button>
        </div>
      ) : (
        <>
          <p role="status" className={right ? "text-accent" : "text-warn"}>
            {right ? "Correcto." : "No es la jugada de equilibrio."}{" "}
            <span className="text-ink">
              {CLASS_NAMES[handClass(...cards)].replace("T", "10")}: {action.toLowerCase()} el {Math.round(frequency * 100)} % de las veces.
            </span>
          </p>
          <button type="button" onClick={next} className="h-14 rounded-lg bg-accent font-semibold text-felt">Siguiente mano</button>
        </>
      )}
      <p className="text-sm text-muted tabular-nums">Aciertos: {score.right} de {score.total}</p>
    </section>
  );
}
