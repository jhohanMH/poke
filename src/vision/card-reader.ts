import { makeCard, RANKS, SUITS, type Card, type Rank, type Suit } from "@/shared/cards";
import { CARD_BOX, type Pixels, type Tile } from "./atlas";
import { InkMap, TemplateSet, type Blob } from "./glyph";

export interface CardReading {
  /** null: hueco vacío, dorso, carta en movimiento o lectura dudosa. */
  card: Card | null;
  /** Hay una carta boca arriba, aunque algo la tape o no se haya podido identificar. */
  present: boolean;
  dimmed: boolean;
  /** Parecido con la plantilla de la peor de sus tres partes. */
  confidence: number;
}

export interface CardGlyphs {
  rank: Float32Array;
  suit: Float32Array;
  pip: Float32Array;
  red: boolean;
  dimmed: boolean;
}

export const EMPTY: CardReading = { card: null, present: false, dimmed: false, confidence: 0 };
/**
 * Parte de la zona con papel de carta a partir de la cual hay una, aunque no se lea. En las manos de
 * desarrollo, con carta nunca baja del 65 % y sin ella no llega al 15 %.
 */
const COVERED = 0.3;
/** Parte de verde lima que delata un dorso: ahí no hay nada que leer. */
const BACK = 0.05;

/** Umbrales fijados con las manos de desarrollo; ver research/bcpoker/recordings.md. */
export const MIN_SCORE = 0.85;
export const MIN_MARGIN = 0.04;

const ink = new InkMap();
const { x: X, y: Y, width: W, height: H } = CARD_BOX;

/**
 * Brillo del papel de la carta, o 0 si no hay una carta completa y quieta en la tesela.
 * El papel es gris neutro (claro, u oscuro cuando la carta está atenuada).
 */
function paperLevel(px: Pixels, t: Tile): number {
  const { data, width } = px;
  const histogram = new Uint16Array(32);
  let sampled = 0;
  const at = (x: number, y: number) => ((t.y + y) * width + t.x + x) * 4;
  for (let y = Y + 2; y < Y + H - 2; y += 3)
    for (let x = X + 2; x < X + W - 2; x += 3) {
      const p = at(x, y);
      const max = Math.max(data[p], data[p + 1], data[p + 2]);
      const min = Math.min(data[p], data[p + 1], data[p + 2]);
      sampled++;
      if (max - min < 24 && min > 90) histogram[min >> 3]++;
    }
  let mode = 0;
  for (let i = 1; i < 32; i++) if (histogram[i] > histogram[mode]) mode = i;
  const near = histogram[mode] + (histogram[mode - 1] ?? 0) + (histogram[mode + 1] ?? 0);
  if (near < 0.45 * sampled) return 0;
  const level = mode * 8 + 4;

  // Los bordes laterales deben ser papel: descarta giros, deslizamientos y solapes.
  const edge = (x0: number, y0: number, y1: number) => {
    let ok = 0;
    let n = 0;
    for (let y = y0; y < y1; y += 2)
      for (let x = x0; x < x0 + 3; x++, n++) {
        const p = at(x, y);
        const min = Math.min(data[p], data[p + 1], data[p + 2]);
        const max = Math.max(data[p], data[p + 1], data[p + 2]);
        if (max - min < 30 && min > level * 0.8) ok++;
      }
    return ok / n;
  };
  if (edge(X + 4, Y + 100, Y + H - 10) < 0.9 || edge(X + W - 7, Y + 10, Y + 80) < 0.9) return 0;
  return level;
}

/** Distingue una carta tapada, cortada o girando de un hueco vacío. Confundirlas borraría la carta sin avisar. */
function glimpse({ data, width }: Pixels, t: Tile): CardReading {
  let [n, bright, dark, lime] = [0, 0, 0, 0];
  for (let y = Y + 2; y < Y + H - 2; y += 4)
    for (let x = X + 2; x < X + W - 2; x += 4, n++) {
      const p = ((t.y + y) * width + t.x + x) * 4;
      const [r, g, b] = [data[p], data[p + 1], data[p + 2]];
      const min = Math.min(r, g, b);
      if (Math.max(r, g, b) - min < 24 && min > 105) {
        if (min > 190) bright++;
        else dark++;
      } else if (g > 140 && r > 0.55 * g && r <= g + 6 && b < 0.66 * g) lime++;
    }
  return bright + dark >= COVERED * n && lime < BACK * n ? { card: null, present: true, dimmed: dark > bright, confidence: 0 } : EMPTY;
}

export function extractGlyphs(px: Pixels, t: Tile): CardGlyphs | null {
  const paper = paperLevel(px, t);
  if (!paper) return null;
  // El verde separa del papel tanto la tinta roja como la negra; el corte es relativo al papel.
  const cut = paper * 0.55;
  ink.threshold(px, t, (_r, g) => g < cut);
  // Fuera de la carta no hay tinta: evita que el tapete se una a los símbolos.
  for (let y = 0; y < t.height; y++)
    for (let x = 0; x < t.width; x++)
      if (x < X + 1 || x >= X + W - 2 || y < Y + 3 || y >= Y + H - 2) ink.mask[y * t.width + x] = 0;

  const blobs = ink.blobs(40).sort((a, b) => a.y0 - b.y0);
  const index = blobs.filter((b) => b.x0 < X + 0.3 * W && b.y1 < Y + 0.68 * H);
  if (index.length < 2) return null;
  const first = index[0];
  if (first.y0 > Y + 0.2 * H || first.y1 - first.y0 < 0.2 * H) return null;
  const middle = (first.y0 + first.y1) / 2;
  const rank = index.filter((b) => b.y0 < middle);
  const end = Math.max(...rank.map((b) => b.y1));
  const suit = index.find((b) => b.y0 >= end - 2 && b.y1 - b.y0 > 0.09 * H);
  const pip = blobs
    .filter((b) => b.x0 > X + 0.2 * W && b.y0 > Y + 0.3 * H)
    .reduce<Blob | null>((a, b) => (!a || b.area > a.area ? b : a), null);
  if (!suit || !pip || pip.area < 0.08 * W * H) return null;

  let red = 0;
  let n = 0;
  for (let y = rank[0].y0; y < suit.y1; y++)
    for (let x = X; x < X + 0.45 * W; x++) {
      if (!ink.mask[y * t.width + x]) continue;
      const p = ((t.y + y) * px.width + t.x + x) * 4;
      n++;
      if (px.data[p] - px.data[p + 1] > paper * 0.25) red++;
    }
  return {
    rank: ink.glyph(rank),
    suit: ink.glyph([suit]),
    pip: ink.glyph([pip]),
    red: red > n / 2,
    dimmed: paper < 190,
  };
}

export interface CardTemplates {
  rank: Record<string, string>;
  suit: Record<string, string>;
  pip: Record<string, string>;
}

export class CardReader {
  private readonly rank: TemplateSet;
  private readonly suit: TemplateSet;
  private readonly pip: TemplateSet;

  constructor(templates: CardTemplates) {
    this.rank = new TemplateSet(templates.rank);
    this.suit = new TemplateSet(templates.suit);
    this.pip = new TemplateSet(templates.pip);
  }

  read(px: Pixels, tile: Tile): CardReading {
    const g = extractGlyphs(px, tile);
    return g ? this.classify(g) : glimpse(px, tile);
  }

  classify(g: CardGlyphs): CardReading {
    const colour = (l: string) => (l === "d" || l === "h") === g.red;
    const rank = this.rank.match(g.rank);
    const suit = this.suit.match(g.suit, colour);
    const pip = this.pip.match(g.pip, colour);
    const score = Math.min(rank.score, suit.score, pip.score);
    const margin = Math.min(rank.margin, suit.margin, pip.margin);
    // El palo se lee dos veces (índice y pinta grande) y ambas lecturas deben coincidir.
    const ok = suit.label === pip.label && score >= MIN_SCORE && margin >= MIN_MARGIN;
    return {
      card: ok ? makeCard(RANKS.indexOf(rank.label as Rank), SUITS.indexOf(suit.label as Suit)) : null,
      present: true,
      dimmed: g.dimmed,
      confidence: ok ? score : 0,
    };
  }
}
