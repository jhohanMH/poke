"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { scoreDemo } from "@/demo/scenario";
import { loadDemo, recordVideoRun } from "@/diagnostics/full-test";
import { reportError, update } from "@/diagnostics/store";
import { keepAwake } from "@/diagnostics/wake-lock";
import { markedHands } from "@/sessions/session";
import { sessions, sessionsOnServer, subscribeSessions } from "@/sessions/store";
import { AnalysisCancelled, analyseVideo, type AnalysisJob } from "@/vision/client";
import { doubtsOf, fixCard, playing, type AmountEvent, type HandRecord } from "@/vision/hand-tracker";
import { actionPhrase, decisionsOf, placeName, type PlayedDecision } from "@/vision/decisions";
import { HERO } from "@/vision/table-line";
import { CardFace } from "./CardFace";
import { CardPicker } from "./CardPicker";
import { HandCards, usedBut } from "./HandCards";
import { HandPlayer } from "./HandPlayer";
import { cardsAt, recordOf, ReviewAll, withTables } from "./leaks/ReviewAll";
import { draftFrom, type SpotDraft } from "./strategy/SpotAnalyzer";
import { EMPTY_SITUATION, type Situation } from "./Trainer";

type Status =
  | { kind: "idle" }
  | { kind: "running"; time: number; duration: number; speed: number }
  | { kind: "done"; seconds: number; demo: ReturnType<typeof scoreDemo> | null }
  | { kind: "error"; message: string };

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const amount = new Intl.NumberFormat("es", { maximumFractionDigits: 2 });
const STREETS: Record<number, string> = { 0: "Preflop", 3: "Flop", 4: "Turn", 5: "River" };
const PLAYED = { check: "pasaste", call: "pagaste", bet: "apostaste", raise: "subiste", fold: "te retiraste" } as const;

/** Lo visible al empezar una calle. Lo que hay que pagar no se lee: lo escribe el usuario. */
export function situationAt(hand: HandRecord, count: number): Situation {
  const since = (count && hand.streets.find((s) => s.cards >= count)?.time) || hand.start;
  const until = hand.streets.find((s) => s.cards > count)?.time ?? hand.end;
  // Nunca usar precios que aún no se habían observado en esta calle.
  const inForce = (list: AmountEvent[]) =>
    list.findLast((p) => p.time <= since && p.time < until)?.value ?? null;
  const pot = inForce(hand.pots);
  const stack = inForce(hand.stacks);
  return {
    cards: cardsAt(hand, count),
    review: { pot, stack, conflicts: hand.conflicts + doubtsOf(hand, count).length, confirmed: false },
    table: {
      ...EMPTY_SITUATION.table,
      toCall: 0,
      pot: pot ?? 0,
      effectiveStack: stack ?? 0,
    },
  };
}

/** Un momento en el que esa carta ya se veía. */
const timeOf = (hand: HandRecord, slot: number) => (slot < 2 ? hand.start : (hand.streets.find((s) => s.cards >= slot - 1)?.time ?? hand.start)) + 0.5;

/** Mesa, acciones y decisiones propias de una mano. */
function HandLine({ hand, earlier, onDecide }: { hand: HandRecord; earlier: HandRecord[]; onDecide: (d: PlayedDecision) => Promise<void> }) {
  const [opening, setOpening] = useState(false);
  const t = hand.table;
  if (!t) return null;
  const say = (n: number) => amount.format(n);
  const decisions = decisionsOf(hand, earlier);
  return (
    <div className="flex flex-col gap-2 text-sm leading-relaxed" data-testid="hand-line">
      {t.players.some((p) => p.seat === HERO) && <p className="text-muted">Tu puesto: {placeName(t, HERO).replace(/^[BC](?=[a-z])/, (c) => c.toLowerCase())}. {t.blind > 0 && <>Ciega grande {say(t.blind)}{t.ante > 0 && <>, ante {say(t.ante)}</>}.</>}</p>}
      {[0, 3, 4, 5].map((street) => {
        const actions = t.actions.filter((a) => a.street === street);
        const pot = t.streets.find((s) => s.street === street)?.pot;
        return actions.length > 0 && <p key={street}><b className="font-semibold">{STREETS[street]}</b>{pot ? ` (bote ${say(pot)})` : ""}: {actions.map((a) => actionPhrase(t, a, say)).join(", ")}.</p>;
      })}
      {t.shown.length > 0 && <p className="flex flex-wrap items-center gap-2">{t.shown.map((s) => <span key={s.seat} className="flex items-center gap-1">{placeName(t, s.seat)}: {s.cards.map((c) => <CardFace key={c} card={c} small />)}</span>)}</p>}
      {t.winners.length > 0 && <p className="text-muted">{t.winners.map((w) => `${w.seat === HERO ? "Te llevas" : `${placeName(t, w.seat)} se lleva`} ${say(w.amount)}`).join(". ")}.</p>}
      {t.problems.length > 0 && <p className="text-warn">{t.problems.join(". ")}. Compruébalo en el video.</p>}
      {typeof decisions === "string" ? playing(hand) && !t.problems.length && <p className="text-xs text-muted">{decisions}</p> : (
        <div className="flex flex-wrap items-center gap-2">
          <span role={opening ? "status" : undefined} className="w-full text-xs text-muted">{opening ? "Buscando los rangos de esa mesa…" : "Pensar una de tus decisiones:"}</span>
          {decisions.map((d, i) => (
            <button key={i} type="button" disabled={opening} onClick={() => { setOpening(true); void onDecide(d).finally(() => setOpening(false)); }} className="min-h-11 rounded-lg bg-accent px-3 font-semibold text-felt disabled:bg-muted">{STREETS[d.street]}: {PLAYED[d.played.kind]}</button>
          ))}
        </div>
      )}
    </div>
  );
}

export function RecordingReview({ onStudy, onDecide, onLeaks }: { onStudy: (s: Situation) => void; onDecide: (d: SpotDraft) => void; onLeaks: () => void }) {
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [hands, setHands] = useState<HandRecord[]>([]);
  const [source, setSource] = useState<string | null>(null);
  const [edit, setEdit] = useState<{ start: number; slot: number } | null>(null);
  /** Cuándo empezó la grabación, para saber de qué sesión es; null en la demostración. */
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const job = useRef<AnalysisJob | null>(null);
  const video = useRef<HTMLVideoElement>(null);

  useEffect(() => () => job.current?.cancel(), []);
  // El navegador retiene el archivo mientras exista su URL.
  useEffect(() => () => void (source && URL.revokeObjectURL(source)), [source]);

  const start = async (load: () => Promise<Blob>, demo: boolean) => {
    setHands([]);
    setSource(null);
    setEdit(null);
    setStatus({ kind: "running", time: 0, duration: 0, speed: 0 });
    const release = await keepAwake();
    try {
      const file = await load();
      const current = analyseVideo(file, (p) => {
        setHands(p.hands);
        setStatus({ kind: "running", time: p.time, duration: p.duration, speed: p.speed });
        update({ videoSpeed: p.speed, frameMs: p.frameMs });
      });
      job.current = current;
      const { hands: found, stats } = await current.result;
      const score = demo ? scoreDemo(found) : null;
      setHands(found);
      // El archivo se cierra al terminar de grabar.
      setStartedAt(demo ? null : Math.min(Date.now(), file instanceof File ? file.lastModified : Date.now()) - 1000 * stats.video.duration);
      setSource(URL.createObjectURL(file));
      setStatus({ kind: "done", seconds: stats.elapsedMs / 1000, demo: score });
      recordVideoRun({ source: demo ? "demo" : "archivo", hands: found.length, conflicts: found.reduce((n, h) => n + h.conflicts, 0), doubts: found.reduce((n, h) => n + doubtsOf(h).length, 0), stats, score });
    } catch (error) {
      if (error instanceof AnalysisCancelled) return setStatus({ kind: "idle" });
      reportError("video", error);
      setStatus({ kind: "error", message: error instanceof Error ? error.message : "No se pudo analizar el video" });
    } finally {
      job.current = null;
      release();
    }
  };
  const seek = (time: number) => {
    if (!video.current) return;
    video.current.currentTime = time;
    video.current.scrollIntoView({ block: "center" });
  };

  // Las que marqué mientras jugaba, si esa partida tuvo sesión.
  const played = useSyncExternalStore(subscribeSessions, sessions, sessionsOnServer);
  const marked = startedAt === null ? new Set<HandRecord>() : markedHands(hands, startedAt, played);
  const editing = edit && hands.find((h) => h.start === edit.start);
  const doubts = hands.reduce((n, h) => n + doubtsOf(h).length, 0);

  return (
    <div className="flex flex-col gap-4">
      {editing && (
        <CardPicker
          used={usedBut(editing, edit.slot)}
          current={editing.evidence[edit.slot]?.card ?? null}
          onPick={(c) => { setHands(hands.map((h) => (h === editing ? fixCard(h, edit.slot, c) : h))); setEdit(null); }}
          onClose={() => setEdit(null)}
        />
      )}
      <section className="flex flex-col gap-3 rounded-2xl bg-panel p-5">
        <h2 className="text-lg font-semibold">Revisar una grabación</h2>
        <p className="text-sm text-muted">
          Elige un video de una sesión ya terminada de BCPoker en vertical. Se procesa en este dispositivo y no se envía a ningún sitio.
        </p>
        {status.kind === "running" ? (
          <>
            <progress max={status.duration || 1} value={status.time} className="h-2 w-full accent-accent" aria-label="Progreso" />
            <p className="text-sm tabular-nums">
              {status.duration ? `${clock(status.time)} de ${clock(status.duration)}, a ${amount.format(status.speed)} veces el tiempo real` : "Abriendo el video"}
            </p>
            <button type="button" onClick={() => job.current?.cancel()} className="h-12 rounded-lg bg-felt">Detener</button>
          </>
        ) : (
          <>
            <label className="flex h-12 cursor-pointer items-center justify-center rounded-lg bg-accent font-semibold text-felt focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ink">
              Elegir video
              <input
                type="file"
                accept="video/mp4,video/quicktime,video/webm"
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void start(async () => file, false);
                  e.target.value = "";
                }}
              />
            </label>
            <button type="button" onClick={() => void start(loadDemo, true)} className="h-12 rounded-lg bg-felt">Probar con la demostración</button>
          </>
        )}
        {status.kind === "error" && <p role="alert" className="text-sm text-warn">{status.message}</p>}
        {status.kind === "done" && (
          <p role="status" className="text-sm">
            {hands.length ? `${hands.length} ${hands.length === 1 ? "mano encontrada" : "manos encontradas"} en ${amount.format(status.seconds)} s.` : "No se encontró ninguna mano en el video."}
            {doubts > 0 && ` ${doubts === 1 ? "Hay una carta dudosa, marcada" : `Hay ${doubts} cartas dudosas, marcadas`}: confírmala${doubts === 1 ? "" : "s"} antes de analizar.`}
            {status.demo && ` Cartas correctas: ${status.demo.cardsCorrect} de ${status.demo.cardsExpected}. Acciones: ${status.demo.actionsCorrect} de ${status.demo.actionsExpected}.`}
          </p>
        )}
      </section>
      {status.kind === "done" && hands.length > 0 && <ReviewAll key={source} hands={hands} first={marked} startedAt={startedAt} onDone={onLeaks} />}
      {source && <HandPlayer src={source} hands={hands} videoRef={video} />}
      <ol className="flex flex-col gap-3" aria-label="Manos">
        {hands.map((h, i) => (
          <li key={h.start} className="flex flex-col gap-3 rounded-2xl bg-panel p-4">
            <div className="flex items-center justify-between text-sm text-muted tabular-nums">
              {source ? (
                <button type="button" onClick={() => seek(h.start)} className="-my-2 h-11 text-accent underline underline-offset-4">Ver desde {clock(h.start)}</button>
              ) : (
                <span>{clock(h.start)} a {clock(h.end)}</span>
              )}
              {marked.has(h) && <span className="rounded-full bg-accent/15 px-3 py-1 text-xs font-semibold text-accent" data-testid="marked">Marcada</span>}
              {h.pots.length > 0 && <span>Bote máximo: {amount.format(Math.max(...h.pots.map((p) => p.value)))}</span>}
            </div>
            <HandCards hand={h} onEdit={status.kind === "running" ? undefined : (slot) => { seek(timeOf(h, slot)); setEdit({ start: h.start, slot }); }} />
            <HandLine hand={h} earlier={hands.slice(0, i)} onDecide={(d) => withTables(d, h).catch(() => d).then((x) => onDecide({ ...draftFrom(x, cardsAt(h, d.street)), record: startedAt === null ? undefined : recordOf(h, d.time, startedAt) }))} />
            {h.hero && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-muted">Solo equity:</span>
                {[0, 3, 4, 5].filter((n) => n <= h.board.length).map((n) => (
                  <button key={n} type="button" onClick={() => onStudy(situationAt(h, n))} className="h-11 rounded-lg bg-felt px-4 text-sm">
                    {STREETS[n]}
                  </button>
                ))}
              </div>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}
