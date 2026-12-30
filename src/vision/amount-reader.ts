import type { Pixels, Tile } from "./atlas";
import { InkMap, TemplateSet, type Blob } from "./glyph";

export type TextColour = "yellow" | "white" | "button";

const IS_TEXT: Record<TextColour, (r: number, g: number, b: number) => boolean> = {
  yellow: (r, g, b) => r > 150 && g > 135 && b < 0.55 * g,
  button: (r, g, b) => Math.min(r, g, b) > 208,
  white: (r, g, b) => Math.min(r, g, b) > 150,
};

const ink = new InkMap();

export interface AmountGlyph {
  glyph: Float32Array;
  /** Punto o coma, que se distinguen por su altura y no por plantilla. */
  mark: "." | "," | null;
}

/** Caracteres de izquierda a derecha; [] si no hay texto. */
export function splitAmount(px: Pixels, tile: Tile, colour: TextColour, offset = 0, brightness = 0): AmountGlyph[] {
  // El suavizado de los bordes varía entre la captura RGBA y el vídeo.
  ink.threshold(px, tile, offset === 0 && brightness === 0 ? IS_TEXT[colour] : colour === "yellow"
    ? (r,g,b) => r > 150 + brightness && g > 135 + brightness && b < .55*g + offset
    : (r,g,b) => Math.min(r,g,b) > (colour === "button" ? 208 : 150) + offset);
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

export interface AmountReading {
  raw?: string;
  value: number | null;
  /** Parecido del carácter menos seguro, no una probabilidad calibrada. */
  confidence: number;
}

const UNKNOWN: AmountReading = { value: null, confidence: 0 };

/** Pasar tiene una flecha blanca. Exigir los dos trazos y su posición evita
 * confundir texto ausente o recortado con una acción gratuita. */
export function checkArrow(px: Pixels, tile: Tile): number {
  ink.threshold(px, tile, IS_TEXT.button);
  const blobs = ink.blobs(8);
  if (blobs.length !== 1) return 0;
  const { x0, x1, y0, y1, label } = blobs[0];
  const h = y1 - y0;
  if (h < 40 || h > 50 || x1 - x0 < 22 || x1 - x0 > 31 ||
      Math.abs(x1 + x0 - tile.width) > 16 || Math.abs(y1 + y0 - tile.height) > 14) return 0;
  let matches = 0;
  for (let y = y0; y < y1; y++) {
    let n = 0, sum = 0;
    for (let x = x0; x < x1; x++) {
      if (ink.labels[y * tile.width + x] === label) { n++; sum += x; }
    }
    const expected = x0 + 2 + 0.85 * Math.min(y - y0, y1 - y - 1);
    if (n >= 3 && n <= 15 && Math.abs(sum / n - expected) <= 3) matches++;
  }
  return matches / h;
}

export class AmountReader {
  private readonly digits: TemplateSet;
  constructor(templates: Record<string, string>, variants?: Record<string, string[]>) {
    this.digits = new TemplateSet(templates, variants);
  }

  read(px: Pixels, tile: Tile, colour: TextColour): number | null {
    return this.readScored(px, tile, colour).value;
  }

  /** Repetir la segmentación de un número dudoso. Nunca sumar confianza por repetición. */
  readLive(px: Pixels, tile: Tile, colour: TextColour, minimum: number, tournamentStack = false): AmountReading {
    const original = this.readScored(px, tile, colour);
    // La cola de la coma puede desaparecer al segmentar fichas enteras.
    // Exigir otra segmentación fiable y los mismos dígitos, nunca sumar fotogramas.
    if (tournamentStack && colour === "white" && original.confidence >= minimum &&
        original.raw && /^[1-9]\d{0,2}\.\d{3}$/.test(original.raw)) {
      const grouped = original.raw.replace(".", ",");
      const variants = [-16,16].map(offset => this.readScored(px,tile,colour,offset));
      const agrees = (v: AmountReading) => v.raw === grouped || v.raw === original.raw;
      if (variants.some(v => v.raw && !agrees(v)) ||
          !variants.some(v => agrees(v) && v.confidence >= minimum)) return original;
      return { ...original, value:parseAmount(grouped) };
    }
    if (original.value === null || !original.raw || original.raw === ">" || original.confidence >= minimum) return original;
    const variants = [-16, 16].map(offset => this.readScored(px, tile, colour, offset));
    // La luminancia de los bordes del Total cambia con el fieltro y la compresión.
    // Separarla de la saturación sin cambiar el texto ni el mínimo por carácter.
    if (colour === "yellow") {
      for (const delta of [-16, 16]) variants.push(this.readScored(px, tile, colour, 0, delta));
    }
    if (variants.some(v => v.value !== null && v.raw !== original.raw)) return original;
    // Compresión del botón: exigir dos segmentaciones adicionales concordantes.
    if (colour === "button" && original.value > 0 && original.confidence >= .8 &&
        !variants.some(v => v.confidence >= minimum && v.raw === original.raw)) {
      const retries = [-24,-32].map(offset => this.readScored(px,tile,colour,offset));
      if (retries.every(v => v.confidence >= minimum && v.raw === original.raw &&
          v.value === original.value)) return retries[0];
    }
    return variants.find(v => v.value === original.value && v.raw === original.raw && v.confidence >= minimum) ?? original;
  }

  readScored(px: Pixels, tile: Tile, colour: TextColour, offset = 0, brightness = 0): AmountReading {
    if (colour === "button" && offset === 0) {
      const confidence = checkArrow(px, tile);
      if (confidence > 0) return { value: 0, confidence, raw: ">" };
    }
    let text = "";
    let confidence = 1;
    let invalid = false;
    for (const { glyph, mark } of splitAmount(px, tile, colour, offset, brightness)) {
      if (mark) {
        text += mark;
        continue;
      }
      const m = this.digits.match(glyph);
      // Un parecido algo menor vale si ningún otro carácter se le acerca.
      if (!(m.score >= 0.8 && m.margin >= 0.03) && !(m.score >= 0.72 && m.margin >= 0.2)) invalid = true;
      confidence = Math.min(confidence, m.score);
      text += m.label || "?";
    }
    const value = parseAmount(text);
    if (invalid || !text || (value !== null && !Number.isFinite(value))) return { ...UNKNOWN, raw: text };
    return { value, confidence, raw: text };
  }
}
