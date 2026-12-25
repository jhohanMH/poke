/**
 * Aprende las plantillas con las manos de desarrollo y nada más.
 * Uso: npx tsx scripts/learn-templates.mts v1.mp4 v2.mp4
 */
import { writeFileSync } from "node:fs";
import { cardName, SLOTS } from "@/shared/cards";
import { TILES, type Roi } from "@/vision/atlas";
import { splitAmount } from "@/vision/amount-reader";
import { extractGlyphs } from "@/vision/card-reader";
import { encodeGlyph, GLYPH_SIZE } from "@/vision/glyph";
import { BCPOKER_MOBILE } from "@/vision/profiles/bcpoker-mobile";
import { atlasAt } from "./lib/atlas-stream";
import { expected, pool, truth } from "./lib/dataset";

const files: Record<string, string> = { v1: process.argv[2], v2: process.argv[3] };
const DEV_END = 489;
const sums = { rank: new Map(), suit: new Map(), pip: new Map(), digit: new Map() } as Record<
  "rank" | "suit" | "pip" | "digit",
  Map<string, { v: Float64Array; n: number }>
>;
const add = (kind: keyof typeof sums, label: string, g: Float32Array) => {
  const e = sums[kind].get(label) ?? { v: new Float64Array(GLYPH_SIZE), n: 0 };
  g.forEach((x, i) => (e.v[i] += x));
  e.n++;
  sums[kind].set(label, e);
};
const { rois } = BCPOKER_MOBILE;

const views = truth.hands.filter((h) => h.split === "dev").flatMap((h) => Object.entries(h.seen).map(([t, n]) => ({ h, t: +t, n })));
await pool(views, async ({ h, t, n }) => {
  const px = await atlasAt(files[h.rec], t, rois);
  expected(h, n).forEach((card, i) => {
    if (card === null) return;
    const g = extractGlyphs(px, TILES[SLOTS[i]]);
    const name = cardName(card);
    if (!g) return console.warn(`sin glifos: ${h.id} ${t}s ${SLOTS[i]} ${name}`);
    add("rank", name[0], g.rank);
    add("suit", name[1], g.suit);
    add("pip", name[1], g.pip);
  });
});

// El 8 no sale en ningún tablero ni mano propia de desarrollo; sí en la carta mostrada de un rival.
const eight: Roi = { x: (905 - (8 * 80) / 112) / 1080, y: (600 - (9 * 110) / 158) / 2340, width: ((128 / 112) * 80) / 1080, height: ((176 / 158) * 110) / 2340 };
const g8 = extractGlyphs(await atlasAt(files.v1, 105, { ...rois, hero1: eight }), TILES.hero1);
if (!g8) throw new Error("No se pudo leer el 8 del rival");
add("rank", "8", g8.rank);

// "$" solo existe en la mesa de cash: se toma antes de la primera mano propia.
const amounts = [
  ...Object.entries(truth.pots.v1).filter(([t]) => +t < DEV_END).map(([t, s]) => ({ rec: "v1", t: +t, s, tile: "pot" as const })),
  ...Object.entries(truth.stacks.v1).filter(([t]) => +t < DEV_END).map(([t, s]) => ({ rec: "v1", t: +t, s, tile: "stack" as const })),
  ...Object.entries(truth.pots.v2).filter(([t]) => +t < 60).map(([t, s]) => ({ rec: "v2", t: +t, s, tile: "pot" as const })),
];
await pool(amounts, async ({ rec, t, s, tile }) => {
  const parts = splitAmount(await atlasAt(files[rec], t, rois), TILES[tile], tile === "pot" ? "yellow" : "white");
  const got = parts.map((p) => p.mark ?? "#").join("");
  if (got !== s.replace(/[^.,]/g, "#")) return console.warn(`segmentación: ${rec} ${t}s ${tile} ${s} -> ${got}`);
  parts.forEach((p, i) => !p.mark && add("digit", s[i], p.glyph));
});

const dump = (kind: keyof typeof sums) =>
  Object.fromEntries([...sums[kind]].sort(([a], [b]) => (a < b ? -1 : 1)).map(([l, { v, n }]) => [l, encodeGlyph(v.map((x) => x / n))]));
writeFileSync(
  "src/vision/profiles/bcpoker-mobile.templates.json",
  JSON.stringify({ cards: { rank: dump("rank"), suit: dump("suit"), pip: dump("pip") }, digits: dump("digit") }, null, 1) + "\n",
);
for (const k of ["rank", "suit", "pip", "digit"] as const) console.log(k, [...sums[k]].map(([l, e]) => `${l}:${e.n}`).sort().join(" "));
