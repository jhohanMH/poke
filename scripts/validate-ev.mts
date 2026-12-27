/**
 * Arnés de validación del EV. Resuelve cada situación de validation/spots.json como lo haría la app y
 * compara TODAS las cifras que enseñaría (todas las manos, en todas las decisiones de la calle) con la
 * solución exacta. Si una sola se aparta más de TOLERANCE del bote, o si seguir un veredicto con cifra
 * cuesta más que eso, termina con error y no hay compilación: `npm run build` empieza por aquí.
 *
 * También examina el veredicto rápido, que no lleva cifra: en una muestra de decisiones, cuánto cuesta de
 * verdad hacerle caso.
 *
 * La cuenta sale igual, bit a bit, en cualquier equipo y con cualquier reparto entre workers. Por eso el informe
 * lleva la huella de todo lo que decide el resultado (motor, menús, límites, situaciones, soluciones y este
 * archivo) y, si nada de eso ha cambiado, no se repite. Si cambia una coma, se repite entero.
 *
 * npx tsx scripts/validate-ev.mts [--write | --again | --seal] [id...]
 *   --write  lo pasa entero y guarda validation/report.json
 *   --again  lo pasa entero y exige que salga exactamente lo guardado; es lo que hace CI
 *   --seal   solo dice la huella
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { effortFor } from "../src/solver/effort";
import { judge, TOLERANCE, type Doubt } from "../src/solver/verdict";
import type { Situation, Solution } from "../src/solver/situation";
import { LEAST, solve } from "../src/solver/solve";
import { Thinker } from "../src/solver/thinker";
import { cardName } from "../src/shared/cards";
import { COMBO_A, COMBO_B } from "../src/worker/equity";
import { nodeArms, situation, SPOTS } from "./lib/references";
import { sealOf } from "./lib/seal";

interface Exact {
  error: number;
  step: number;
  nodes: { node: number; hands: number; ev: string[] }[];
}
interface Row {
  id: string;
  tuned: boolean;
  iterations: number;
  ms: number;
  /** Lo que ganaría quien conociera la estrategia, en botes: la de la app y la de referencia. */
  error: number;
  exactError: number;
  checked: number;
  shown: number;
  mean: number;
  p95: number;
  max: number;
  /** Lo que cuesta seguir el veredicto cuando va con cifra. */
  cost: number;
  costMax: number;
  /** Parte de las decisiones que aparecen jugando el equilibrio que reciben un veredicto con cifra. */
  coverage: number;
  doubts: Record<Doubt, number>;
}
/** Decisiones por situación en las que se prueba el veredicto rápido, con todas sus vueltas y con las mínimas. */
const QUICK = { hands: 4, least: LEAST.rough } as const;
/** Lo que puede costar hacerle caso, en botes, de media; y en cuántas decisiones puede pasar de TOLERANCE. */
const FOLLOW = { mean: 0.002, often: 0.03 } as const;
const args = process.argv.slice(2);
const only = args.filter((a) => !a.startsWith("--"));
const REPORT = "validation/report.json";
const seal = sealOf("scripts/validate-ev.mts");
if (args.includes("--seal")) {
  console.log(seal);
  process.exit(0);
}
const saved = existsSync(REPORT) ? (JSON.parse(readFileSync(REPORT, "utf8")) as Report) : null;
if (saved?.seal === seal && !args.length) {
  show(saved);
  console.log(`\nEn verde: ya se examinó con este mismo motor, menús, límites y situaciones (huella ${seal.slice(0, 12)}). Para repetirlo: npm run validate -- --again`);
  process.exit(0);
}
const arms = nodeArms(Math.max(1, Math.min(4, availableParallelism())));
// Uno para cada esfuerzo: si compartieran memoria, el de pocas vueltas devolvería lo que ya resolvió el otro.
const thinkers = { full: new Thinker(() => arms), least: new Thinker(() => arms, QUICK.least) };
const quantile = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0;
const failures: string[] = [];

async function check(spot: (typeof SPOTS)[number]): Promise<{ row: Row; solution: Solution }> {
  const exact = JSON.parse(readFileSync(`validation/exact/${spot.id}.json`, "utf8")) as Exact;
  const { situation: s } = situation(spot);
  const solution = await solve(arms, s, effortFor(s));
  const errors: number[] = [];
  const costs: number[] = [];
  const doubts: Record<Doubt, number> = { early: 0, rare: 0, unsettled: 0, fragile: 0, narrow: 0, huge: 0 };
  let [checked, seen, told] = [0, 0, 0];
  for (const { node, hands, ev } of exact.nodes) {
    const d = solution.decisions.get(node);
    if (!d || d.id.length !== hands) throw new Error(`${spot.id}: la referencia no corresponde a la situación; vuelve a generarla`);
    const truth = ev.map((t) => new Int16Array(new Uint8Array(Buffer.from(t, "base64")).buffer));
    const put = d.moves[0].to;
    for (let h = 0; h < hands; h++) {
      if (!(d.reach[h] > 0)) continue;
      const j = judge(solution, node, d.id[h]);
      const name = () => `${spot.id}, nodo ${node}, ${cardName(COMBO_B[d.id[h]])}${cardName(COMBO_A[d.id[h]])}`;
      const real = truth.map((t, m) => (t[h] === -32768 ? NaN : d.moves[m].kind === "fold" ? 0 : t[h] * exact.step * s.pot + put));
      j.options.forEach((o, m) => {
        if (o.move.kind === "fold" || Number.isNaN(real[m])) return;
        checked++;
        if (o.doubt) return void doubts[o.doubt]++;
        const off = Math.abs(o.ev! - real[m]) / j.pot;
        errors.push(off);
        if (off > TOLERANCE) failures.push(`${name()}, ${o.move.kind} ${o.move.to.toFixed(2)}: ${o.ev!.toFixed(2)} en vez de ${real[m].toFixed(2)} (${pct(off)} del bote; llega ${pct(Math.min(j.rival, j.mine, o.usage))}, duda ${pct(d.doubt[m][h] / j.pot)})`);
      });
      const weight = d.reach[h] * d.against[h];
      seen += weight;
      if (j.options[j.basis].ev === null) continue;
      told += weight;
      if (Number.isNaN(real[j.pick])) continue;
      const cost = (Math.max(...real.filter((x) => !Number.isNaN(x))) - real[j.pick]) / j.pot;
      costs.push(cost);
      if (cost > TOLERANCE) failures.push(`${name()}: el veredicto (${j.options[j.pick].move.kind} ${j.options[j.pick].move.to.toFixed(2)}) cuesta ${pct(cost)} del bote`);
    }
  }
  errors.sort((a, b) => a - b);
  const mean = (x: number[]) => x.reduce((t, v) => t + v, 0) / (x.length || 1);
  const row: Row = {
    id: spot.id, tuned: !!spot.tuned, iterations: solution.iterations, ms: Math.round(solution.ms), error: solution.error, exactError: exact.error, checked, shown: errors.length,
    mean: mean(errors), p95: quantile(errors, 0.95), max: errors[errors.length - 1] ?? 0, cost: mean(costs), costMax: costs.reduce((a, b) => Math.max(a, b), 0), coverage: told / seen, doubts,
  };
  return { row, solution };
}
/** EV exacto de cada jugada en cada decisión y mano de la referencia. NaN donde no se calculó. */
function truths(exact: Exact, s: Situation, solution: Solution) {
  return exact.nodes.flatMap(({ node, ev }) => {
    const d = solution.decisions.get(node)!;
    const tables = ev.map((t) => new Int16Array(new Uint8Array(Buffer.from(t, "base64")).buffer));
    return Array.from(d.id, (id, h) => ({ node, id, seat: d.player, weight: d.reach[h] * d.against[h], real: tables.map((t, m) => (t[h] === -32768 ? NaN : d.moves[m].kind === "fold" ? 0 : t[h] * exact.step * s.pot + d.moves[0].to)) }));
  }).filter((x) => x.weight > 0 && x.real.every((v) => !Number.isNaN(v)));
}

interface QuickRow {
  id: string;
  ms: number;
  costs: number[];
}
/** El veredicto rápido tal como lo pide la app, con mi mano exacta y las demás agrupadas. */
async function quick(spot: (typeof SPOTS)[number], known: Solution, how: keyof typeof thinkers): Promise<QuickRow> {
  const exact = JSON.parse(readFileSync(`validation/exact/${spot.id}.json`, "utf8")) as Exact;
  const { situation: s } = situation(spot, "rough");
  const all = truths(exact, s, known);
  const total = all.reduce((t, x) => t + x.weight, 0);
  const costs: number[] = [];
  let ms = 0;
  for (let k = 0; k < QUICK.hands; k++) {
    // Muestra sistemática: cada decisión sale tantas veces como aparece jugando el equilibrio.
    let left = ((k + 0.37) / QUICK.hands) * total;
    const pick = all.find((x) => (left -= x.weight) <= 0) ?? all[0];
    const { group, ...effort } = effortFor(s, "rough");
    const solution = await thinkers[how].solve(s, { ...effort, thin: group ? { seat: pick.seat, hero: pick.id } : undefined });
    const j = judge(solution, pick.node, pick.id);
    ms += solution.ms;
    costs.push((Math.max(...pick.real) - pick.real[j.pick]) / j.pot);
  }
  return { id: spot.id, ms: Math.round(ms / QUICK.hands), costs };
}
function quickly(list: readonly QuickRow[]) {
  const costs = list.flatMap((r) => r.costs);
  return { decisions: costs.length, mean: costs.reduce((a, b) => a + b, 0) / (costs.length || 1), often: costs.filter((c) => c > TOLERANCE).length / (costs.length || 1), max: Math.max(0, ...costs), ms: Math.max(0, ...list.map((r) => r.ms)) };
}

const line = (r: Row) => `${r.id.padEnd(20)} ${String(r.iterations).padStart(4)} vueltas ${(r.ms / 1000).toFixed(1).padStart(5)} s | cifra en ${pct(r.coverage, 0).padStart(5)} de las decisiones | ${String(r.shown).padStart(4)} cifras de ${String(r.checked).padStart(4)}: media ${pct(r.mean)}, p95 ${pct(r.p95)}, máx ${pct(r.max)} | veredicto cuesta ${pct(r.cost)} (máx ${pct(r.costMax)}) | sin cifra ${r.doubts.rare} raras, ${r.doubts.unsettled} sin asentar, ${r.doubts.fragile} frágiles, ${r.doubts.narrow} de rango corto, ${r.doubts.huge} enormes`;
function summary(list: readonly Row[]) {
  const shown = list.reduce((t, r) => t + r.shown, 0);
  return {
    spots: list.length, checked: list.reduce((t, r) => t + r.checked, 0), shown, mean: list.reduce((t, r) => t + r.mean * r.shown, 0) / (shown || 1),
    max: list.reduce((t, r) => Math.max(t, r.max), 0), costMax: list.reduce((t, r) => Math.max(t, r.costMax), 0), coverage: list.reduce((t, r) => t + r.coverage, 0) / (list.length || 1),
  };
}
interface Report {
  /** Huella con la que se examinó; null si no pasó. */
  seal: string | null;
  tolerance: number;
  totals: Record<"all" | "flop" | "turn" | "river" | "exam", ReturnType<typeof summary>>;
  quick: Record<"flop" | "turn" | "river" | "least", ReturnType<typeof quickly>>;
  spots: Row[];
}
function pct(x: number, digits = 2) {
  return `${(100 * x).toFixed(digits)} %`;
}
function show({ totals, quick }: Pick<Report, "totals" | "quick">) {
  console.log("");
  for (const [name, t] of [["Flop", totals.flop], ["Turn", totals.turn], ["River", totals.river], ["Todas", totals.all], ["Solo las no usadas para ajustar", totals.exam]] as const)
    if (t.spots) console.log(`${name}: ${t.spots} situaciones, ${t.shown} cifras; desviación media ${pct(t.mean)} y máxima ${pct(t.max)} del bote; cifra en ${pct(t.coverage, 0)} de las decisiones; peor veredicto ${pct(t.costMax)}`);
  for (const [name, v] of [["en el flop", quick.flop], ["en el turn", quick.turn], ["en el river", quick.river], [`en el flop con ${LEAST.rough} vueltas`, quick.least]] as const)
    if (v.decisions) console.log(`Veredicto rápido ${name}: hacerle caso cuesta de media ${pct(v.mean, 3)} del bote; más del ${pct(TOLERANCE, 0)} en ${pct(v.often, 1)} de ${v.decisions} decisiones; hasta ${(v.ms / 1000).toFixed(2)} s por situación`);
}

const spots = SPOTS.filter((s) => !only.length || only.includes(s.id));
const rows: Row[] = [];
const fast: Record<"full" | "least", QuickRow[]> = { full: [], least: [] };
for (const spot of spots) {
  const street = spot.board.split(" ").length as 3 | 4 | 5;
  const { row, solution } = await check(spot);
  rows.push(row);
  console.log(line(row));
  fast.full.push(await quick(spot, solution, "full"));
  if (street === 3) fast.least.push(await quick(spot, solution, "least"));
}
arms.forEach((a) => a.stop());

const street = (r: { id: string }) => SPOTS.find((s) => s.id === r.id)!.board.split(" ").length;
const totals = {
  all: summary(rows), flop: summary(rows.filter((r) => street(r) === 3)), turn: summary(rows.filter((r) => street(r) === 4)), river: summary(rows.filter((r) => street(r) === 5)),
  /** Situaciones que no se miraron al fijar los límites. */
  exam: summary(rows.filter((r) => !r.tuned)),
};
const verdicts = Object.fromEntries(([["flop", 3], ["turn", 4], ["river", 5]] as const).map(([name, n]) => [name, quickly(fast.full.filter((r) => street(r) === n))])) as Record<"flop" | "turn" | "river", ReturnType<typeof quickly>>;
const quickTotals = { ...verdicts, least: quickly(fast.least) };
show({ totals, quick: quickTotals });
if (!only.length) for (const [name, v] of Object.entries(verdicts)) if (v.mean > FOLLOW.mean || v.often > FOLLOW.often) failures.push(`el veredicto rápido en el ${name} cuesta demasiado`);

const short = (_: string, v: unknown) => (typeof v === "number" && !Number.isInteger(v) ? Number(v.toPrecision(3)) : v);
const report = JSON.stringify({ seal: failures.length ? null : seal, tolerance: TOLERANCE, totals, quick: quickTotals, spots: rows } satisfies Report, short, 1);
if (args.includes("--write") && !only.length) writeFileSync(REPORT, `${report}\n`);
if (failures.length) {
  console.error(`\n${failures.length} fallos de más de ${pct(TOLERANCE)} del bote:\n${failures.slice(0, 40).join("\n")}`);
  process.exit(1);
}
if (args.includes("--again") && !only.length) {
  // Lo único que puede cambiar de un equipo a otro es lo que tarda.
  const timeless = (text: string) => text.replace(/"ms": \d+/g, '"ms": 0');
  if (timeless(report) !== timeless(readFileSync(REPORT, "utf8").trimEnd())) {
    console.error(`\nPasa, pero ${REPORT} no es de este código o no da lo mismo en este equipo: npm run validate -- --write`);
    process.exit(1);
  }
  console.log(`\nIdéntico a ${REPORT}, cifra a cifra.`);
}
console.log(`\nEn verde: ninguna cifra se aparta, ni ningún veredicto con cifra cuesta, más de ${pct(TOLERANCE)} del bote.`);
