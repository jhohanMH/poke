import type { Pixels } from "./atlas";
import { InkMap, TemplateSet } from "./glyph";
import { BCPOKER_MOBILE } from "./profiles/bcpoker-mobile";
import samples from "./profiles/blind-digits.json";

export interface Blinds {
  small: number;
  big: number;
  ante: number;
  inferred?: boolean;
  format: "cash" | "torneo";
}

export function parseBlinds(text: string): Blinds | null {
  // En los niveles altos del torneo el separador de millares también
  // llega como punto cuando el lector solo distingue una marca pequeña.
  if (/^ciega actual:/i.test(text.trim())) {
    text = text.trim().replace(/\d+(?:[.,]\d+)+/g, n =>
      /^[1-9]\d{0,2}(?:[.,]\d{3})+$/.test(n) ? n.replace(/[.,]/g,"") : n);
  }
  if (/^ciega actual:/i.test(text) && /[.,]/.test(text)) return null;
  const m = /^ciega( actual)?:\s*\$?(\d+(?:[.,]\d+)?)\s*\/\s*\$?(\d+(?:[.,]\d+)?)(?:\s*\((\d+)\))?$/i.exec(text.trim());
  if (!m) return null;
  const small = Number(m[2].replace(",", "."));
  const big = Number(m[3].replace(",", "."));
  const ante = Number(m[4] ?? 0);
  if (!(small > 0 && small < big && big <= 1e9 && ante <= big && small * 4 >= big)) return null;
  return { small, big, ante, format: m[1] || m[4] ? "torneo" : "cash" };
}

const ink = new InkMap();
/** El texto de ciegas es semitransparente. Medir su contraste respecto al fieltro de cada columna. */
export function blindGlyphs({ data, width, height }: Pixels) {
  ink.width = width;
  ink.height = height;
  for (let x = 0; x < width; x++) {
    let base = 0;
    for (const y of [2, 3, height-4, height-3]) {
      const i = (y*width+x)*4;
      base += data[i]+data[i+1]+data[i+2];
    }
    for (let p=x; p<width*height; p+=width) {
      const i = p*4;
      ink.mask[p] = Number(data[i]+data[i+1]+data[i+2] > base/4 + 68);
    }
  }
  const blobs = ink.blobs(8).filter(b => b.y0 > 1 && b.y1 < height-1).sort((a,b) => a.x0-b.x0);
  const colon = blobs.findIndex((b,i) => i > 0 && b.y1-b.y0 < 9 && blobs[i-1].y1-blobs[i-1].y0 < 9 &&
    Math.abs(b.x0-blobs[i-1].x0) < 3 && Math.abs(b.y0-blobs[i-1].y0) > 7);
  if (colon < 0) return null;
  const letters = blobs.slice(0,colon-1).filter(b => b.y1-b.y0 > 12);
  if (letters.length !== 5 && letters.length !== 11) return null;
  return {
    tournament: letters.length === 11,
    parts: blobs.slice(colon+1).map(b => ({ glyph: ink.glyph([b]), dot: b.y1-b.y0 < 9 || (letters.length === 11 && b.y1-b.y0 <= 13 && b.x1-b.x0 <= 9 && b.y0 >= height/2) })),
  };
}

const digits = new TemplateSet({ ...BCPOKER_MOBILE.digits, ...samples });
export function readBlinds(px: Pixels) {
  const line = blindGlyphs(px);
  if (!line) return null;
  let text = line.tournament ? "Ciega actual: " : "Ciega: ";
  for (const part of line.parts) {
    if (part.dot) { text += "."; continue; }
    const { label, score, margin } = digits.match(part.glyph);
    if (score < .75 || margin < .045) return null;
    text += label;
  }
  return parseBlinds(text);
}
