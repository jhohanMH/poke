/**
 * Reproduce las grabaciones con el código de la app y compara con la verdad de referencia.
 * Uso: npx tsx scripts/evaluate-recordings.mts v1.mp4 v2.mp4 mosaicos_v1 mosaicos_v2 asientos_v1 asientos_v2
 */
import { writeFileSync } from "node:fs";
import { cardName, parseCards, SLOTS } from "@/shared/cards";
import { AmountReader, parseAmount } from "@/vision/amount-reader";
import { TILES, type Pixels } from "@/vision/atlas";
import { confidenceOf, doubtsOf } from "@/vision/hand-tracker";
import { CardReader } from "@/vision/card-reader";
import { BCPOKER_MOBILE } from "@/vision/profiles/bcpoker-mobile";
import { RecordingAnalyzer } from "@/vision/recording-analyzer";
import { atlasAt, storedAtlases } from "./lib/atlas-stream";
import { expected, pool, seatCode, sha256, truth } from "./lib/dataset";

const files: Record<string, string> = { v1: process.argv[2], v2: process.argv[3] };
const dirs: Record<string, string> = { v1: process.argv[4], v2: process.argv[5] };
const seatDirs: Record<string, string> = { v1: process.argv[6], v2: process.argv[7] };
const fps = 10;
const { rois } = BCPOKER_MOBILE;
const DEV_END = 489;
const names = (cs: readonly (number | null)[]) => cs.map((c) => (c === null ? "--" : cardName(c))).join(" ");

for (const [id, f] of Object.entries(files))
  if ((await sha256(f)) !== truth.recordings[id].sha256) throw new Error(`${id}: el archivo no es el anotado`);

// 1. Fotogramas anotados: lectura aislada, sin ayuda temporal.
const blank = () => ({ cardsShown: 0, correct: 0, missed: 0, wrong: 0, emptySlots: 0, falsePositives: 0 });
const still = { dev: blank(), val: blank() };
const problems: string[] = [];
const reader = new CardReader(BCPOKER_MOBILE.cards);
const views = truth.hands.flatMap((h) => Object.entries(h.seen).map(([t, n]) => ({ h, t: +t, n })));
await pool(views, async ({ h, t, n }) => {
  const px = await atlasAt(files[h.rec], t, rois);
  const s = still[h.split];
  expected(h, n).forEach((want, i) => {
    const { card } = reader.read(px, TILES[SLOTS[i]]);
    if (want === null) {
      s.emptySlots++;
      if (card !== null) s.falsePositives++;
    } else {
      s.cardsShown++;
      if (card === want) s.correct++;
      else if (card === null) s.missed++;
      else s.wrong++;
    }
    if (card !== want) problems.push(`${h.id} ${t}s ${SLOTS[i]}: ${names([want])} -> ${names([card])}`);
  });
});

const amounts = new AmountReader(BCPOKER_MOBILE.digits);
const money = { dev: { n: 0, correct: 0, rejected: 0, wrong: 0 }, val: { n: 0, correct: 0, rejected: 0, wrong: 0 } };
const amountViews = (["pots", "stacks"] as const).flatMap((k) =>
  Object.entries(truth[k]).flatMap(([rec, m]) => Object.entries(m).map(([t, s]) => ({ k, rec, t: +t, s }))),
);
await pool(amountViews, async ({ k, rec, t, s }) => {
  const px = await atlasAt(files[rec], t, rois);
  const got = k === "pots" ? amounts.read(px, TILES.pot, "yellow") : amounts.read(px, TILES.stack, "white");
  const m = money[(rec === "v1" && t < DEV_END) || (rec === "v2" && t < 60) ? "dev" : "val"];
  m.n++;
  if (got === parseAmount(s)) m.correct++;
  else {
    if (got === null) m.rejected++;
    else m.wrong++;
    problems.push(`${rec} ${t}s ${k}: ${s} -> ${got}`);
  }
});

// 2. Grabación completa: ninguna carta aceptada puede ser ajena a la mano en curso.
const stream = { dev: { frames: 0, accepted: 0, wrong: 0 }, val: { frames: 0, accepted: 0, wrong: 0 }, outsideHands: { frames: 0, accepted: 0 } };
const latency: number[] = [];
const recovered: Record<string, unknown>[] = [];
const memory: number[] = [];
const sheet = () => ({ hands: 0, exact: 0, button: 0, actions: 0, actionsRight: 0, extraActions: 0, inferredChecks: 0, shown: 0, shownRight: 0, shownWrong: 0, winners: 0, winnersRight: 0, winnersWrong: 0, flagged: 0 });
const tables = { dev: sheet(), val: sheet() };
const seatMs: number[] = [];
/** Confianza de cada carta con el video tal cual y con un círculo opaco que tapa el índice de una zona todo el rato. */
const trust = () => ({ cards: 0, right: 0, marked: 0, wrongUnmarked: 0, lostUnmarked: 0, lowest: 1 });
const confidence = { clean: { dev: trust(), val: trust() }, covered: { dev: trust(), val: trust() } };
function covered(px: Pixels, slot: number): Pixels {
  const t = TILES[SLOTS[slot]];
  const data = px.data.slice();
  for (let y = 0; y < t.height; y++)
    for (let x = 0; x < t.width; x++) if (Math.hypot(x - 38, y - 55) < 36) data.set([240, 180, 40, 255], ((t.y + y) * px.width + t.x + x) * 4);
  return { ...px, data };
}
await pool(Object.keys(files), async (rec) => {
  const analyzer = new RecordingAnalyzer();
  const spoiled = SLOTS.map(() => new RecordingAnalyzer());
  const hands = truth.hands.filter((h) => h.rec === rec);
  const strips = storedAtlases(seatDirs[rec], BCPOKER_MOBILE.strips);
  let seats = await strips.next();
  for await (const { time, pixels } of storedAtlases(dirs[rec])) {
    while (!seats.done && seats.value.time < time - 0.05) seats = await strips.next();
    const now = !seats.done && Math.abs(seats.value.time - time) < 0.05 ? seats.value.pixels : null;
    const start = performance.now();
    const { readings } = analyzer.push(pixels, time, now);
    (now ? seatMs : latency).push(performance.now() - start);
    spoiled.forEach((a, i) => a.push(covered(pixels, i), time));
    if (latency.length % 500 === 0) memory.push(process.memoryUsage().heapUsed / 1048576);
    const hand = hands.find((h) => time >= h.from && time < h.to);
    const got = readings.map((r) => r.card);
    if (!hand) {
      stream.outsideHands.frames++;
      stream.outsideHands.accepted += got.filter((c) => c !== null).length;
      if (got.some((c) => c !== null)) problems.push(`${rec} ${time.toFixed(1)}s fuera de mano: ${names(got)}`);
      continue;
    }
    const s = stream[hand.split];
    s.frames++;
    expected(hand, 5).forEach((want, i) => {
      if (got[i] === null) return;
      s.accepted++;
      if (got[i] !== want) {
        s.wrong++;
        problems.push(`${rec} ${time.toFixed(1)}s ${SLOTS[i]}: ${names([want])} -> ${names([got[i]])}`);
      }
    });
  }
  // 3. Manos reconstruidas de principio a fin.
  for (const h of hands) {
    const found = analyzer.hands.filter((r) => r.start < h.to && r.end > h.from);
    const r = found[0];
    const ok = found.length === 1 && names(r.hero ?? []) === names(parseCards(h.hero)) && names(r.board) === names(parseCards(h.board)) && !r.conflicts;
    recovered.push({
      id: h.id, split: h.split, ok, hero: r && names(r.hero ?? []), board: r && names(r.board),
      start: r?.start, end: r?.end, streets: r?.streets.map((e) => `${e.cards}@${e.time.toFixed(1)}`).join(" "),
      pots: r?.pots.map((p) => p.value).join(" "),
    });
  }
  // 4. Confianza: ninguna carta equivocada o perdida puede quedarse sin marcar.
  for (const h of hands) {
    const want = expected(h, 5);
    [analyzer, ...spoiled].forEach((a, k) => {
      const found = a.hands.filter((r) => r.start < h.to && r.end > h.from);
      const doubts = found[0] ? doubtsOf(found[0]) : [];
      const s = confidence[k ? "covered" : "clean"][h.split];
      want.forEach((card, i) => {
        if (card === null || (k && i !== k - 1)) return;
        const e = found.length === 1 ? found[0].evidence[i] : null;
        s.cards++;
        if (e) s.lowest = Math.min(s.lowest, +confidenceOf(e).toFixed(3));
        if (e?.card === card) s.right++;
        if (doubts.includes(i)) s.marked++;
        else if (!e) s.lostUnmarked++;
        else if (e.card !== card) s.wrongUnmarked++;
        if (doubts.includes(i) && !k) problems.push(`${h.id} ${SLOTS[i]}: dudosa sin estarlo, ${e!.agree} de ${e!.seen}`);
      });
    });
  }
  // 5. Botón, acciones, cartas enseñadas y ganadores.
  const finished = analyzer.finish();
  for (const h of hands) {
    const want = truth.tables[h.id];
    if (!want) continue;
    const t = finished.find((r) => r.start < h.to && r.end > h.from)?.table;
    const s = tables[h.split];
    s.hands++;
    if (!t) {
      problems.push(`${h.id}: sin mesa`);
      continue;
    }
    if (t.problems.length) s.flagged++;
    const LETTER = { check: "x", call: "c", bet: "b", raise: "r", fold: "f" } as const;
    let good = seatCode(t.dealer) === want.button;
    if (good) s.button++;
    for (const street of [0, 3, 4, 5] as const) {
      const list = (want[street] ?? "").split(", ").filter(Boolean);
      const got = t.actions.filter((a) => a.street === street);
      s.actions += list.length;
      s.extraActions += Math.max(0, got.length - list.length);
      s.inferredChecks += got.filter((a) => a.inferred && a.kind === "check").length;
      if (got.length !== list.length) good = false;
      list.forEach((text, i) => {
        const [, who, kind, amount] = /^(\w+) ([xcbrf])([\d.]*)$/.exec(text)!;
        const a = got[i];
        // Un montón de cinco cifras se enseña redondeado: se admite esa diferencia.
        const ok = a && seatCode(a.seat) === who && LETTER[a.kind] === kind && (!amount || Math.abs(a.to - Number(amount)) <= 0.005 * Number(amount));
        if (ok) s.actionsRight++;
        else {
          good = false;
          problems.push(`${h.id} calle ${street} acción ${i + 1}: ${text} -> ${a ? `${seatCode(a.seat)} ${LETTER[a.kind]}${a.to}` : "nada"}`);
        }
      });
    }
    const seen = new Map(t.shown.map((x) => [seatCode(x.seat), x.cards.map(cardName).join(" ")]));
    for (const [who, text] of Object.entries(want.shown)) {
      s.shown++;
      const cards = parseCards(text).map(cardName).join(" ");
      if (seen.get(who) === cards) s.shownRight++;
      else if (seen.has(who)) s.shownWrong++;
      if (seen.get(who) !== cards) problems.push(`${h.id} enseña ${who}: ${cards} -> ${seen.get(who) ?? "nada"}`);
    }
    s.shownWrong += [...seen.keys()].filter((who) => !(who in want.shown)).length;
    const won = t.winners.map((w) => seatCode(w.seat));
    s.winners += want.winners.length;
    s.winnersRight += want.winners.filter((w) => won.includes(w)).length;
    s.winnersWrong += won.filter((w) => !want.winners.includes(w)).length;
    if (want.winners.some((w) => !won.includes(w))) problems.push(`${h.id}: gana ${want.winners.join()} -> ${won.join() || "nadie"}`);
    if (good) s.exact++;
  }
  const extra = analyzer.hands.filter((r) => !hands.some((h) => r.start < h.to && r.end > h.from));
  if (extra.length) problems.push(`${rec}: ${extra.length} manos inexistentes`);
}, 1);

latency.sort((a, b) => a - b);
seatMs.sort((a, b) => a - b);
const q = (p: number) => +latency[Math.floor(p * (latency.length - 1))].toFixed(2);
recovered.sort((a, b) => String(a.id).localeCompare(String(b.id)));
const result = {
  fps, still, money, stream, tables,
  hands: { dev: `${recovered.filter((r) => r.split === "dev" && r.ok).length}/${recovered.filter((r) => r.split === "dev").length}`, val: `${recovered.filter((r) => r.split === "val" && r.ok).length}/${recovered.filter((r) => r.split === "val").length}` },
  confidence,
  latencyMs: { p50: q(0.5), p95: q(0.95), p99: q(0.99), note: "Solo análisis del mosaico, Node en servidor x86; no incluye decodificar" },
  withSeatsMs: { p50: +seatMs[seatMs.length >> 1].toFixed(2), p95: +seatMs[Math.floor(0.95 * (seatMs.length - 1))].toFixed(2), note: "Uno de cada dos fotogramas lee además los nueve asientos" },
  heapMb: { first: +memory[0]?.toFixed(0), last: +memory[memory.length - 1]?.toFixed(0), max: +Math.max(...memory).toFixed(0) },
  recovered, problems: problems.slice(0, 80),
};
writeFileSync("research/bcpoker/benchmarks/recordings-results.json", JSON.stringify(result, null, 1) + "\n");
console.log(JSON.stringify({ ...result, recovered: undefined }, null, 1));
for (const r of recovered) console.log(Object.values(r).join(" | "));
