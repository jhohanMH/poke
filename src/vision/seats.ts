import type { Card } from "@/shared/cards";
import type { AmountReader } from "./amount-reader";
import { CARD_BOX, CARD_TILE, type Pixels, type Roi, type Tile } from "./atlas";
import type { CardReader } from "./card-reader";

/**
 * Segundo mosaico, con los asientos. Son cuatro recortes grandes en vez de cincuenta pequeños:
 * copiar una zona del fotograma cuesta casi lo mismo sea cual sea su tamaño.
 */
export const SEAT_SCALE = 0.75;
export type StripId = "left" | "right" | "top" | "button";
export interface SeatStrips {
  rois: Record<StripId, Roi>;
  tiles: Record<StripId, Tile>;
  width: number;
  height: number;
}

/** Centro de la placa de fichas de un asiento, en píxeles del fotograma de referencia. */
export interface SeatSpot {
  strip: StripId;
  x: number;
  y: number;
  /** Hacia dónde queda la mesa: ahí se dibujan los dorsos y el botón. */
  inward: 1 | -1;
}

export interface SeatReading {
  /** Fichas detrás, o null si el asiento está vacío o la placa no se lee. */
  stack: number | null;
  /** Conserva cartas boca abajo. */
  holding: boolean;
  dealer: boolean;
  /** Color de la etiqueta de acción: pasar o igualar en verde, apostar o subir en rojo. */
  label: "green" | "red" | null;
  /** Cartas enseñadas. */
  shown: [Card, Card] | null;
}

/** Parte de los píxeles de un rectángulo que cumple una condición. Basta mirar uno de cada cuatro. */
function share(px: Pixels, x: number, y: number, w: number, h: number, test: (r: number, g: number, b: number) => boolean): number {
  let n = 0;
  let hit = 0;
  for (let j = Math.max(0, Math.round(y)); j < Math.min(px.height, y + h); j += 2)
    for (let i = Math.max(0, Math.round(x)), p = (j * px.width + i) * 4; i < Math.min(px.width, x + w); i += 2, p += 8) {
      n++;
      if (test(px.data[p], px.data[p + 1], px.data[p + 2])) hit++;
    }
  return n ? hit / n : 0;
}

const YELLOW = (r: number, g: number, b: number) => r > 170 && g > 150 && b < 0.45 * g;
/**
 * Un dorso es papel claro con un dibujo verde lima. Según cómo reduzca la imagen cada navegador, el
 * papel queda blanco o crema, así que se exigen los dos componentes y no un color medio.
 */
const LIGHT = (r: number, g: number, b: number) => Math.min(r, g, b) > 175;
const LIME = (r: number, g: number, b: number) => g > 140 && r > 0.55 * g && r <= g + 6 && b < 0.66 * g;
const PAPER = (r: number, g: number, b: number) => Math.min(r, g, b) > 205 && Math.max(r, g, b) - Math.min(r, g, b) < 14;
/** Las cartas que no entran en la jugada ganadora se oscurecen al enseñarlas. */
const GREY = (r: number, g: number, b: number) => Math.min(r, g, b) > 110 && Math.max(r, g, b) - Math.min(r, g, b) < 14;
const GREEN = (r: number, g: number, b: number) => g > 115 && g > 1.6 * r && g > 1.35 * b;
const RED = (r: number, g: number, b: number) => r > 170 && r > 2.3 * g && r > 2.3 * b;

/** Mismas señales en los recortes independientes del servicio Android. */
export function liveSeat(plate: Pixels, back: Pixels, button: Pixels) {
  const light = share(back, 0, 0, back.width, back.height, LIGHT);
  const lime = share(back, 0, 0, back.width, back.height, LIME);
  const holding = light > 0.3 && lime > 0.2 && light + lime > 0.7;
  // Solo presencia de tinta central, sin identificar importes antes del flop.
  const ink = share(plate, 24, 14, 112, 20, LIGHT);
  return { occupied: holding || (ink > 0.03 && ink < 0.65), holding, dealer: hasDealer(button) };
}

export function hasDealer(px: Pixels) {
  return share(px, 0, 0, px.width, px.height, YELLOW) > 0.3;
}

const blank = (width: number, height: number): Pixels => ({ data: new Uint8ClampedArray(width * height * 4), width, height });
const card = blank(CARD_TILE.width, CARD_TILE.height);
/** Tamaño de la placa de fichas en la grabación con la que se aprendieron los números. */
const plateBuffer = blank(160, 48);
const whole = ({ width, height }: Pixels): Tile => ({ x: 0, y: 0, width, height });

/** Recorta un rectángulo del mosaico y lo amplía con interpolación hasta llenar `out`. */
function enlarge(px: Pixels, x: number, y: number, w: number, h: number, out: Pixels): Pixels {
  const sx = w / out.width;
  const sy = h / out.height;
  for (let j = 0, p = 0; j < out.height; j++) {
    const v = Math.max(0, Math.min(px.height - 1.001, y + (j + 0.5) * sy - 0.5));
    const row = Math.floor(v);
    const fy = v - row;
    for (let i = 0; i < out.width; i++, p += 4) {
      const u = Math.max(0, Math.min(px.width - 1.001, x + (i + 0.5) * sx - 0.5));
      const col = Math.floor(u);
      const fx = u - col;
      const a = (row * px.width + col) * 4;
      const b = a + px.width * 4;
      for (let c = 0; c < 3; c++)
        out.data[p + c] = (1 - fy) * ((1 - fx) * px.data[a + c] + fx * px.data[a + 4 + c]) + fy * ((1 - fx) * px.data[b + c] + fx * px.data[b + 4 + c]);
      out.data[p + 3] = 255;
    }
  }
  return out;
}

/** Lo que se mira de cada asiento, desde el centro de su placa: hacia fuera, hacia la mesa, por encima y por debajo. */
const REACH = { out: 90, in: 125, up: 236, down: 26 };

/** Píxeles de texto que pueden cambiar por la compresión del video sin que cambie el importe. */
const FLICKER = 4;

/** Lee un asiento. Las distancias son respecto al centro de su placa, en píxeles de referencia. */
export class SeatReader {
  /** Texto con el que se leyó cada placa por última vez: casi siempre sigue igual. */
  private readonly known = new Map<SeatSpot, { text: Uint8Array; value: number | null }>();
  private readonly areas = new Map<SeatSpot, Tile>();
  private text = new Uint8Array(0);

  constructor(
    private readonly strips: SeatStrips,
    private readonly frame: { width: number; height: number },
    private readonly amounts: AmountReader,
    private readonly cards: CardReader,
  ) {}

  /** ¿Tengo yo el botón? Mis cartas y mis fichas se leen en el mosaico principal. */
  heroDeals(px: Pixels): boolean {
    const { x, y, width, height } = this.strips.tiles.button;
    return share(px, x + width * 0.2, y + height * 0.2, width * 0.6, height * 0.6, YELLOW) > 0.3;
  }

  /** Centro de la placa en el mosaico, y píxeles del mosaico por cada uno de referencia. */
  private centre(spot: SeatSpot) {
    const roi = this.strips.rois[spot.strip];
    const tile = this.strips.tiles[spot.strip];
    const k = tile.width / (roi.width * this.frame.width);
    return { cx: tile.x + (spot.x - roi.x * this.frame.width) * k, cy: tile.y + (spot.y - roi.y * this.frame.height) * k, k };
  }

  /** Zona del mosaico de la que sale todo lo que se lee de un asiento. */
  area(spot: SeatSpot): Tile {
    let area = this.areas.get(spot);
    if (!area) {
      const { cx, cy, k } = this.centre(spot);
      const [left, right] = spot.inward > 0 ? [REACH.out, REACH.in] : [REACH.in, REACH.out];
      const x = Math.max(0, Math.floor(cx - left * k));
      const y = Math.max(0, Math.floor(cy - REACH.up * k));
      area = { x, y, width: Math.min(this.strips.width, Math.ceil(cx + right * k)) - x, height: Math.min(this.strips.height, Math.ceil(cy + REACH.down * k)) - y };
      this.areas.set(spot, area);
    }
    return area;
  }

  private stack(px: Pixels, spot: SeatSpot, cx: number, cy: number, k: number): number | null {
    const [x0, y0, w, h] = [Math.round(cx - 80 * k), Math.round(cy - 24 * k), Math.round(160 * k), Math.round(48 * k)];
    if (this.text.length !== w * h) this.text = new Uint8Array(w * h);
    const { text } = this;
    const last = this.known.get(spot);
    let changed = 0;
    let ink = 0;
    for (let y = 0, i = 0; y < h; y++)
      for (let x = 0, p = ((y0 + y) * px.width + x0) * 4; x < w; x++, i++, p += 4) {
        text[i] = px.data[p] > 150 && px.data[p + 1] > 150 && px.data[p + 2] > 150 ? 1 : 0;
        ink += text[i];
        if (last && text[i] !== last.text[i]) changed++;
      }
    if (last && changed <= FLICKER) return last.value;
    const value = ink < 20 ? null : this.amounts.read(enlarge(px, cx - 80 * k, cy - 24 * k, 160 * k, 48 * k, plateBuffer), whole(plateBuffer), "white");
    this.known.set(spot, { text: text.slice(), value });
    return value;
  }

  read(px: Pixels, spot: SeatSpot): SeatReading {
    const { cx, cy, k } = this.centre(spot);
    const near = (dx: number, dy: number, w: number, h: number, test: Parameters<typeof share>[5]) =>
      share(px, cx + (dx - w / 2) * k, cy + (dy - h / 2) * k, w * k, h * k, test);
    const paper = near(-43, -108, 60, 90, PAPER) > 0.35 && near(42, -108, 60, 90, PAPER) > 0.35;
    let shown: SeatReading["shown"] = null;
    // Un retrato gris también pasa este filtro; quien decide es el lector de cartas.
    if (paper || (near(-43, -108, 60, 90, GREY) > 0.45 && near(42, -108, 60, 90, GREY) > 0.45)) {
      // La carta cae en CARD_BOX; alrededor queda el mismo margen que en las del mosaico principal.
      const [fx, fy] = [(78 * k) / CARD_BOX.width, (110 * k) / CARD_BOX.height];
      const one = (dx: number) =>
        this.cards.read(enlarge(px, cx + (dx - 39) * k - CARD_BOX.x * fx, cy - 163 * k - CARD_BOX.y * fy, CARD_TILE.width * fx, CARD_TILE.height * fy, card), whole(card)).card;
      const [a, b] = [one(-43), one(42.5)];
      if (a !== null && b !== null && a !== b) shown = [a, b];
    }
    const light = near(66 * spot.inward, -63, 44, 44, LIGHT);
    const lime = near(66 * spot.inward, -63, 44, 44, LIME);
    return {
      stack: this.stack(px, spot, cx, cy, k),
      holding: !paper && !shown && light > 0.3 && lime > 0.2 && light + lime > 0.7,
      dealer: near(108 * spot.inward, 0, 30, 30, YELLOW) > 0.3,
      label: near(0, -217, 90, 34, GREEN) > 0.35 ? "green" : near(0, -217, 90, 34, RED) > 0.35 ? "red" : null,
      shown,
    };
  }
}
