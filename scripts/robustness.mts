/** Precisión con las manos reservadas al perder resolución. Uso: npx tsx scripts/robustness.mts v1.mp4 v2.mp4 */
import { writeFileSync } from "node:fs";
import { SLOTS } from "@/shared/cards";
import { TILES } from "@/vision/atlas";
import { CardReader } from "@/vision/card-reader";
import { AmountReader, parseAmount } from "@/vision/amount-reader";
import { BCPOKER_MOBILE } from "@/vision/profiles/bcpoker-mobile";
import { atlasAt } from "./lib/atlas-stream";
import { expected, pool, truth } from "./lib/dataset";

const files: Record<string, string> = { v1: process.argv[2], v2: process.argv[3] };
const reader = new CardReader(BCPOKER_MOBILE.cards);
const amounts = new AmountReader(BCPOKER_MOBILE.digits);
const hands = truth.hands.filter((h) => h.split === "val");
const out: Record<string, unknown> = {};
for (const width of [1080, 900, 720, 540, 432, 360]) {
  const c = { cartas: 0, correctas: 0, rechazadas: 0, erroneas: 0 };
  const m = { importes: 0, correctos: 0, rechazados: 0, erroneos: 0 };
  const before = `scale=${width}:-2:flags=area,`;
  // Un instante por calle: el primero anotado con cada número de cartas.
  const views = hands.flatMap((h) => [...new Map(Object.entries(h.seen).reverse().map(([t, n]) => [n, +t]))].map(([n, t]) => ({ h, n, t })));
  await pool(views, async ({ h, n, t }) => {
    const px = await atlasAt(files[h.rec], t, BCPOKER_MOBILE.rois, before);
    expected(h, n).forEach((want, i) => {
      const { card } = reader.read(px, TILES[SLOTS[i]]);
      if (want === null && card === null) return;
      c.cartas++;
      if (card === want) c.correctas++;
      else if (card === null) c.rechazadas++;
      else c.erroneas++;
    });
    const pot = truth.pots[h.rec][String(t)];
    if (!pot) return;
    const got = amounts.read(px, TILES.pot, "yellow");
    m.importes++;
    if (got === parseAmount(pot)) m.correctos++;
    else if (got === null) m.rechazados++;
    else m.erroneos++;
  });
  out[`${width}px`] = { ...c, ...m };
  console.log(width, JSON.stringify({ ...c, ...m }));
}
writeFileSync("research/bcpoker/benchmarks/robustness-results.json", JSON.stringify(out, null, 1) + "\n");
