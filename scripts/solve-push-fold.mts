/**
 * Resuelve el juego restringido all-in o fold mano a mano (ciegas 0,5/1, sin ante, EV en fichas)
 * y genera src/gto/data/push-fold.json. Guarda además la equity de las 169 manos entre sí en
 * src/gto/data/preflop-equity.json, que usa src/gto/table-push-fold.ts. Uso: npx tsx scripts/solve-push-fold.mts
 */
import { fork } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { COMBO_A, COMBO_B } from "@/worker/equity";
import { evaluate7 } from "@/worker/evaluator";
import { createRng } from "@/worker/rng";
import { CLASS_COMBOS, CLASS_OF_COMBO } from "@/gto/hand-index";

const SAMPLES = 100_000;
const THREADS = 4;
const combosOf: number[][] = Array.from({ length: 169 }, () => []);
CLASS_OF_COMBO.forEach((c, i) => combosOf[c].push(i));

function pairEquity(i: number, j: number) {
  const next = createRng(i * 169 + j + 1);
  const pick = (n: number) => ((next() * n) / 4294967296) | 0;
  const deals: number[][] = [];
  for (const x of combosOf[i])
    for (const y of combosOf[j]) {
      const c = [COMBO_A[x], COMBO_B[x], COMBO_A[y], COMBO_B[y]];
      if (new Set(c).size === 4) deals.push(c);
    }
  const used = new Uint8Array(52);
  const b = [0, 0, 0, 0, 0];
  let score = 0;
  for (let n = 0; n < SAMPLES; n++) {
    const d = deals[n % deals.length];
    used.fill(0);
    for (const c of d) used[c] = 1;
    for (let k = 0; k < 5; ) {
      const c = pick(52);
      if (!used[c]) {
        used[c] = 1;
        b[k++] = c;
      }
    }
    const h = evaluate7(d[0], d[1], b[0], b[1], b[2], b[3], b[4]);
    const v = evaluate7(d[2], d[3], b[0], b[1], b[2], b[3], b[4]);
    score += h > v ? 2 : h === v ? 1 : 0;
  }
  return [score / (2 * SAMPLES), deals.length];
}

if (process.argv[2] === "child") {
  const me = Number(process.argv[3]);
  const rows: number[][] = [];
  let k = 0;
  for (let i = 0; i < 169; i++) for (let j = i; j < 169; j++) if (k++ % THREADS === me) rows.push([i, j, ...pairEquity(i, j)]);
  process.send!(rows, () => process.exit(0));
} else {
  const parts = await Promise.all(
    Array.from({ length: THREADS }, (_, t) =>
      new Promise<number[][]>((ok, ko) => {
        const p = fork(fileURLToPath(import.meta.url), ["child", String(t)], { execArgv: process.execArgv });
        p.on("message", (m) => ok(m as number[][]));
        p.on("error", ko);
      }),
    ),
  );
  const eq = new Float64Array(169 * 169);
  const ways = new Float64Array(169 * 169);
  for (const [i, j, e, w] of parts.flat()) {
    eq[i * 169 + j] = i === j ? 0.5 : e;
    eq[j * 169 + i] = i === j ? 0.5 : 1 - e;
    ways[i * 169 + j] = ways[j * 169 + i] = w;
  }

  // Frente a una mano cualquiera, para ordenar las 169 manos.
  const versusRandom = Array.from({ length: 169 }, (_, i) => {
    let s = 0;
    let w = 0;
    for (let j = 0; j < 169; j++) {
      s += eq[i * 169 + j] * ways[i * 169 + j];
      w += ways[i * 169 + j];
    }
    return s / w;
  });

  const solve = (stack: number) => {
    const push = new Float64Array(169).fill(1);
    const call = new Float64Array(169).fill(1);
    const totalWays = ways.reduce((a, b) => a + b, 0);
    const gains = () => {
      // Diferencia de EV (en bb, ponderada por reparto) entre actuar y retirarse.
      const gp = new Float64Array(169);
      const gc = new Float64Array(169);
      for (let i = 0; i < 169; i++)
        for (let j = 0; j < 169; j++) {
          const w = ways[i * 169 + j];
          const allIn = (2 * eq[i * 169 + j] - 1) * stack;
          gp[i] += w * (call[j] * allIn + (1 - call[j]) + 0.5);
          gc[j] += w * push[i] * (-allIn + 1);
        }
      return { gp, gc };
    };
    let exploit = Infinity;
    let rounds = 0;
    // Juego ficticio con media ponderada: converge en juegos de suma cero de dos jugadores.
    for (let t = 1; t <= 60_000; t++) {
      const { gp, gc } = gains();
      if (t % 50 === 0) {
        let e = 0;
        for (let i = 0; i < 169; i++) {
          e += Math.max(gp[i], 0) - push[i] * gp[i];
          e += Math.max(gc[i], 0) - call[i] * gc[i];
        }
        exploit = e / totalWays;
        rounds = t;
        if (exploit < 2e-4) break;
      }
      const step = 2 / (t + 2);
      for (let i = 0; i < 169; i++) {
        push[i] += step * ((gp[i] > 0 ? 1 : 0) - push[i]);
        call[i] += step * ((gc[i] > 0 ? 1 : 0) - call[i]);
      }
    }
    return { push, call, exploit, rounds };
  };

  const stacks = [...Array.from({ length: 17 }, (_, i) => 2 + i * 0.5), 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];
  const pct = (a: Float64Array) => Array.from(a, (x) => Math.round(x * 100));
  const out = {
    source: "Cálculo propio: scripts/solve-push-fold.mts",
    game: "Mano a mano, ciegas 0,5/1, sin ante, SB solo all-in o fold, EV en fichas",
    samplesPerMatchup: SAMPLES,
    versusRandom: versusRandom.map((x) => +x.toFixed(4)),
    stacks: stacks.map((stack) => {
      const r = solve(stack);
      const cover = (a: Float64Array) => a.reduce((s, x, i) => s + x * CLASS_COMBOS[i], 0) / 13.26;
      console.log(stack, "push", cover(r.push).toFixed(1), "call", cover(r.call).toFixed(1), "expl", r.exploit.toExponential(1), r.rounds);
      return { stack, exploitabilityBb: +r.exploit.toFixed(5), push: pct(r.push), call: pct(r.call) };
    }),
  };
  mkdirSync("src/gto/data", { recursive: true });
  // Triángulo superior en enteros de 16 bits: 28 KB para las 14.365 parejas de manos.
  const packed = new Uint16Array((169 * 170) / 2);
  for (let i = 0, k = 0; i < 169; i++) for (let j = i; j < 169; j++) packed[k++] = Math.round(eq[i * 169 + j] * 65535);
  writeFileSync("src/gto/data/preflop-equity.json", JSON.stringify({ samplesPerMatchup: SAMPLES, upperTriangle: Buffer.from(packed.buffer).toString("base64") }) + "\n");
  writeFileSync("src/gto/data/push-fold.json", JSON.stringify(out) + "\n");
}
