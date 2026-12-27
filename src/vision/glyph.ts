import type { Pixels, Tile } from "./atlas";

export const GLYPH_W = 16;
export const GLYPH_H = 24;
export const GLYPH_SIZE = GLYPH_W * GLYPH_H;

export interface Blob {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  area: number;
  label: number;
}

/** Tinta binaria de una tesela, con sus manchas conexas. Reutiliza memoria entre llamadas. */
export class InkMap {
  readonly mask: Uint8Array;
  readonly labels: Uint16Array;
  private readonly stack: Int32Array;
  width = 0;
  height = 0;

  constructor(capacity = 320 * 176) {
    this.mask = new Uint8Array(capacity);
    this.labels = new Uint16Array(capacity);
    this.stack = new Int32Array(capacity);
  }

  threshold(px: Pixels, t: Tile, isInk: (r: number, g: number, b: number) => boolean) {
    this.width = t.width;
    this.height = t.height;
    for (let y = 0, i = 0; y < t.height; y++) {
      let p = ((t.y + y) * px.width + t.x) * 4;
      for (let x = 0; x < t.width; x++, p += 4) this.mask[i++] = isInk(px.data[p], px.data[p + 1], px.data[p + 2]) ? 1 : 0;
    }
  }

  /** Manchas con vecindad de 8 cuyo área llega a `minArea`. */
  blobs(minArea: number): Blob[] {
    const { mask, labels, stack, width: w, height: h } = this;
    labels.fill(0, 0, w * h);
    const out: Blob[] = [];
    let next = 0;
    for (let start = 0; start < w * h; start++) {
      if (!mask[start] || labels[start]) continue;
      const label = ++next;
      const b: Blob = { x0: w, y0: h, x1: 0, y1: 0, area: 0, label };
      let top = 0;
      stack[top++] = start;
      labels[start] = label;
      while (top) {
        const i = stack[--top];
        const x = i % w;
        const y = (i - x) / w;
        b.area++;
        if (x < b.x0) b.x0 = x;
        if (x >= b.x1) b.x1 = x + 1;
        if (y < b.y0) b.y0 = y;
        if (y >= b.y1) b.y1 = y + 1;
        for (let ny = Math.max(0, y - 1); ny <= Math.min(h - 1, y + 1); ny++)
          for (let nx = Math.max(0, x - 1); nx <= Math.min(w - 1, x + 1); nx++) {
            const j = ny * w + nx;
            if (mask[j] && !labels[j]) {
              labels[j] = label;
              stack[top++] = j;
            }
          }
      }
      if (b.area >= minArea) out.push(b);
    }
    return out;
  }

  /** Normaliza un grupo de manchas a 16x24 conservando la proporción; valores 0..1. */
  glyph(group: readonly Blob[]): Float32Array {
    const x0 = Math.min(...group.map((b) => b.x0));
    const y0 = Math.min(...group.map((b) => b.y0));
    const x1 = Math.max(...group.map((b) => b.x1));
    const y1 = Math.max(...group.map((b) => b.y1));
    const labels = group.map((b) => b.label);
    const scale = Math.min(GLYPH_W / (x1 - x0), GLYPH_H / (y1 - y0));
    const ox = (GLYPH_W - (x1 - x0) * scale) / 2;
    const oy = (GLYPH_H - (y1 - y0) * scale) / 2;
    const out = new Float32Array(GLYPH_SIZE);
    const SUB = 3;
    for (let gy = 0; gy < GLYPH_H; gy++)
      for (let gx = 0; gx < GLYPH_W; gx++) {
        let on = 0;
        for (let k = 0; k < SUB * SUB; k++) {
          const sx = Math.floor(x0 + (gx + ((k % SUB) + 0.5) / SUB - ox) / scale);
          const sy = Math.floor(y0 + (gy + (Math.floor(k / SUB) + 0.5) / SUB - oy) / scale);
          if (sx >= x0 && sx < x1 && sy >= y0 && sy < y1 && labels.includes(this.labels[sy * this.width + sx])) on++;
        }
        out[gy * GLYPH_W + gx] = on / (SUB * SUB);
      }
    return out;
  }
}

/** Media cero y norma uno, para que la correlación sea un producto escalar. */
export function normalise(v: Float32Array): Float32Array {
  let mean = 0;
  for (const x of v) mean += x;
  mean /= v.length;
  let norm = 0;
  for (const x of v) norm += (x - mean) ** 2;
  norm = Math.sqrt(norm) || 1;
  return v.map((x) => (x - mean) / norm);
}

export interface Match {
  label: string;
  score: number;
  /** Ventaja sobre la mejor plantilla de otra etiqueta. */
  margin: number;
}

export class TemplateSet {
  private readonly entries: { label: string; v: Float32Array }[];

  constructor(templates: Record<string, string>, variants: Record<string, string[]> = {}) {
    this.entries = Object.entries(templates).flatMap(([label, text]) =>
      [text, ...(variants[label] ?? [])].map(sample => ({ label, v: normalise(decodeGlyph(sample)) })));
  }

  match(glyph: Float32Array, allowed?: (label: string) => boolean): Match {
    const g = normalise(glyph);
    let best: Match = { label: "", score: -1, margin: 0 };
    let second = -1;
    for (const { label, v } of this.entries) {
      if (allowed && !allowed(label)) continue;
      let s = 0;
      for (let i = 0; i < GLYPH_SIZE; i++) s += g[i] * v[i];
      if (s > best.score) {
        if (best.label !== label) second = best.score;
        best = { label, score: s, margin: 0 };
      } else if (best.label !== label && s > second) second = s;
    }
    best.margin = best.score - second;
    return best;
  }
}

/** Un carácter hexadecimal por celda: legible en un diff y sin dependencias. */
export const encodeGlyph = (v: ArrayLike<number>) => Array.from(v, (x) => Math.round(x * 15).toString(16)).join("");
export function decodeGlyph(text: string): Float32Array {
  if (text.length !== GLYPH_SIZE) throw new RangeError("Plantilla de tamaño incorrecto");
  return Float32Array.from(text, (c) => parseInt(c, 16) / 15);
}
