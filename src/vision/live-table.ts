import { positionAt } from "@/gto/preflop-video";
import { SLOTS } from "@/shared/cards";
import { AmountReader, type AmountReading, type TextColour } from "./amount-reader";
import { CARD_TILE, type Pixels, type Roi } from "./atlas";
import { SURE } from "./hand-tracker";
import { BCPOKER_MOBILE as profile } from "./profiles/bcpoker-mobile";
import variants from "./profiles/live-digits.json";
import { hasDealer, liveSeat } from "./seats";

export const RIVALS = ["A", "B", "C", "D", "E", "F", "G", "H", "I"] as const;
export type Rival = typeof RIVALS[number];
export type Field = "pot" | "call" | "stack" | Rival;
export type Amounts = Partial<Record<Field, number>>;
type Zone = { label: string; roi: Roi; w: number; h: number };

function centre(label: string, x: number, y: number, w: number, h: number): Zone {
  const { width, height } = profile.frame;
  return { label, w, h, roi: { x: (x-w/2)/width, y: (y-h/2)/height, width: w/width, height: h/height } };
}

// Orden compartido con el servicio. Se conservan las siete calibraciones originales.
export const LIVE_ZONES: Zone[] = [
  ...SLOTS.map(label => ({ label, roi: profile.rois[label], w: CARD_TILE.width, h: CARD_TILE.height })),
  { label: "Bote total", roi: profile.rois.pot, w: 320, h: 48 },
  { label: "A pagar", roi: profile.call, w: 120, h: 58 },
  { label: "Mi stack", roi: profile.rois.stack, w: 160, h: 48 },
  ...profile.spots.map(({ x, y }, i) => centre("Stack " + RIVALS[i], x, y, 160, 48)),
  centre("Mi botón", 432, 2006, 30, 30),
  ...profile.spots.map(({ x, y, inward }, i) => centre("Botón " + RIVALS[i], x + 108*inward, y, 30, 30)),
  ...profile.spots.map(({ x, y, inward }, i) => centre("Dorso " + RIVALS[i], x + 66*inward, y - 63, 44, 44)),
];

export function accepted(field: Field, { value, confidence }: AmountReading) {
  return value !== null && Number.isFinite(value) && value >= 0 && (field !== "pot" || value > 0)
    && confidence >= SURE ? value : undefined;
}

type Ring = { me: number; positions: Partial<Record<Rival, number>> };
export function readRing(heroDeals: boolean, seats: ReturnType<typeof liveSeat>[]): Ring | null {
  const active = seats.flatMap((s, i) => s.occupied ? [RIVALS[i]] : []);
  // Las mesas de seis y ocho tienen filas alternativas que se solapan.
  if (active.length < 2 || active.length > 7 || (active.includes("C") && active.includes("D"))
      || (active.includes("F") && active.includes("G"))) return null;
  if (Number(heroDeals) + seats.filter(s => s.dealer).length !== 1 || seats.some(s => s.dealer && !s.occupied)) return null;
  const dealer = heroDeals ? 0 : 1 + active.findIndex(r => seats[RIVALS.indexOf(r)].dealer);
  const n = active.length + 1;
  const pos = (i: number) => positionAt((i + n - dealer) % n, n);
  return { me: pos(0), positions: Object.fromEntries(active.map((r, i) => [r, pos(i+1)])) };
}

export interface LiveTable {
  ring: Ring | null;
  holding: Rival[];
  amounts: Amounts;
  rejected: string[];
}

export class TableReader {
  private readonly reader = new AmountReader(profile.digits, variants);
  private previous = "";

  read(px: Pixels[], postflop: boolean): LiveTable {
    const [pot, call, stack, ...rest] = px.slice(SLOTS.length);
    const n = RIVALS.length;
    const plates = rest.slice(0, n);
    const [button, ...markers] = rest.slice(n, 2 * n + 1);
    const backs = rest.slice(2 * n + 1);
    const seats = plates.map((plate, i) => liveSeat(plate, backs[i], markers[i]));
    const ring = readRing(hasDealer(button), seats);
    const holding = RIVALS.filter((_, i) => seats[i].holding);
    const key = JSON.stringify([ring, holding]);
    const stable = key === this.previous;
    this.previous = key;
    const amounts: Amounts = {};
    const rejected: string[] = [];
    const read = (field: Field, tile: Pixels, colour: TextColour) => {
      const result = this.reader.readScored(tile, { x: 0, y: 0, width: tile.width, height: tile.height }, colour);
      const value = accepted(field, result);
      if (value !== undefined) amounts[field] = value;
      else {
        const reason = result.value === null ? "ilegible" : result.confidence < SURE ? "conf." + result.confidence.toFixed(4) : "inválido";
        rejected.push(field + "=" + reason);
      }
    };
    if (postflop) {
      read("pot", pot, "yellow");
      read("call", call, "button");
      read("stack", stack, "white");
      seats.forEach((seat, i) => { if (seat.occupied) read(RIVALS[i], plates[i], "white"); });
    }
    return { ring: stable ? ring : null, holding: stable ? holding : [], amounts, rejected };
  }
}
