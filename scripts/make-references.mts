/**
 * Calcula la solución exacta de cada situación de validation/spots.json y guarda sus EV. Tarda de uno a
 * cinco minutos por flop; solo hace falta al añadir situaciones o cambiar los tamaños que estudia la app.
 *
 * cargo build --release --manifest-path engine/Cargo.toml && npx tsx scripts/make-references.mts [id...]
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decode, encode } from "../src/solver/situation";
import { SPOTS, situation } from "./lib/references";

/**
 * Con menos vueltas el error medio ya es ínfimo, pero el EV de alguna mano suelta aún se mueve. Con estas,
 * al doblarlas menos del 2 % de las cifras cambia más de un 0,3 % del bote.
 */
const TIMES = { 3: 800, 4: 12000, 5: 40000 } as const;
/** Más lejos del equilibrio que esto, en fracción del bote, una solución no sirve de referencia. */
const LIMIT = 0.00025;
/** Los EV se guardan como enteros de esta fracción del bote. */
const STEP = 1 / 2000;
const only = process.argv.slice(2);
const dir = mkdtempSync(join(tmpdir(), "ref-"));
mkdirSync("validation/exact", { recursive: true });
for (const spot of SPOTS) {
  const out = `validation/exact/${spot.id}.json`;
  if (only.length ? !only.includes(spot.id) : existsSync(out)) continue;
  const { situation: s } = situation(spot);
  const [from, to] = [join(dir, "in.bin"), join(dir, "out.bin")];
  writeFileSync(from, encode(s));
  let times: number = TIMES[s.board.length as 3 | 4 | 5];
  let raw: Float32Array;
  for (let tries = 0; ; tries++, times *= 2) {
    process.stdout.write(`${spot.id}, ${times} vueltas: ${execFileSync(process.env.REFERENCE ?? "engine/target/release/reference", [from, to, String(times)], { encoding: "utf8" })}`);
    raw = new Float32Array(new Uint8Array(readFileSync(to)).buffer);
    if (raw[0] <= LIMIT) break;
    if (tries === 2) throw new Error(`${spot.id}: se queda a ${(100 * raw[0]).toFixed(3)} % del equilibrio, demasiado para medir con ella`);
  }
  const error = raw[0];
  const nodes = [...decode(raw.slice(1))].map(([node, d]) => ({
    node, hands: d.id.length,
    ev: d.ev.map((ev) => Buffer.from(Int16Array.from(ev, (x) => (Number.isNaN(x) ? -32768 : Math.max(-32767, Math.min(32767, Math.round(x / s.pot / STEP))))).buffer).toString("base64")),
  }));
  writeFileSync(out, `${JSON.stringify({ id: spot.id, error, iterations: times, step: STEP, nodes })}\n`);
}
rmSync(dir, { recursive: true });
