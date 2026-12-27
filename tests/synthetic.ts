import { rankOf, RANKS, SLOTS, suitOf, SUITS, type Card, type SlotId } from "@/shared/cards";
import { ATLAS, CARD_BOX, CARD_TILE, REGIONS, TILES, type Pixels } from "@/vision/atlas";
import { decodeGlyph, GLYPH_H, GLYPH_W } from "@/vision/glyph";
import { BCPOKER_MOBILE } from "@/vision/profiles/bcpoker-mobile";
import type { StripId } from "@/vision/seats";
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
  /** Rivales por su posición en `spots` del perfil. */
  seats?: Partial<Record<number, SeatScene>>;
  heroDeals?: boolean;
}

export interface SeatScene {
  stack: string;
  holding?: boolean;
  dealer?: boolean;
  label?: "green" | "red";
  shown?: readonly [Card, Card];
}

export const FRAME = { width: 1080, height: 2340 };

const backgrounds = new Map<string, Uint8ClampedArray>();
/** El fondo se pinta una sola vez por combinación: son diez millones de bytes. */
function background(felt: readonly [number, number, number], table: boolean): Uint8ClampedArray {
  const key = `${felt}${table}`;
  const done = backgrounds.get(key);
  if (done) return done;
  const { width, height } = FRAME;
  const data = new Uint8ClampedArray(width * height * 4);
  const [cx, cy, rx, ry, bend] = [540, 1230, 440, 830, 420];
  for (let y = 0, i = 0; y < height; y++)
    for (let x = 0; x < width; x++, i += 4) {
      let rgb: readonly number[] = felt;
      if (table) {
        // Distancia a un rectángulo redondeado.
        const dx = Math.max(0, Math.abs(x - cx) - rx + bend);
        const dy = Math.max(0, Math.abs(y - cy) - ry + bend);
        const d = Math.hypot(dx, dy) - bend;
        if (d > 0) rgb = d < 46 ? [62, 56, 54] : [16, 17, 24];
      }
      data[i] = rgb[0];
      data[i + 1] = rgb[1];
      data[i + 2] = rgb[2];
      data[i + 3] = 255;
    }
  backgrounds.set(key, data);
  return data;
}

export function drawFrame(scene: Scene, seed = 1): Pixels {
  const { width, height } = FRAME;
  const data = background(scene.felt ?? [38, 104, 70], scene.table ?? false).slice();
  const next = createRng(seed);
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
  const drawCard = (card: Card, x: number, y: number, k: number, dim: boolean) => {
    const shade = (c: number) => (dim ? Math.round(c * 0.57) : c);
    fill(x, y, CARD_BOX.width * k, CARD_BOX.height * k, [235, 235, 235].map(shade));
    const suit = SUITS[suitOf(card)];
    const colour = (suit === "d" || suit === "h" ? [177, 23, 38] : [5, 5, 5]).map(shade);
    const { rank, suit: suits, pip } = BCPOKER_MOBILE.cards;
    glyph(rank[RANKS[rankOf(card)]], x + 8 * k, y + 10 * k, Math.round(28 * k), Math.round(42 * k), colour);
    glyph(suits[suit], x + 9 * k, y + 55 * k, Math.round(26 * k), Math.round(39 * k), colour);
    glyph(pip[suit], x + 34 * k, y + 54 * k, Math.round(74 * k), Math.round(111 * k), colour, 0.3);
  };
  for (const id of SLOTS) {
    const card = scene.cards?.[id];
    if (card === undefined) continue;
    const r = BCPOKER_MOBILE.rois[id];
    const k = (r.width * width) / CARD_TILE.width;
    const x = r.x * width + CARD_BOX.x * k + (scene.shift?.[id] ?? 0);
    const y = r.y * height + CARD_BOX.y * k;
    if (scene.highlighted?.includes(id)) fill(x - 5, y - 5, CARD_BOX.width * k + 10, CARD_BOX.height * k + 10, [243, 190, 60]);
    drawCard(card, x, y, k, scene.dimmed?.includes(id) ?? false);
  }
  const write = (value: string, left: number, base: number, rgb: number[]) => {
    let x = left;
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
  const { pot, stack } = BCPOKER_MOBILE.rois;
  if (scene.pot) write(scene.pot, pot.x * width + 40, pot.y * height + 38, [252, 226, 24]);
  if (scene.stack) {
    fill(stack.x * width, stack.y * height, stack.width * width, stack.height * height, [22, 24, 26]);
    write(scene.stack, stack.x * width + 6, stack.y * height + 38, [250, 250, 250]);
  }
  const button = (x: number, y: number) => fill(x - 22, y - 22, 44, 44, [224, 200, 24]);
  if (scene.heroDeals) button(432, 2006);
  for (const [i, seat] of Object.entries(scene.seats ?? {})) {
    if (!seat) continue;
    const { x, y, inward } = BCPOKER_MOBILE.spots[Number(i)];
    fill(x - 76, y - 25, 152, 50, [22, 24, 26]);
    write(seat.stack, x - 10.5 * seat.stack.length, y + 14, [250, 250, 250]);
    if (seat.shown) {
      const k = 78 / CARD_BOX.width;
      seat.shown.forEach((c, n) => drawCard(c, x + (n ? 3.5 : -82), y - 163, k, false));
    } else {
      fill(x - 60, y - 168, 120, 120, [92, 70, 110]);
      if (seat.holding) {
        fill(x + 66 * inward - 28, y - 95, 56, 66, [244, 250, 240]);
        for (let i = 0; i < 6; i++) fill(x + 66 * inward - 26, y - 92 + 11 * i, 52, 5, [170, 204, 48]);
      }
    }
    if (seat.label) fill(x - 60, y - 242, 120, 50, seat.label === "green" ? [24, 170, 84] : [222, 48, 52]);
    if (seat.dealer) button(x + 108 * inward, y);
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

type Rect = { x: number; y: number; width: number; height: number };

/** Mosaico con `grid` × `grid` muestras por píxel: una basta a escala 1; al reducir hacen falta más. */
export function compose(frame: Pixels, size: { width: number; height: number }, parts: readonly (readonly [Rect, Rect])[], grid = 1): Pixels {
  const data = new Uint8ClampedArray(size.width * size.height * 4);
  for (const [r, t] of parts)
    for (let y = 0; y < t.height; y++)
      for (let x = 0; x < t.width; x++) {
        const sum = [0, 0, 0, 0];
        for (let k = 0; k < grid * grid; k++) {
          const [u, v] = [x + ((k % grid) + 0.5) / grid, y + (Math.floor(k / grid) + 0.5) / grid];
          const sx = Math.min(frame.width - 1, Math.floor(r.x * frame.width + (u * r.width * frame.width) / t.width));
          const sy = Math.min(frame.height - 1, Math.floor(r.y * frame.height + (v * r.height * frame.height) / t.height));
          for (let c = 0; c < 4; c++) sum[c] += frame.data[(sy * frame.width + sx) * 4 + c];
        }
        data.set(sum.map((s) => s / (grid * grid)), ((t.y + y) * size.width + t.x + x) * 4);
      }
  return { data, width: size.width, height: size.height };
}
export const toAtlas = (frame: Pixels): Pixels => compose(frame, ATLAS, REGIONS.map((id) => [BCPOKER_MOBILE.rois[id], TILES[id]] as const));
export const toSeats = (frame: Pixels): Pixels => {
  const { strips } = BCPOKER_MOBILE;
  return compose(frame, strips, (Object.keys(strips.tiles) as StripId[]).map((id) => [strips.rois[id], strips.tiles[id]] as const), 3);
};
