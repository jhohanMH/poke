/**
 * Arnés de validación del EV. Resuelve cada situación de validation/spots.json como lo haría la app y
 * compara TODAS las cifras que enseñaría (todas las manos, en todas las decisiones de la calle) con la
 * solución exacta. Si una sola se aparta más de TOLERANCE del bote, o si seguir un veredicto con cifra
 * cuesta más que eso, termina con error y no hay compilación: `npm run build` empieza por aquí.
 *
 * El turn se repite con menos vueltas, como en un móvil lento: ahí hay menos cifras, no peores.
 *
 * npx tsx scripts/validate-ev.mts [--write] [id...]    --write actualiza validation/report.json
 */
import { readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { effortFor } from "../src/solver/effort";
import { judge, TOLERANCE, type Doubt } from "../src/solver/verdict";
import { solve } from "../src/solver/solve";
import { cardName } from "../src/shared/cards";
import { COMBO_A, COMBO_B } from "../src/worker/equity";
import { nodeArms, situation, SPOTS } from "./lib/references";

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
/** Parte de las vueltas que se dan con prisa. */
const HURRY = [0.25, 0.6];
const args = process.argv.slice(2);
const only = args.filter((a) => !a.startsWith("--"));
const arms = nodeArms(Math.max(1, Math.min(4, availableParallelism())));
const pct = (x: number, digits = 2) => `${(100 * x).toFixed(digits)} %`;
const quantile = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0;
const failures: string[] = [];

async function check(spot: (typeof SPOTS)[number], hurry = 1): Promise<Row> {
  const exact = JSON.parse(readFileSync(`validation/exact/${spot.id}.json`, "utf8")) as Exact;
  const { situation: s } = situation(spot);
  const effort = effortFor(s);
  const iterations = Math.round(effort.iterations * hurry);
  const solution = await solve(arms, s, { ...effort, most: iterations });
  const errors: number[] = [];
  const costs: number[] = [];
  const doubts: Record<Doubt, number> = { rare: 0, unsettled: 0, fragile: 0, narrow: 0, huge: 0 };
  let [checked, seen, told] = [0, 0, 0];
  for (const { node, hands, ev } of exact.nodes) {
    const d = solution.decisions.get(node);
    if (!d || d.id.length !== hands) throw new Error(`${spot.id}: la referencia no corresponde a la situación; vuelve a generarla`);
    const truth = ev.map((t) => new Int16Array(new Uint8Array(Buffer.from(t, "base64")).buffer));
    const put = d.moves[0].to;
    for (let h = 0; h < hands; h++) {
      if (!(d.reach[h] > 0)) continue;
      const j = judge(solution, node, d.id[h]);
      const name = () => `${spot.id} (${iterations} vueltas), nodo ${node}, ${cardName(COMBO_B[d.id[h]])}${cardName(COMBO_A[d.id[h]])}`;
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
  return {
    id: spot.id, tuned: !!spot.tuned, iterations: solution.iterations, ms: Math.round(solution.ms), error: solution.error, exactError: exact.error, checked, shown: errors.length,
    mean: mean(errors), p95: quantile(errors, 0.95), max: errors[errors.length - 1] ?? 0, cost: mean(costs), costMax: costs.reduce((a, b) => Math.max(a, b), 0), coverage: told / seen, doubts,
  };
}
const line = (r: Row) => `${r.id.padEnd(20)} ${String(r.iterations).padStart(4)} vueltas ${(r.ms / 1000).toFixed(1).padStart(5)} s | cifra en ${pct(r.coverage, 0).padStart(5)} de las decisiones | ${String(r.shown).padStart(4)} cifras de ${String(r.checked).padStart(4)}: media ${pct(r.mean)}, p95 ${pct(r.p95)}, máx ${pct(r.max)} | veredicto cuesta ${pct(r.cost)} (máx ${pct(r.costMax)}) | sin cifra ${r.doubts.rare} raras, ${r.doubts.unsettled} sin asentar, ${r.doubts.fragile} frágiles, ${r.doubts.narrow} de rango corto, ${r.doubts.huge} enormes`;
const summary = (list: readonly Row[]) => {
  const shown = list.reduce((t, r) => t + r.shown, 0);
  return {
    spots: list.length, checked: list.reduce((t, r) => t + r.checked, 0), shown, mean: list.reduce((t, r) => t + r.mean * r.shown, 0) / (shown || 1),
    max: list.reduce((t, r) => Math.max(t, r.max), 0), costMax: list.reduce((t, r) => Math.max(t, r.costMax), 0), coverage: list.reduce((t, r) => t + r.coverage, 0) / (list.length || 1),
  };
};

const spots = SPOTS.filter((s) => !only.length || only.includes(s.id));
const rows: Row[] = [];
const hurried: Row[] = [];
for (const spot of spots) {
  const street = spot.board.split(" ").length as 3 | 4 | 5;
  rows.push(await check(spot));
  console.log(line(rows[rows.length - 1]));
  if (street === 4) for (const part of HURRY) hurried.push(await check(spot, part));
}
arms.forEach((a) => a.stop());

const street = (r: Row) => SPOTS.find((s) => s.id === r.id)!.board.split(" ").length;
const totals = {
  all: summary(rows), flop: summary(rows.filter((r) => street(r) === 3)), turn: summary(rows.filter((r) => street(r) === 4)), river: summary(rows.filter((r) => street(r) === 5)),
  /** Situaciones que no se miraron al fijar los límites. */
  exam: summary(rows.filter((r) => !r.tuned)), hurried: summary(hurried),
};
console.log("");
for (const [name, t] of [["Flop", totals.flop], ["Turn", totals.turn], ["River", totals.river], ["Todas", totals.all], ["Solo las no usadas para ajustar", totals.exam], ["Turn con prisa", totals.hurried]] as const)
  if (t.spots) console.log(`${name}: ${t.spots} situaciones, ${t.shown} cifras; desviación media ${pct(t.mean)} y máxima ${pct(t.max)} del bote; cifra en ${pct(t.coverage, 0)} de las decisiones; peor veredicto ${pct(t.costMax)}`);
if (args.includes("--write") && !only.length) writeFileSync("validation/report.json", `${JSON.stringify({ tolerance: TOLERANCE, totals, spots: rows, hurried }, (_, v) => (typeof v === "number" && !Number.isInteger(v) ? Number(v.toPrecision(3)) : v), 1)}\n`);
if (failures.length) {
  console.error(`\n${failures.length} fallos de más de ${pct(TOLERANCE)} del bote:\n${failures.slice(0, 40).join("\n")}`);
  process.exit(1);
}
console.log(`\nEn verde: ninguna cifra se aparta, ni ningún veredicto con cifra cuesta, más de ${pct(TOLERANCE)} del bote.`);
