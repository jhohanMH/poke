import { rankOf, RANKS, SLOTS, suitOf, SUITS, type Card, type SlotId } from "@/shared/cards";
import { ATLAS, CARD_BOX, CARD_TILE, REGIONS, TILES, type Pixels } from "@/vision/atlas";
import { decodeGlyph, GLYPH_H, GLYPH_W } from "@/vision/glyph";
import { BCPOKER_MOBILE } from "@/vision/profiles/bcpoker-mobile";
import { createRng } from "@/worker/rng";

/**
 * Mesas dibujadas a partir de las plantillas. Sirven para detectar regresiones en CI sin publicar
 * grabaciones; no miden la precisión real, que está en research/bcpoker/benchmarks.
 */
export interface Scene {
  cards?: Partial<Record<SlotId, Card>>;
  dimmed?: SlotId[];
  highlighted?: SlotId[];
  /** Desplaza una carta en horizontal, como durante el reparto. */
  shift?: Partial<Record<SlotId, number>>;
  pot?: string;
  stack?: string;
  noise?: number;
  felt?: [number, number, number];
  /** Mesa ovalada sobre fondo oscuro, para la demostración. */
  table?: boolean;
}

export const FRAME = { width: 1080, height: 2340 };

export function drawFrame(scene: Scene, seed = 1): Pixels {
  const { width, height } = FRAME;
  const data = new Uint8ClampedArray(width * height * 4);
  const next = createRng(seed);
  const [fr, fg, fb] = scene.felt ?? [38, 104, 70];
  for (let i = 0; i < data.length; i += 4) {
    data[i] = fr;
    data[i + 1] = fg;
    data[i + 2] = fb;
    data[i + 3] = 255;
  }
  if (scene.table) {
    const [cx, cy, rx, ry, bend] = [540, 1230, 440, 830, 420];
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        // Distancia a un rectángulo redondeado.
        const dx = Math.max(0, Math.abs(x - cx) - rx + bend);
        const dy = Math.max(0, Math.abs(y - cy) - ry + bend);
        const d = Math.hypot(dx, dy) - bend;
        if (d > 0) data.set(d < 46 ? [62, 56, 54] : [16, 17, 24], (y * width + x) * 4);
      }
  }
  const fill = (x0: number, y0: number, w: number, h: number, rgb: number[]) => {
    for (let y = Math.max(0, Math.round(y0)); y < Math.min(height, y0 + h); y++)
      for (let x = Math.max(0, Math.round(x0)); x < Math.min(width, x0 + w); x++) data.set(rgb, (y * width + x) * 4);
  };
  const glyph = (text: string, x0: number, y0: number, w: number, h: number, rgb: number[], cut = 0.5) => {
    const g = decodeGlyph(text);
    const at = (x: number, y: number) => (x < 0 || y < 0 || x >= GLYPH_W || y >= GLYPH_H ? 0 : g[y * GLYPH_W + x]);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const gx = ((x + 0.5) / w) * GLYPH_W - 0.5;
        const gy = ((y + 0.5) / h) * GLYPH_H - 0.5;
        const [ix, iy] = [Math.floor(gx), Math.floor(gy)];
        const [dx, dy] = [gx - ix, gy - iy];
        const v = (at(ix, iy) * (1 - dx) + at(ix + 1, iy) * dx) * (1 - dy) + (at(ix, iy + 1) * (1 - dx) + at(ix + 1, iy + 1) * dx) * dy;
        if (v > cut) data.set(rgb, (Math.round(y0 + y) * width + Math.round(x0 + x)) * 4);
      }
  };
  for (const id of SLOTS) {
    const card = scene.cards?.[id];
    if (card === undefined) continue;
    const r = BCPOKER_MOBILE.rois[id];
    const k = (r.width * width) / CARD_TILE.width;
    const x = r.x * width + CARD_BOX.x * k + (scene.shift?.[id] ?? 0);
    const y = r.y * height + CARD_BOX.y * k;
    const [w, h] = [CARD_BOX.width * k, CARD_BOX.height * k];
    const dim = scene.dimmed?.includes(id) ?? false;
    const shade = (c: number) => (dim ? Math.round(c * 0.57) : c);
    if (scene.highlighted?.includes(id)) fill(x - 5, y - 5, w + 10, h + 10, [243, 190, 60]);
    fill(x, y, w, h, [235, 235, 235].map(shade));
    const suit = SUITS[suitOf(card)];
    const colour = (suit === "d" || suit === "h" ? [177, 23, 38] : [5, 5, 5]).map(shade);
    const { rank, suit: suits, pip } = BCPOKER_MOBILE.cards;
    glyph(rank[RANKS[rankOf(card)]], x + 8 * k, y + 10 * k, Math.round(28 * k), Math.round(42 * k), colour);
    glyph(suits[suit], x + 9 * k, y + 55 * k, Math.round(26 * k), Math.round(39 * k), colour);
    glyph(pip[suit], x + 34 * k, y + 54 * k, Math.round(74 * k), Math.round(111 * k), colour, 0.3);
  }
  const text = (id: "pot" | "stack", value: string, rgb: number[]) => {
    const r = BCPOKER_MOBILE.rois[id];
    let x = r.x * width + (id === "pot" ? 40 : 6);
    const base = r.y * height + 38;
    for (const ch of value) {
      if (ch === "." || ch === ",") {
        fill(x + 2, base - 5, 5, ch === "." ? 5 : 10, rgb);
        x += 10;
      } else {
        glyph(BCPOKER_MOBILE.digits[ch], x, base - 27, 18, 27, rgb);
        x += 21;
      }
    }
  };
  if (scene.pot) text("pot", scene.pot, [252, 226, 24]);
  if (scene.stack) {
    const r = BCPOKER_MOBILE.rois.stack;
    fill(r.x * width, r.y * height, r.width * width, r.height * height, [22, 24, 26]);
    text("stack", scene.stack, [250, 250, 250]);
  }
  if (scene.noise)
    for (let i = 0; i < data.length; i += 4) {
      const n = ((next() / 4294967296) * 2 - 1) * scene.noise;
      data[i] += n;
      data[i + 1] += n;
      data[i + 2] += n;
    }
  return { data, width, height };
}

/** Mosaico por vecino más próximo, suficiente para las pruebas. */
export function toAtlas(frame: Pixels): Pixels {
  const data = new Uint8ClampedArray(ATLAS.width * ATLAS.height * 4);
  for (const id of REGIONS) {
    const r = BCPOKER_MOBILE.rois[id];
    const t = TILES[id];
    for (let y = 0; y < t.height; y++)
      for (let x = 0; x < t.width; x++) {
        const sx = Math.min(frame.width - 1, Math.floor(r.x * frame.width + ((x + 0.5) * r.width * frame.width) / t.width));
        const sy = Math.min(frame.height - 1, Math.floor(r.y * frame.height + ((y + 0.5) * r.height * frame.height) / t.height));
        const p = (sy * frame.width + sx) * 4;
        data.set(frame.data.subarray(p, p + 4), ((t.y + y) * ATLAS.width + t.x + x) * 4);
      }
  }
  return { data, width: ATLAS.width, height: ATLAS.height };
}
