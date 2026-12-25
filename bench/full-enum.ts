import { CATEGORIES, TABLE_BYTES, categoryOf, evaluate7 } from "@/worker/evaluator";
const t = performance.now();
const f = new Map<string, number>(); const h = new Uint32Array(8000); let n = 0;
for (let a = 6; a < 52; a++) for (let b = 5; b < a; b++) for (let c = 4; c < b; c++) for (let d = 3; d < c; d++)
  for (let e = 2; e < d; e++) for (let g = 1; g < e; g++) for (let i = 0; i < g; i++) { h[evaluate7(a, b, c, d, e, g, i)]++; n++; }
const s = (performance.now() - t) / 1000;
h.forEach((v, i) => { if (v) f.set(categoryOf(i), (f.get(categoryOf(i)) ?? 0) + v); });
const expected = [23294460, 58627800, 31433400, 6461620, 6180020, 4047644, 3473184, 224848, 41584];
CATEGORIES.forEach((c, i) => console.log(c, f.get(c), f.get(c) === expected[i] ? "ok" : "ERROR"));
console.log({ n, millonesPorSegundo: +(n / s / 1e6).toFixed(1), tablasKB: +(TABLE_BYTES / 1024).toFixed(1) });
if (CATEGORIES.some((c, i) => f.get(c) !== expected[i])) process.exit(1);
