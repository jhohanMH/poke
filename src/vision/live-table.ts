import { positionAt } from "@/gto/preflop-video";
import { SLOTS } from "@/shared/cards";
import { AmountReader, type AmountReading, type TextColour } from "./amount-reader";
import { CARD_TILE, type Pixels, type Roi } from "./atlas";
import { readBlinds, type Blinds } from "./blinds";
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
  { label: "Total (amarillo)", roi: profile.rois.pot, w: 320, h: 48 },
  { label: "A pagar", roi: profile.call, w: 120, h: 58 },
  { label: "Mi stack", roi: profile.rois.stack, w: 160, h: 48 },
  ...profile.spots.map(({ x, y }, i) => centre("Stack " + RIVALS[i], x, y, 160, 48)),
  centre("Mi botón", 432, 2006, 30, 30),
  ...profile.spots.map(({ x, y, inward }, i) => centre("Botón " + RIVALS[i], x + 108*inward, y, 30, 30)),
  ...profile.spots.map(({ x, y, inward }, i) => centre("Dorso " + RIVALS[i], x + 66*inward, y - 63, 44, 44)),
  centre("Globo del bote", 570, 853, 164, 48),
  centre("Ciega / Ciega actual", 540, 1019, 540, 46),
  { ...centre("Franja de acciones", 540, 1848, 620, 150), w: 248, h: 60 },
  ...[1,-1].flatMap(d => {
    const x = d === 1 ? 94 : 987;
    const r = d === 1 ? "B" : "H";
    return [centre("Stack " + r + " · 4",x,976,160,48), centre("Botón " + r + " · 4",x+108*d,976,30,30),
      centre("Dorso " + r + " · 4",x+66*d,913,44,44)];
  }),
];

export const DESIGNS = { auto: "Automático", four: "4 asientos", ring: "Anillo 6/8", compact: "Torneo compacto" };
export type Design = keyof typeof DESIGNS;
export function defaultZones(design: Design) {
  const zones = LIVE_ZONES.map(z => z.roi);
  if (design === "compact") {
    const box = (i: number, x: number, y: number, w: number, h: number) => {
      zones[i] = centre("",x,y,w,h).roi;
    };
    box(38,540,680,120,60);
    box(7,545,743.5,230,63);
    box(8,920,1485,80,60);
    box(9,540,1630,80,60);
    box(0,485,1745,96,134);
    box(1,575,1745,96,134);
    box(39,540,826,540,46);
    box(40,530,1515,620,140);
    box(19,452,1630,30,30);
  }
  return zones;
}

/** Excluye la preselección gris. Los controles activos tienen disco rojo o verde. */
export function myTurn(px: Pixels) {
  let active = 0;
  for (let i=0; i<px.data.length; i+=16) {
    const [r,g,b] = [px.data[i],px.data[i+1],px.data[i+2]];
    // El avatar del héroe puede ser rojo y sigue visible fuera de turno.
    const x = (i / 4 % px.width) / px.width;
    if ((x < .28 && r>145 && r>2*g && r>1.8*b) || (x > .72 && g>140 && g>1.6*r && g>1.2*b)) active++;
  }
  return active > px.width * px.height / 4 * .045;
}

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
  failures?: { index: number; reason: string; raw: string }[];
  blinds?: Blinds;
  turn?: boolean;
  four?: boolean;
  depth?: number;
  bubble?: number;
}

export class TableReader {
  private readonly reader = new AmountReader(profile.digits, variants);
  private previous = "";

  private lastBlinds = "";
  private lastStack?: number;

  read(px: Pixels[], postflop: boolean, design: Design = "auto", setup = false): LiveTable {
    const rest = px.slice(SLOTS.length + 3);
    const n = RIVALS.length;
    const plates = rest.slice(0, n);
    const [button, ...markers] = rest.slice(n, 2*n+1);
    const backs = rest.slice(2*n+1, 3*n+1);
    const seats = plates.map((plate,i) => liveSeat(plate, backs[i], markers[i]));
    const sides = [41,44].map(i => liveSeat(px[i], px[i+2], px[i+1]));
    const four = design === "four" || (design === "auto" && sides.some(s => s.occupied)
      && !seats.some((s,i) => i !== 4 && s.holding) && !seats[1].occupied && !seats[7].occupied);
    if (four) {
      seats.fill({occupied:false, holding:false, dealer:false});
      seats[4] = liveSeat(plates[4], backs[4], markers[4]);
      seats[1] = sides[0];
      seats[7] = sides[1];
    }
    const ring = readRing(hasDealer(button), seats);
    const holding = RIVALS.filter((_, i) => seats[i].holding);
    const key = JSON.stringify([ring, holding]);
    const stable = key === this.previous;
    this.previous = key;
    const amounts: Amounts = {};
    const rejected: string[] = [];
    const failures: NonNullable<LiveTable["failures"]> = [];
    const read = (field: Field, index: number, colour: TextColour, bubble = false) => {
      const tile = px[index];
      const result = this.reader.readLive(tile, { x:0, y:0, width:tile.width, height:tile.height }, colour, SURE);
      const value = accepted(field, result);
      if (value === undefined) {
        const reason = result.value === null ? "ilegible" : result.confidence < SURE ? "conf." + result.confidence.toFixed(4) : "inválido";
        const message = (bubble ? "globo" : field) + "=" + reason;
        rejected.push(message);
        failures.push({ index, reason:message, raw:result.raw || "∅" });
      } else if (!bubble) amounts[field] = value;
      return value;
    };
    const blinds = readBlinds(px[39]);
    const confirmed = blinds && this.lastBlinds === JSON.stringify(blinds) ? blinds : undefined;
    this.lastBlinds = JSON.stringify(blinds);
    let depth: number | undefined;
    // La profundidad se mide una vez para elegir la tabla. Sin bote ni pago preflop.
    if (postflop || (setup && confirmed)) {
      const chips = read("stack", 9, "white");
      if (confirmed && chips && chips === this.lastStack) depth = chips/confirmed.big;
      this.lastStack = chips;
      if (!postflop) delete amounts.stack;
    } else this.lastStack = undefined;
    let bubble: number | undefined;
    if (postflop) {
      read("pot", 7, "yellow");
      read("call", 8, "button");
      // El globo excluye las apuestas aún en mesa. No puede sustituir al total.
      if (amounts.pot === undefined) bubble = read("pot", 38, "white", true);
      seats.forEach((seat, i) => {
        if (!seat.occupied) return;
        const index = four && i === 1 ? 41 : four && i === 7 ? 44 : 10+i;
        read(RIVALS[i], index, "white");
      });
    }
    return { ring:stable ? ring : null, holding:stable ? holding : [], amounts, rejected, failures,
      blinds:confirmed, turn:myTurn(px[40]), four, depth, bubble };
  }
}
