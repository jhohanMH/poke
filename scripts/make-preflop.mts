/**
 * Calcula las tablas preflop y las guarda en src/gto/data/preflop/. De 3 a 20 minutos por tabla con 4 núcleos.
 *
 * cargo build --release --manifest-path engine/Cargo.toml && npx tsx scripts/make-preflop.mts [id...] [--pack carpeta]
 *
 * Con --pack no calcula: empaqueta las salidas `<id>.txt` que haya en esa carpeta.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { preflopEquity } from "../src/gto/table-push-fold";

/** Formatos medidos en grabaciones de BCPoker: los torneos llevan un ante de 1/8 de ciega por jugador; el cash, no. */
const TABLES = [
  ...([[100, 2.3], [60, 2.2], [40, 2.1], [30, 2.1], [20, 2], [15, 2], [10, 2]] as const).map(([stack, open]) => ({ id: `torneo-${stack}`, format: "torneo", stack, ante: 0.125, open })),
  ...([[100, 2.5], [50, 2.5]] as const).map(([stack, open]) => ({ id: `cash-${stack}`, format: "cash", stack, ante: 0, open })),
] as const;
/** Flops por ronda (el motor hace el doble, o el triple en botes resubidos): la primera tabla parte de cero; las demás, de la anterior. */
const EFFORT = { first: "4,8,12,12,12", next: "6,10,14" } as const;

const args = process.argv.slice(2);
const pack = args.includes("--pack") ? args[args.indexOf("--pack") + 1] : null;
const only = args.filter((a) => !a.startsWith("--") && a !== pack);
const dir = pack ?? mkdtempSync(join(tmpdir(), "preflop-"));
const equity = join(dir, "equity.txt");
if (!pack) writeFileSync(equity, Array.from({ length: 169 * 169 }, (_, k) => preflopEquity(Math.floor(k / 169), k % 169).toFixed(6)).join("\n"));

const b64 = (a: Uint8Array | Int8Array) => Buffer.from(a.buffer, a.byteOffset, a.length).toString("base64");
mkdirSync("src/gto/data/preflop", { recursive: true });
for (const [i, t] of TABLES.entries()) {
  const out = join(dir, `${t.id}.txt`);
  const before = i > 0 ? join(dir, `${TABLES[i - 1].id}.txt`) : null;
  if (!pack && (!only.length || only.includes(t.id))) {
    const known = before !== null && existsSync(before);
    execFileSync("engine/target/release/preflop", [equity, out, t.stack, t.ante, t.open, known ? EFFORT.next : EFFORT.first, ...(known ? [before] : [])].map(String), { stdio: ["ignore", "ignore", "inherit"] });
  }
  if (!existsSync(out)) continue;
  const lines = readFileSync(out, "utf8").trim().split("\n");
  const [, gain, moved] = lines[0].split(" ").map(Number);
  const shares: Record<string, string> = {};
  const spots: Record<string, { moves: string[]; data: string }> = {};
  for (const line of lines.slice(1)) {
    const [kind, ...rest] = line.split(" ");
    if (kind === "reparto") shares[rest.slice(0, 3).join(" ")] = b64(Uint8Array.from(rest.slice(3), (x) => Math.max(0, Math.min(255, Math.round(100 * Number(x))))));
    else {
      const [player, path, list, ...numbers] = rest;
      const moves = list.split(",").map((m) => m.replace(/:(\d+(?:\.\d+)?)$/, (_, to) => (Number(to) > 0 ? `:${Number(Number(to).toFixed(3))}` : "")));
      const k = moves.length;
      // Primero el EV, en centésimas de ciega y dos bytes; detrás, las frecuencias, en uno.
      const data = new Uint8Array(3 * k * 169);
      const ev = new Int16Array(data.buffer, 0, k * 169);
      for (let c = 0; c < 169; c++)
        for (let m = 0; m < k; m++) {
          data[(2 * k + m) * 169 + c] = Math.round(200 * Number(numbers[2 * (c * k + m)]));
          ev[m * 169 + c] = Math.round(100 * Number(numbers[2 * (c * k + m) + 1]));
        }
      // El camino, sin los que se retiran ni los importes: «5r,7r» es que abre el 5 y resube el 7.
      const short = path === "-" ? "" : path.split(",").map((s) => { const [p, m] = s.split(":"); return `${p}${{ call: "c", raise: "r", allin: "a" }[m]}`; }).join(",");
      spots[`${player}|${short}`] = { moves, data: b64(data) };
    }
  }
  writeFileSync(`src/gto/data/preflop/${t.id}.json`, `${JSON.stringify({ ...t, players: 8, gain, moved, shares, spots })}\n`);
  console.log(`${t.id}: ${Object.keys(spots).length} decisiones, ${Object.keys(shares).length} repartos, nadie ganaría más de ${gain.toFixed(4)} ciegas`);
}
