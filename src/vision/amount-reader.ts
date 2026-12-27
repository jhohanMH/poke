import type { Pixels, Tile } from "./atlas";
import { InkMap, TemplateSet, type Blob } from "./glyph";

export type TextColour = "yellow" | "white";

const IS_TEXT: Record<TextColour, (r: number, g: number, b: number) => boolean> = {
  yellow: (r, g, b) => r > 150 && g > 135 && b < 0.55 * g,
  white: (r, g, b) => Math.min(r, g, b) > 150,
};

const ink = new InkMap();

export interface AmountGlyph {
  glyph: Float32Array;
  /** Punto o coma, que se distinguen por su altura y no por plantilla. */
  mark: "." | "," | null;
}

/** Caracteres de izquierda a derecha; [] si no hay texto. */
export function splitAmount(px: Pixels, tile: Tile, colour: TextColour): AmountGlyph[] {
  ink.threshold(px, tile, IS_TEXT[colour]);
  const blobs = ink.blobs(8);
  // Un carácter cortado por el borde cambiaría el importe (116.16K por 116.16): mejor no leer.
  if (blobs.some((b) => b.x0 === 0 || b.x1 === tile.width)) return [];
  const tall = Math.max(0, ...blobs.map((b) => b.y1 - b.y0));
  if (tall < 16 || tall > 40) return [];
  const groups: Blob[][] = [];
  for (const b of blobs.sort((a, c) => a.x0 - c.x0)) {
    const last = groups[groups.length - 1];
    const right = last ? Math.max(...last.map((o) => o.x1)) : -1;
    // Dos manchas que se solapan de verdad en horizontal son un mismo carácter.
    if (last && right - b.x0 > 0.5 * (b.x1 - b.x0)) last.push(b);
    else groups.push([b]);
  }
  return groups.map((g) => {
    const height = Math.max(...g.map((b) => b.y1)) - Math.min(...g.map((b) => b.y0));
    const mark = height > 0.5 * tall ? null : height > 0.27 * tall ? "," : ".";
    return { glyph: ink.glyph(g), mark };
  });
}

const SHAPE = /^\$?(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?[KM]?$/;

export function parseAmount(text: string): number | null {
  if (!SHAPE.test(text)) return null;
  const unit = text.endsWith("K") ? 1e3 : text.endsWith("M") ? 1e6 : 1;
  return Math.round(Number(text.replace(/[$,KM]/g, "")) * unit * 100) / 100;
}

export class AmountReader {
  private readonly digits: TemplateSet;
  constructor(templates: Record<string, string>) {
    this.digits = new TemplateSet(templates);
  }

  read(px: Pixels, tile: Tile, colour: TextColour): number | null {
    let text = "";
    for (const { glyph, mark } of splitAmount(px, tile, colour)) {
      if (mark) {
        text += mark;
        continue;
      }
      const m = this.digits.match(glyph);
      // Un parecido algo menor vale si ningún otro carácter se le acerca.
      if (!(m.score >= 0.8 && m.margin >= 0.03) && !(m.score >= 0.72 && m.margin >= 0.2)) return null;
      text += m.label;
    }
    return parseAmount(text);
  }
}
