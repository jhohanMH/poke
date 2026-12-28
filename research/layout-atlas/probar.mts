/**
 * Prueba del extractor sobre las grabaciones: aciertos, rechazos y errores por elemento.
 * Uso, desde la raíz: npx tsx research/layout-atlas/probar.mts v1=torneo.mp4 v2=cash.mp4 [v3=otra.mp4]
 * Una grabación sin anotar en verdad.json solo dice si se reconoce su diseño. Sale con error si alguna lectura es falsa.
 */
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { promisify } from "node:util";
import type { Pixels } from "@/vision/atlas";
import { cardName, Extractor, parseAmount, type Table } from "./extractor";

const run = promisify(execFile);
const files = Object.fromEntries(process.argv.slice(2).map((a) => a.split("=") as [string, string]));
interface Truth {
  video: string; t: number; pot: string | null; hero_stack: string | null; seat_stack: (string | null)[]; bet_seat: Record<string, string>; dealer: number | null;
  accion: [string, string, string?] | null; raise: string | null; clock: Record<string, number> | null; hero_cards: string; board: string; blinds: string | null;
}
const truth = (JSON.parse(readFileSync(new URL("./verdad.json", import.meta.url), "utf8")) as { fotogramas: Truth[] }).fotogramas;

async function frame(file: string, t: number): Promise<Pixels> {
  const { stdout } = await run("ffmpeg", ["-v", "error", "-ss", String(t), "-i", file, "-frames:v", "1", "-vf", "scale=1080:2340", "-f", "rawvideo", "-pix_fmt", "rgba", "-"], { encoding: "buffer", maxBuffer: 2e7 });
  return { data: new Uint8ClampedArray(stdout), width: 1080, height: 2340 };
}

const score: Record<string, { acierto: number; vacio: number; rechazo: number; error: number }> = {};
const detail: string[] = [];
function mark(where: string, name: string, want: string | number | null, got: string | number | null) {
  const s = (score[name] ??= { acierto: 0, vacio: 0, rechazo: 0, error: 0 });
  if (want === got) s[want === null ? "vacio" : "acierto"]++;
  else {
    s[got === null ? "rechazo" : "error"]++;
    detail.push(`${got === null ? "rechazo" : "ERROR"} ${where} ${name}: es ${want}, lee ${got}`);
  }
}
const n = (s: string | null | undefined) => (s ? parseAmount(s) : null);

for (const [video, file] of Object.entries(files)) {
  const reader = new Extractor();
  const mine = truth.filter((x) => x.video === video);
  const seen = new Map<string, number>();
  if (!mine.length) {
    for (let t = 30; t <= 90; t += 6) {
      const l = reader.read(await frame(file, t)).layout ?? "desconocido";
      seen.set(l, (seen.get(l) ?? 0) + 1);
    }
    console.log(`${video}: sin anotar. Diseño: ${[...seen].map(([l, c]) => `${l} x${c}`).join(", ")}`);
    continue;
  }
  for (const w of mine) {
    const at = `${video}@${w.t}`;
    const got: Table = reader.read(await frame(file, w.t));
    // En cámara también se puntúan los campos omitidos si no se reconoce la mesa.
    if (video === "v3") {
      mark(at, "layout", "bcpoker-cash-4", got.layout);
      got.seat_stack = {1:null,2:null,3:null,...got.seat_stack};
      got.clock = {1:null,2:null,3:null,...got.clock};
      got.bet_seat = {0:null,1:null,2:null,3:null,...got.bet_seat};
      if (!got.hero_cards.length) got.hero_cards = [null,null];
      if (!got.board.length) got.board = [null,null,null,null,null];
    }
    seen.set(got.layout ?? "desconocido", (seen.get(got.layout ?? "desconocido") ?? 0) + 1);
    mark(at, "pot", n(w.pot), got.pot);
    mark(at, "hero_stack", n(w.hero_stack), got.hero_stack);
    w.seat_stack.forEach((s, i) => s !== "?" && i + 1 in got.seat_stack && mark(at, `seat_stack_${i + 1}`, n(s), got.seat_stack[i + 1]));
    for (const d of Object.keys(got.bet_seat)) mark(at, `bet_seat_${d}`, n(w.bet_seat[d]), got.bet_seat[+d]);
    mark(at, "dealer_button", w.dealer, got.dealer);
    const unread = got.accion?.tipo === "ilegible";
    const call = w.accion?.[0] === "call";
    mark(at, "call", call ? `${w.accion![1]} ${n(w.accion![2])}` : null, got.accion?.tipo === "call" ? `${got.accion.estado} ${got.accion.importe}` : null);
    const other = w.accion && !call ? w.accion.slice(0, 2).join(" ") : null;
    mark(at, "arrow", other, got.accion && !unread && got.accion.tipo !== "call" ? `${got.accion.tipo} ${got.accion.estado}` : null);
    mark(at, "raise", w.raise, got.raise);
    for (const d of Object.keys(got.clock)) mark(at, "clock", w.clock?.[d] ?? null, got.clock[+d]);
    const hero = w.hero_cards.replaceAll("10", "T").split(" ");
    got.hero_cards.forEach((c, i) => mark(at, "hero_cards", hero[i] || null, c === null ? null : cardName(c)));
    const board = w.board.replaceAll("10", "T").split(" ");
    got.board.forEach((c, i) => board[i] !== "?" && mark(at, `board_${i + 1}`, board[i] || null, c === null ? null : cardName(c)));
    const b = got.blinds;
    const [, small, big, ante] = /\$?([\d.]+)\/([\d.]+)(?:\((\d+)\))?/.exec(w.blinds ?? "") ?? [];
    mark(at, "blinds_text", w.blinds && `${+small}/${+big}`, b && `${b.small}/${b.big}`);
    if (video === "v1") mark(at, "ante_text", ante ? +ante : null, b?.ante ?? null);
  }
  console.log(`${video}: ${mine.length} fotogramas. Diseño: ${[...seen].map(([l, c]) => `${l} x${c}`).join(", ")}`);
}
const total = { acierto: 0, vacio: 0, rechazo: 0, error: 0 };
console.log("\n| Elemento | Aciertos | Vacíos bien | Rechazos | Errores |\n| --- | --- | --- | --- | --- |");
for (const [name, s] of Object.entries(score)) {
  for (const k of Object.keys(total) as (keyof typeof total)[]) total[k] += s[k];
  console.log(`| ${name} | ${s.acierto} | ${s.vacio} | ${s.rechazo} | ${s.error} |`);
}
console.log(`| **Total** | ${total.acierto} | ${total.vacio} | ${total.rechazo} | ${total.error} |\n\n${detail.join("\n")}`);
process.exitCode = total.error ? 1 : 0;
