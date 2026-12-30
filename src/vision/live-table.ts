import { PostedLevel } from "./posted-level";
import { positionAt } from "@/gto/preflop-video";
import { SLOTS } from "@/shared/cards";
import type { Move } from "@/strategy/betting";
import { AmountReader, checkArrow, type AmountReading, type TextColour } from "./amount-reader";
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
const standard: Zone[] = [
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
// Mantener las calibraciones 0..46. En automático se reciben los dos
// diseños en el mismo lote para no mezclar importes de instantes distintos.
const bets = [
  [283,1496],[283,1109],[283,768],[283,727],[540,676],
  [796,727],[796,768],[796,1109],[796,1496],[283,936],[796,936],
].map(([x,y],i) => centre("Apuesta " + (RIVALS[i] ?? (i === 9 ? "B · 4" : "H · 4")),x,y,152,42));
const title = centre("Identificador de mesa",540,978,420,38);
const compact = [
  [7,545,743.5,230,63],[8,920,1485,80,60],[9,540,1630,80,60],
  [0,485,1745,96,134],[1,575,1745,96,134],[19,452,1630,30,30],
  [38,540,680,120,60],[39,540,826,540,46],[40,530,1515,620,140],[58,540,788,420,34],
];
const base = [...standard,...bets,title];
export const LIVE_ZONES = [...base,...compact.map(([i,x,y,w,h]) => {
  const zone = centre(base[i].label + " · compacto",x,y,w,h);
  return [0,1,40].includes(i) ? {...zone,w:base[i].w,h:base[i].h} : zone;
})];

export function defaultZones(design: Design) {
  const zones = LIVE_ZONES.map(z => z.roi);
  if (design === "compact") compact.forEach(([i],j) => zones[i] = zones[base.length+j]);
  return zones;
}

export function compactTiles(tiles: Pixels[]) {
  const result = tiles.slice();
  compact.forEach(([i],j) => result[i] = tiles[base.length+j]);
  return result;
}

export function compactIndex(index: number) {
  const j = compact.findIndex(([i]) => i === index);
  return j < 0 ? index : base.length+j;
}

/** Excluye la preselección gris. Retirarse puede quedar rojo por sí solo. Exigir el control derecho verde o dorado. */
export function myTurn(px: Pixels, button = false) {
  let active = 0, sampled = 0;
  for (let i=0; i<px.data.length; i+=16) {
    const [r,g,b] = [px.data[i],px.data[i+1],px.data[i+2]];

    const x = (i / 4 % px.width) / px.width;
    const y = Math.floor(i/4/px.width)/px.height;
    // El fieltro verde alrededor de un botón gris no es una señal de turno.
    if (!button && (x < .78 || x > .92 || y < .25 || y > .75)) continue;
    sampled++;
    if ((g>140 && g>1.6*r && g>1.2*b) || (r>200 && g>115 && g<235 && b<90)) active++;
  }
  return active > sampled * .45;
}

/** La flecha y el botón dorado se distinguen sin leer números preflop. */
export function actionControl(px: Pixels): LiveTable["control"] {
  let gold = 0;
  for (let i=0; i<px.data.length; i+=16) {
    const [r,g,b] = [px.data[i],px.data[i+1],px.data[i+2]];
    if (r>200 && g>115 && g<235 && b<90) gold++;
  }
  if (gold > px.width * px.height / 8) return "allin";
  if (checkArrow(px, {x:0,y:0,width:px.width,height:px.height}) >= SURE) return "check";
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
  bets?: Partial<Record<Rival,number>>;
  changedTable?: boolean;
  pendingLevel?: boolean;
  visibleLevel?: boolean;
  observedCall?: number;
  unmarkedSeats?: Rival[];
  seatTrace?: string;
  priceOnly?: boolean;
  inferredPosition?: boolean;
  ring: Ring | null;
  holding: Rival[];
  amounts: Amounts;
  rejected: string[];
  failures?: { index: number; reason: string; raw: string }[];
  blinds?: Blinds;
  turn?: boolean;
  four?: boolean;
  depth?: number;
  setupStack?: number;
  bubble?: number;
  confirmedAntes?: number;
  multiway?: boolean;
  fieldPending?: boolean;
  closings?: Partial<Record<number, Move[]>>;
  repeat?: boolean;
  paid?: number;
  skippedBlind?: Rival;
  roundedStack?: boolean;
  pricePre?: boolean;
  short?: Rival[];
  needsPut?: boolean;
  control?: "check" | "allin";
  transition?: boolean;
}

// En seis plazas la placa C/G dista solo 41 px de la alternativa D/F.
// Un dorso es una señal más fuerte que tinta aislada en la fila solapada.
export function resolveRows(input: ReturnType<typeof liveSeat>[]) {
  const seats = input.slice();
  if (seats[1].occupied || seats[7].occupied || ![0,2,4,6,8].every(i => seats[i].occupied)) return seats;
  for (const [real,other] of [[2,3],[6,5]]) {
    if (seats[real].holding && !seats[other].holding && !seats[other].dealer)
      seats[other] = {occupied:false,holding:false,dealer:false};
  }
  return seats;
}

// Primer turno sin botón. El máximo menos el pago permite comprobar
// la aportación propia. Exigir que encaje con el orden de los asientos.
function sixPosition(s: LiveTable, seats: Rival[], bets: NonNullable<LiveTable["bets"]>, level: Blinds) {
  const {small,big} = level;
  const call = s.amounts.call;
  if (!call || call > s.setupStack! || !s.holding.length ||
      s.holding.some(r => !seats.includes(r)) ||
      Object.keys(bets).some(r => !seats.includes(r as Rival))) return;
  const high = Math.max(...Object.values(bets));
  const paid = high - call;
  if (high < big || ![0,small,big].includes(paid)) return;
  const sb = paid === big ? 5 : paid === small ? 0 : seats.findIndex(r => bets[r] === small)+1;
  if (!paid && (!sb || sb === 5)) return;
  const pos = (i:number) => positionAt((i+7-sb)%6,6);
  const positions: Ring["positions"] = {};
  let max = big;
  for (const [i,r] of seats.entries()) {
    const p = positions[r] = pos(i+1);
    const v = bets[r];
    if (p > pos(0)) {
      const expected = p === 7 ? big : p === 6 ? small : undefined;
      if (v !== expected || (p >= 6 && !s.holding.includes(r))) return;
    } else if (v !== undefined) {
      if (v < big || !s.holding.includes(r)) return;
      max = Math.max(max,v);
    } else if (s.holding.includes(r)) return;
  }
  if (max !== high) return;
  s.ring = {me:pos(0),positions};
  s.inferredPosition = true;
}

export function recoverPosition(s: LiveTable) {
  const {unmarkedSeats: seats,blinds,bets,holding} = s;
  if (s.ring || !s.turn || s.repeat || s.transition || s.pendingLevel || s.control ||
      !s.setupStack || !s.visibleLevel || !seats ||
      !bets || blinds?.format !== "torneo" || blinds.inferred ||
      s.rejected.some(r => r.startsWith("apuesta"))) return;
  if (seats.join("") === "ACEGI") return sixPosition(s,seats,bets,blinds);
  if (seats.join("") !== "ABDEFHI" || s.amounts.call !== blinds.big) return;
  const small = seats.filter(r => bets[r] === blinds.small);
  if (small.length !== 1) return;
  const sb = seats.indexOf(small[0]);
  const bb = seats[sb+1];
  if (!bb || bets[bb] !== blinds.big || !holding.includes(bb) || !holding.includes(small[0])) return;
  const positions: Ring["positions"] = {};
  for (const [i,r] of seats.entries()) {
    positions[r] = positionAt((i+1-sb+8)%8,8);
    if (i === sb || i === sb+1) continue;
    if (i < sb && bets[r] !== undefined) return;
    if (i > sb+1 && (holding.includes(r) ? bets[r] !== blinds.big : bets[r] !== undefined)) return;
  }
  s.ring = {me:positionAt((8-sb)%8,8),positions};
  s.inferredPosition = true;
}

export class TableReader {
  private readonly reader = new AmountReader(profile.digits, variants);
  private previous = "";

  private lastBlinds = "";
  private lastStack?: number;
  private level?: Blinds;
  private lastPrice = "";
  private anteProof = "";

  private posted = new PostedLevel();

  reconcile(s: LiveTable, count: number) {
    const next = this.posted.observe(s,count);
    if (!next) return;
    this.level = s.blinds = next;
    s.depth = s.setupStack! / next.big;
    this.posted = new PostedLevel();
  }

  newHand() {
    this.posted = new PostedLevel();
    this.previous = this.lastPrice = this.lastBlinds = this.anteProof = "";
    this.lastStack = undefined;
  }

  read(px: Pixels[], postflop: boolean, design: Design = "auto", setup = false, activeOnly = false): LiveTable {
    const rest = px.slice(SLOTS.length + 3);
    const n = RIVALS.length;
    const plates = rest.slice(0, n);
    const [button, ...markers] = rest.slice(n, 2*n+1);
    const backs = rest.slice(2*n+1, 3*n+1);
    const rawSeats = plates.map((plate,i) => liveSeat(plate, backs[i], markers[i]));
    const seats = resolveRows(rawSeats);
    const sides = [41,44].map(i => liveSeat(px[i], px[i+2], px[i+1]));
    const four = design === "four" || (design === "auto" && sides.some(s => s.occupied)
      && !seats.some((s,i) => i !== 4 && s.holding) && !seats[1].occupied && !seats[7].occupied);
    if (four) {
      seats.fill({occupied:false, holding:false, dealer:false});
      seats[4] = liveSeat(plates[4], backs[4], markers[4]);
      seats[1] = sides[0];
      seats[7] = sides[1];
    }
    const heroDeals = hasDealer(button);
    let ring = readRing(heroDeals, seats);
    const unmarkedSeats = !heroDeals && !seats.some(s => s.dealer)
      ? RIVALS.filter((_,i) => seats[i].occupied) : undefined;
    const holding = RIVALS.filter((_, i) => seats[i].holding);
    const vacant = seats.findIndex(s => s.dealer && !s.occupied);
    const key = JSON.stringify([ring, holding, unmarkedSeats,vacant,seats.map(s=>s.occupied)]);
    const stable = key === this.previous;
    this.previous = key;
    const amounts: Amounts = {};
    const rejected: string[] = [];
    const failures: NonNullable<LiveTable["failures"]> = [];
    let roundedStack = false;
    const read = (field: Field, index: number, colour: TextColour, bubble = false) => {
      const tile = px[index];
      const result = this.reader.readLive(tile, { x:0, y:0, width:tile.width, height:tile.height }, colour, SURE,
        level?.format === "torneo" && colour === "white" && !bubble);
      if (field === "stack") roundedStack = /[.,]\d{2}K$/i.test(result.raw ?? "");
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
    // Conservar el nivel entre manos y reiniciar el stack al cambiar las ciegas.
    if (confirmed) {
      if (JSON.stringify(this.level) !== this.lastBlinds) this.lastStack = undefined;
      this.level = confirmed;
    }

    const pendingLevel = !!blinds && !confirmed && JSON.stringify(this.level) !== this.lastBlinds;
    const level = pendingLevel ? undefined : this.level;
    const turn = (design === "compact" ? myTurn(px[8],true) : myTurn(px[40])) &&
      (!activeOnly || !!blinds || heroDeals || seats.some(s => s.holding || s.dealer) || (!!level && seats.some(s=>s.occupied)));
    const prices = postflop && (!activeOnly || turn);
    let depth: number | undefined;
    let setupStack: number | undefined;
    const preflop = turn && !postflop && activeOnly && (level || ring);
    if (prices || (setup && level) || preflop) {
      const chips = read("stack", 9, "white");
      if (chips !== undefined && chips === this.lastStack) {
        setupStack = chips;
        if (level && chips > 0) depth = chips/level.big;
      }
      this.lastStack = chips;
      if (!prices) delete amounts.stack;
    } else this.lastStack = undefined;
    let bubble: number | undefined;
    let confirmedAntes: number | undefined;
    if (prices) {
      read("pot", 7, "yellow");
      const call = read("call", 8, "button");
      if (call === 0 && actionControl(px[8]) !== "check") delete amounts.call;
      // El globo excluye las apuestas aún en mesa. No puede sustituir al total.
      if (amounts.pot === undefined) bubble = read("pot", 38, "white", true);
      seats.forEach((seat, i) => {
        if (!seat.occupied) return;
        const index = four && i === 1 ? 41 : four && i === 7 ? 44 : 10+i;
        read(RIVALS[i], index, "white");
      });
    }
    const bets: LiveTable["bets"] = {};
    let control: LiveTable["control"];
    let observedCall: number | undefined;
    let skippedBlind: Rival | undefined;
    const short: Rival[] = [];
    if (preflop) {
      control = actionControl(px[8]);
      if (control === "check") amounts.call = 0;
      else if (!control) read("call",8,"button");
      for (const [i,r] of RIVALS.entries()) {
        if (!seats[i].occupied && !seats[i].holding) continue;
        if (control === "allin" || (amounts.call && level && amounts.call > level.big * 1.3)) {
          read(r,four && i === 1 ? 41 : four && i === 7 ? 44 : 10+i,"white");
        }
        const index = four && i === 1 ? 56 : four && i === 7 ? 57 : 47+i;
        const tile = px[index];
        // La ficha del repartidor toca el borde inferior derecho de Apuesta I.
        // La franja y=37..41 queda por debajo de los dígitos y parece un punto.
        const height = r === "I" && seats[i].dealer && !four ? tile.height-5 : tile.height;
        const result = this.reader.readLive(tile,{x:0,y:0,width:tile.width,height},"white",SURE,level?.format === "torneo");
        const value = accepted(r,result);
        if (value !== undefined && value > 0) bets[r] = value;
        else if (result.raw) {
          const reason = "apuesta" + r + "=" + (result.value === null ? "ilegible" : "conf." + result.confidence.toFixed(4));
          failures.push({index,reason,raw:result.raw});
          rejected.push(reason);
        }
      }
      if (level?.format === "torneo" && ring && confirmed) {
        for (const r of holding) {
          const p = ring.positions[r];
          const due = p === 6 ? level.small : p === 7 ? level.big : 0;
          if (p === undefined || p <= ring.me || !bets[r] || bets[r]! >= due) continue;
          const i = RIVALS.indexOf(r);
          if ((amounts[r] ?? read(r,four && i === 1 ? 41 : four && i === 7 ? 44 : 10+i,"white")) === 0)
            short.push(r);
        }
      }
      observedCall = amounts.call;
      // Una placa sin cartas justo después del botón puede no participar.
      // Confirmar el número de antes y ambas ciegas antes de quitarla.
      if (ring && level?.format === "torneo" && level.ante > 0 && ring.me < 6) {
        const skip = RIVALS.find(r=>ring?.positions[r] === 6);
        if (skip && !holding.includes(skip) && !bets[skip] && !rejected.some(x=>x.startsWith("apuesta"))) {
          const alt = readRing(heroDeals,seats.map((s,i)=>RIVALS[i]===skip ? {...s,occupied:false} : s));
          const sb = holding.find(r=>alt?.positions[r]===6);
          const bb = holding.find(r=>alt?.positions[r]===7);
          if (alt && sb && bb && bets[sb]===level.small && bets[bb]===level.big) {
            bubble = read("pot",38,"white",true);
            const expected = level.ante*(1+Object.keys(alt.positions).length);
            const tile = px[7];
            const total = this.reader.readLive(tile,{x:0,y:0,width:tile.width,height:tile.height},"yellow",SURE);
            const predicted = expected + Object.values(bets).reduce((a,b)=>a+b,0);
            // Solo cotejar una suma predicha. Nunca publicar un bote de baja confianza.
            const display = total.raw?.endsWith("K") ? Math.round(predicted/10)*10 : predicted;
            if (bubble === expected || (bubble === undefined && total.confidence >= .84 && total.value === display)) {
              ring = alt;
              skippedBlind = skip;
              short.length = 0;
            }
          }
        }
      }
      const previousProof = this.anteProof;
      this.anteProof = "";
      if (ring && level?.format === "torneo" && level.ante > 0) {
        const expected = level.ante * (1 + Object.keys(ring.positions).length);
        const tile = px[38];
        const pool = this.reader.readLive(tile,{x:0,y:0,width:tile.width,height:tile.height},"white",SURE);
        const bubbleValue = accepted("pot",pool);
        if (bubbleValue === expected) confirmedAntes = expected;
        else if (bubbleValue === undefined) {
          const total = px[7];
          const result = this.reader.readLive(total,{x:0,y:0,width:total.width,height:total.height},"yellow",SURE);
          const posted = ring.me === 7 ? level.big : ring.me === 6 ? level.small : 0;
          const predicted = Object.values(bets).reduce((sum,v)=>sum+v,expected+posted);
          // Solo prolongar una confirmación fuerte si se siguen leyendo exactamente
          // los mismos dígitos con las mismas apuestas, nivel, asientos y pago.
          const proof = JSON.stringify([key,ring,level,bets,control,observedCall,result.raw]);
          if (!result.raw?.endsWith("K") && result.value === predicted &&
              (result.confidence >= SURE || (result.confidence >= .84 && previousProof === proof))) {
            confirmedAntes = expected;
            this.anteProof = proof;
          }
        }
      }
      const price = JSON.stringify([key,control,amounts,bets,skippedBlind,confirmedAntes]);
      if (price !== this.lastPrice) {
        delete amounts.call;
        control = undefined;
      }
      // Botón sin placa. Exigir las dos ciegas y el pago en la misma lectura estable.
      if (!ring && !heroDeals && stable && vacant >= 0 && level?.format === "torneo" &&
          amounts.call && setupStack && !rejected.some(x=>x.startsWith("apuesta"))) {
        const candidate = readRing(false,seats.map((s,i)=>i === vacant ? {...s,occupied:true} : s));
        const sb = RIVALS.find(r=>candidate?.positions[r] === 6);
        const bb = RIVALS.find(r=>candidate?.positions[r] === 7);
        if (candidate && sb && bb && holding.includes(sb) && holding.includes(bb) &&
            bets[bb] === amounts.call && bets[sb] === amounts.call/2 &&
            amounts.call >= level.big && (!blinds || amounts.call === level.big) &&
            Object.keys(bets).length === 2 && !holding.includes(RIVALS[vacant])) {
          delete candidate.positions[RIVALS[vacant]];
          ring = candidate;
        }
      }
      this.lastPrice = price;
    } else {
      this.lastPrice = this.anteProof = "";
      if (turn && !postflop) control = actionControl(px[8]);
    }
    const ids = (row: typeof seats) => RIVALS.filter((_,i)=>row[i].occupied).join("");
    const dealer = (heroDeals ? "0" : "") + RIVALS.filter((_,i)=>seats[i].dealer).join("");
    const seatTrace = ids(rawSeats) + "/" + ids(seats) + " botón=" + (dealer || "?");
    return { skippedBlind, roundedStack, seatTrace, unmarkedSeats:stable ? unmarkedSeats : undefined, ring:stable ? ring : null, holding:stable ? holding : [], amounts, rejected, failures,
      blinds:activeOnly ? level : confirmed, turn, control, observedCall, short:stable && (amounts.call || control) ? short : [], bets, pendingLevel, visibleLevel:!!blinds, four, depth, setupStack, bubble, confirmedAntes };
  }
}
