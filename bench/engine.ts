/** Compara motores. Uso: npx tsx bench/engine.ts [ruta.wasm ...] */
import { readFileSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { basename } from "node:path";
import { computeEquity } from "@/worker/equity";
import { CARD_KEY, FLUSH_TABLE, HASH_OFFSETS, HASH_SLOTS, evaluate7 } from "@/worker/evaluator";
import { reference7 } from "../tests/reference";

export function percentiles(run: () => unknown, times: number) {
  for (let i = 0; i < Math.min(20, times); i++) run();
  const t: number[] = [];
  for (let i = 0; i < times; i++) {
    const s = performance.now();
    run();
    t.push(performance.now() - s);
  }
  t.sort((a, b) => a - b);
  const p = (q: number) => +t[Math.min(times - 1, Math.floor(q * times))].toFixed(2);
  return { p50: p(0.5), p95: p(0.95), p99: p(0.99) };
}

const hero = [51, 46] as const; // As Kh
const flop = [0, 21, 34];
const out: Record<string, unknown> = {
  cpu: cpus()[0].model,
  node: process.version,
  nota: "Milisegundos en un servidor x86. No predicen un móvil.",
};
const one = { villains: [null], targetStdError: 0, timeBudgetMs: 1e9 };
const mc = (n: number, v = 1) => () =>
  computeEquity({ hero, board: [], ...one, villains: Array(v).fill(null), minSamples: n, maxSamples: n });
out.typescript = {
  mc10k: percentiles(mc(10_000), 300),
  mc10k_8rivales: percentiles(mc(10_000, 8), 200),
  mc100k: percentiles(mc(100_000), 60),
  exactoFlop: percentiles(() => computeEquity({ hero, board: flop, ...one }), 60),
  exactoTurn: percentiles(() => computeEquity({ hero, board: [...flop, 9], ...one }), 200),
  exactoRiver: percentiles(() => computeEquity({ hero, board: [...flop, 9, 14], ...one }), 200),
};
out.equityFlopTs = Math.round(computeEquity({ hero, board: flop, ...one }).equity * 1e6);
let s = performance.now();
for (let i = 0; i < 20_000; i++) reference7([51, 46, 0, 21, 34, 9 + (i % 10), 1]);
const naive = 20_000 / (performance.now() - s) / 1000;
s = performance.now();
let acc = 0;
for (let i = 0; i < 2e7; i++) acc += evaluate7(51, 46, 0, 21, 34, 9 + (i % 10), 1);
out.evaluacionesPorSegundoMillones = {
  ingenuo21Combinaciones: +naive.toFixed(2),
  tablas: +(2e7 / (performance.now() - s) / 1000).toFixed(0),
  control: acc > 0,
};
type Exports = Record<"slots" | "offsets" | "flush" | "keys", () => number> & {
  memory: WebAssembly.Memory;
  monte_carlo(a: number, b: number, p: number, n: number): number;
  exact_flop(a: number, b: number, c: number, d: number, e: number): number;
};
for (const file of process.argv.slice(2)) {
  const bytes = readFileSync(file);
  const w = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports as unknown as Exports;
  new Uint16Array(w.memory.buffer, w.slots()).set(HASH_SLOTS);
  new Int32Array(w.memory.buffer, w.offsets()).set(HASH_OFFSETS);
  new Uint16Array(w.memory.buffer, w.flush()).set(FLUSH_TABLE);
  new Int32Array(w.memory.buffer, w.keys()).set(CARD_KEY);
  out[basename(file)] = {
    bytes: bytes.length,
    mc10k: percentiles(() => w.monte_carlo(51, 46, 1, 10_000), 300),
    mc10k_8rivales: percentiles(() => w.monte_carlo(51, 46, 8, 10_000), 200),
    mc100k: percentiles(() => w.monte_carlo(51, 46, 1, 100_000), 60),
    exactoFlop: percentiles(() => w.exact_flop(51, 46, 0, 21, 34), 60),
    equityFlop: w.exact_flop(51, 46, 0, 21, 34),
  };
}
writeFileSync("bench/engine-results.json", JSON.stringify(out, null, 1) + "\n");
console.log(JSON.stringify(out, null, 1));
