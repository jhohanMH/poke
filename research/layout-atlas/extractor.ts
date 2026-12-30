/**
 * Lee una mesa de BCPoker a partir de los mapas de esta carpeta: primero reconoce el diseño y después lee cada caja.
 * Si no reconoce ninguno, no lee nada. Usa los lectores de src/ sin modificarlos.
 */
import { readFileSync } from "node:fs";
import { cardName, type Card } from "@/shared/cards";
import { AmountReader, parseAmount } from "@/vision/amount-reader";
import { CARD_BOX, CARD_TILE, type Pixels } from "@/vision/atlas";
import { CardReader } from "@/vision/card-reader";
import { InkMap, TemplateSet, type Blob } from "@/vision/glyph";
import { BCPOKER_MOBILE } from "@/vision/profiles/bcpoker-mobile";

type Box = [x: number, y: number, w: number, h: number];
interface Element { nombre: string; caja_px: Box; asiento?: number }
export interface Layout { layout: string; elementos: Element[]; extra?: Element[] }

export interface Table {
  layout: string | null;
  pot: number | null;
  hero_stack: number | null;
  seat_stack: Record<number, number | null>;
  bet_seat: Record<number, number | null>;
  dealer: number | null;
  /** Qué hace el botón de la derecha. "ilegible": el botón está, pero no se sabe qué dice. */
  accion: { tipo: "call" | "arrow" | "allin" | "ilegible"; estado: "activo" | "gris_preseleccion"; importe: number | null } | null;
  raise: "activo" | "atenuado" | null;
  clock: Record<number, number | null>;
  hero_cards: (Card | null)[];
  board: (Card | null)[];
  blinds: { small: number; big: number; ante: number | null } | null;
}

export const LAYOUTS = ["bcpoker-torneo-8", "bcpoker-cash-6", "bcpoker-cash-4"].map(
  (id) => JSON.parse(readFileSync(new URL(`./${id}.json`, import.meta.url), "utf8")) as Layout,
);
const amounts = new AmountReader(BCPOKER_MOBILE.digits);
const digits = new TemplateSet(BCPOKER_MOBILE.digits);
const cards = new CardReader(BCPOKER_MOBILE.cards);
const ink = new InkMap(1080 * 200);

type Test = (r: number, g: number, b: number) => boolean;
const at = (px: Pixels, x: number, y: number) => {
  const p = 4 * (y * px.width + x);
  return [px.data[p], px.data[p + 1], px.data[p + 2]] as const;
};
/** Recorte con la tinta en blanco puro sobre negro. */
function inked(px: Pixels, [x0, y0, w, h]: Box, test: Test): Pixels {
  const data = new Uint8ClampedArray(4 * w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.fill(test(...at(px, x0 + x, y0 + y)) ? 255 : 0, 4 * (y * w + x), 4 * (y * w + x) + 4);
  return { data, width: w, height: h };
}
const whole = (px: Pixels) => ({ x: 0, y: 0, width: px.width, height: px.height });
const white = (min: number): Test => (r, g, b) => Math.min(r, g, b) > min;
const amount = (px: Pixels, box: Box, min = 150) => {
  const cut = inked(px, box, white(min));
  return amounts.read(cut, whole(cut), "white");
};
/** Color central de la corona de un botón redondo, sin su texto. */
function ring(px: Pixels, [x, y, w, h]: Box) {
  const c: number[][] = [[], [], []];
  for (let a = 0; a < 360; a += 3) at(px, Math.round(x + w / 2 + 56 * Math.cos((a * Math.PI) / 180)), Math.round(y + h / 2 + 56 * Math.sin((a * Math.PI) / 180))).forEach((v, i) => c[i].push(v));
  return c.map((v) => v.sort((a, b) => a - b)[60]);
}
const share = (px: Pixels, [x, y, w, h]: Box, test: Test) => {
  let n = 0;
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) if (test(...at(px, i, j))) n++;
  return n / (w * h);
};

/** Una carta de cualquier tamaño, llevada a la tesela que espera el lector. */
function card(px: Pixels, [x, y, w, h]: Box): Card | null {
  const out: Pixels = { data: new Uint8ClampedArray(4 * CARD_TILE.width * CARD_TILE.height), width: CARD_TILE.width, height: CARD_TILE.height };
  const [sx, sy] = [w / CARD_BOX.width, h / CARD_BOX.height];
  for (let j = 0; j < out.height; j++)
    for (let i = 0; i < out.width; i++) {
      const [u, v] = [x + (i - CARD_BOX.x + 0.5) * sx - 0.5, y + (j - CARD_BOX.y + 0.5) * sy - 0.5];
      const [c, r] = [Math.max(0, Math.floor(u)), Math.max(0, Math.floor(v))];
      const [f, g] = [u - c, v - r];
      const [a, b, d, e] = [at(px, c, r), at(px, c + 1, r), at(px, c, r + 1), at(px, c + 1, r + 1)];
      for (let k = 0; k < 3; k++) out.data[4 * (j * out.width + i) + k] = (1 - g) * ((1 - f) * a[k] + f * b[k]) + g * ((1 - f) * d[k] + f * e[k]);
      out.data[4 * (j * out.width + i) + 3] = 255;
    }
  return cards.read(out, whole(out)).card;
}

/** «160/320(40)» o «$0.02/0.05»: letra casi del color del tapete. Se lee de derecha a izquierda hasta lo que no es cifra. */
function blinds(px: Pixels, box: Box): Table["blinds"] {
  const light: number[] = [];
  for (let y = box[1]; y < box[1] + box[3]; y += 2) for (let x = box[0]; x < box[0] + box[2]; x += 2) light.push(Math.max(...at(px, x, y)));
  const cut = light.sort((a, b) => a - b)[light.length >> 1] + 17;
  const mask = inked(px, box, (r, g, b) => Math.max(r, g, b) > cut);
  ink.threshold(mask, whole(mask), (r) => r > 0);
  const blobs = ink.blobs(8).sort((a, b) => b.x0 - a.x0);
  const high = (b: Blob) => b.y1 - b.y0;
  let text = "";
  for (const b of blobs) {
    const [w, h] = [b.x1 - b.x0, high(b)];
    if (h <= 8 && w <= 8) text = `.${text}`;
    else if (h >= 27) text = (w >= 12 ? "/" : text.includes(")") ? "(" : ")") + text;
    else {
      const m = digits.match(ink.glyph([b]));
      if (h < 18 || m.score < 0.72 || m.margin < 0.03 || !/\d/.test(m.label)) break;
      text = m.label + text;
    }
  }
  const m = /(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)(?:\((\d+)\))?$/.exec(text);
  if (!m || Number(m[2]) <= Number(m[1])) return null;
  return { small: Number(m[1]), big: Number(m[2]), ante: m[3] ? Number(m[3]) : null };
}

// La cámara exterior mueve la mesa. Localizar las placas por el contraste de
// sus dos extremos oscuros con el texto blanco y el tapete fuera de la placa.
function camera(px: Pixels, l: Layout, empty: Table): Table | null {
  const green: Test = (r, g, b) => g > r + 24 && g > b && g > 100;
  const warm: Test = (r, g, b) => r > b + 22 && r > g && g > 45;
  if (share(px, [300, 700, 420, 860], green) < 0.28 ||
      share(px, [0, 0, 1080, 100], warm) + share(px, [995, 50, 85, 2100], warm) < 0.15) return null;
  const box = (name: string) => l.elementos.find(e => e.nombre === name)!.caja_px;
  function plate(name: string, dx: number, dy: number) {
    const [left, top, w, h] = box(name);
    let best = 0, cx = 0, cy = 0;
    const value = (x: number, y: number) => px.data[4 * (y * px.width + x) + 1];
    for (let y = top + h/2 - dy; y <= top + h/2 + dy; y += 3) {
      for (let x = Math.max(65, left + w/2 - dx); x <= Math.min(1014, left + w/2 + dx); x += 3) {
        if (value(x-44,y) > 125 || value(x+44,y) > 125) continue;
        let score = 0;
        if (name === "hero_stack" && value(x-35,y-40)>205 && value(x+35,y-40)>205) continue;
        if (value(x-48,y-29)>210 && value(x+48,y-29)>210) continue;
        if ([ -21,-12,12,21 ].filter(k=>value(x+k,y)>165).length < 2) continue;
        if (value(x-36,y-12)>145 || value(x+36,y+12)>145 || value(x,y+20)>155) continue;
        if (name === "seat_stack_2" && !green(...at(px,x,y+38))) continue;
        for (const k of [-48,-40,40,48]) {
          score += value(x+k,y-30) + value(x+k,y+30) - value(x+k,y-10) - value(x+k,y+10);
        }
        for (let k = -24; k <= 24; k += 6) score += value(x+k,y) - value(x+k,y+18);
        if (score > best) { best = score; cx = x; cy = y; }
      }
    }
    return { x: cx, y: cy, score: best };
  }
  const north = plate("seat_stack_2", 195, 245);
  const hero = plate("hero_stack", 200, 245);
  if (north.score < 800 || hero.score < 100 || Math.abs(north.x-hero.x)>145 ||
      hero.y-north.y < 900 || hero.y-north.y > 1610) return null;
  const out: Table = { ...empty, layout: l.layout, seat_stack: {1:null,2:null,3:null},
    clock: {1:null,2:null,3:null}, bet_seat: {0:null,1:null,2:null,3:null},
    hero_cards: [null,null], board: [null,null,null,null,null] };
  const stack = ({x,y}: typeof hero) => {
    const cut: Box = [x-41,y-19,82,38];
    const votes = new Map<number, number>();
    for (let k=150;k<=230;k+=5) {
      const m=inked(px,cut,white(k));
      const r=amounts.readScored(m,whole(m),"white");
      if (r.value !== null && /^\d+\.\d{2}$/.test(r.raw ?? "")) votes.set(r.value,(votes.get(r.value)??0)+1);
    }
    const [best]=votes;
    return votes.size===1 && best[1]>=2 ? best[0] : null;
  };
  out.hero_stack = stack(hero);
  out.seat_stack[2] = stack(north);
  const disc: Box = [north.x+68,north.y-14,24,28];
  if (share(px,disc,white(210)) > 0.65) out.dealer = 2;
  // El verde turquesa de la cámara no equivale a pasar. Exigir la X roja,
  // la corona opuesta y la anchura de la leyenda «Pasar» bajo el botón.
  const localInk = new InkMap(500*650);
  const patch = inked(px,[120,1350,500,650],(r,g,b)=>r>165 && r>g+55 && r>b+35);
  localInk.threshold(patch,whole(patch),r=>r>0);
  const folds = localInk.blobs(1800).filter(q=>q.x1-q.x0>60 && q.y1-q.y0>80);
  if (folds.length === 1) {
    const f=folds[0];
    const w=f.x1-f.x0;
    const x=Math.round(120+(f.x1+f.x0)/2 + 3.1*w);
    const y=1350+f.y1;
    if (x>=1000) return out;
    const color=share(px,[x-36,y-60,72,40],(r,g,b)=>g>185 && b>170 && g-r>50);
    const label=inked(px,[x-74,y+2,148,60],white(207));
    localInk.threshold(label,whole(label),r=>r>0);
    const letters=localInk.blobs(15);
    const width=Math.max(...letters.map(q=>q.x1))-Math.min(...letters.map(q=>q.x0));
    if (color>0.3) out.accion={tipo:width>0.60*w && width<0.76*w ? "arrow" : "ilegible",estado:"activo",importe:null};
  }
  return out;
}

export class Extractor {
  private readonly votes = LAYOUTS.map(() => 0);

  /** El diseño se reconoce por las placas de fichas que solo tiene él, sumando lo visto en fotogramas anteriores. */
  private recognise(px: Pixels): Layout | null {
    const plates = LAYOUTS.map((l) => l.layout === "bcpoker-cash-4" ? [] : l.elementos.filter((e) => e.nombre.startsWith("seat_stack_")));
    const key = (e: Element) => e.caja_px.join();
    plates.forEach((mine, i) => {
      const others = new Set(plates.flatMap((p, j) => (j === i ? [] : p.map(key))));
      this.votes[i] += mine.filter((e) => !others.has(key(e)) && amount(px, e.caja_px) !== null).length;
    });
    const best = this.votes.indexOf(Math.max(...this.votes));
    const second = Math.max(...this.votes.filter((_, i) => i !== best));
    return this.votes[best] > 2 * second ? LAYOUTS[best] : null;
  }

  read(px: Pixels): Table {
    const none: Table = { layout: null, pot: null, hero_stack: null, seat_stack: {}, bet_seat: {}, dealer: null, accion: null, raise: null, clock: {}, hero_cards: [], board: [], blinds: null };
    const filmed = camera(px, LAYOUTS.find(l => l.layout === "bcpoker-cash-4")!, none);
    if (filmed) return filmed;
    const l = this.recognise(px);
    // Sin ninguna placa de fichas a la vista no hay mesa: lobby, menú o ventana encima.
    if (!l || !l.elementos.some((e) => e.nombre.startsWith("seat_stack_") && amount(px, e.caja_px) !== null)) return none;
    const all = (start: string) => l.elementos.filter((e) => e.nombre.startsWith(start));
    const box = (name: string) => l.elementos.find((e) => e.nombre === name)!.caja_px;
    const seats = (start: string, read: (b: Box) => number | null) => Object.fromEntries(all(start).map((e) => [e.asiento ?? Number(e.nombre.split("_")[2]), read(e.caja_px)]));
    const out: Table = { ...none, layout: l.layout };

    const [x, y, w, h] = box("pot");
    out.pot = amounts.read(px, { x, y, width: w, height: h }, "yellow");
    out.hero_stack = amount(px, box("hero_stack"));
    out.seat_stack = seats("seat_stack_", (b) => amount(px, b));
    out.bet_seat = seats("bet_seat_", (b) => amount(px, b, 185));
    const yellow = all("dealer_button").filter((e) => share(px, e.caja_px, (r, g, b) => r > 170 && g > 150 && b < 0.45 * g) > 0.25);
    out.dealer = yellow.length === 1 ? yellow[0].asiento! : null;

    const button = box("call");
    const [r, g, b] = ring(px, button);
    const state = g > r + 60 && g > b + 30 ? "activo" : r > 200 && g > 140 && b < 90 ? "allin" : Math.max(r, g, b) - Math.min(r, g, b) < 14 && r > 100 && r < 180 ? "gris_preseleccion" : null;
    if (state) {
      const inner: Box = [button[0] + 7, button[1] + 41, button[2] - 14, 56];
      const mask = inked(px, inner, white(200));
      const importe = amounts.read(mask, whole(mask), "white");
      ink.threshold(mask, whole(mask), (v) => v > 0);
      const blobs = ink.blobs(12);
      const single = blobs.length === 1 && blobs[0].x1 - blobs[0].x0 < 30 && blobs[0].y1 - blobs[0].y0 > blobs[0].x1 - blobs[0].x0;
      const wide = blobs.length >= 5 && Math.max(...blobs.map((q) => q.x1)) - Math.min(...blobs.map((q) => q.x0)) > 95;
      out.accion = {
        estado: state === "gris_preseleccion" ? state : "activo",
        tipo: state === "allin" ? "allin" : importe !== null ? "call" : single ? "arrow" : wide ? "allin" : "ilegible",
        importe: state === "allin" ? null : importe,
      };
    }
    const more = box("raise");
    const [rr, rg, rb] = ring(px, more);
    if (Math.abs(rr - 128) < 25 && Math.abs(rg - 140) < 25 && Math.abs(rb - 110) < 25)
      out.raise = share(px, [more[0] + 44, more[1] + 44, 50, 50], white(225)) > 0.05 ? "activo" : "atenuado";

    out.clock = seats("clock", (b) => {
      // Un avatar claro puede colar manchas: solo valen una o dos cifras del tamaño justo y nada más.
      const mask = inked(px, b, white(225));
      ink.threshold(mask, whole(mask), (v) => v > 0);
      const found = ink.blobs(12).sort((p, q) => p.x0 - q.x0).map((q) => ({ h: q.y1 - q.y0, m: digits.match(ink.glyph([q])) }));
      if (found.length < 1 || found.length > 2 || found.some(({ h, m }) => h < 26 || h > 32 || !/\d/.test(m.label) || m.score < 0.6 || m.margin < 0.15)) return null;
      const n = Number(found.map(({ m }) => m.label).join(""));
      return n > 0 && n <= 30 ? n : null;
    });
    // Quien se está sentando también lleva una cuenta atrás, con las fichas a cero: no es su turno.
    for (const d of Object.keys(out.clock)) if (!out.seat_stack[+d]) out.clock[+d] = null;
    const [hx, hy, , hh] = box("hero_cards");
    out.hero_cards = [card(px, [hx, hy, 104, hh]), card(px, [hx + 120, hy, 104, hh])];
    out.board = all("board_").map((e) => card(px, e.caja_px));
    out.blinds = blinds(px, box("blinds_text"));
    return out;
  }
}
export { cardName, parseAmount };

// Usar un lector por grabación. read() permanece disponible para auditar el OCR bruto.
export class StableExtractor {
  private reader = new Extractor();
  private last = -Infinity;
  private layout: string|null = null;
  private history = new Map<string,{value:string;since:number}>();

  read(px: Pixels, ms: number) {
    if (!Number.isFinite(ms)) throw new RangeError("Tiempo inválido");
    if (ms <= this.last || ms-this.last > 250) {
      this.history.clear();
      this.reader = new Extractor();
    }
    this.last = ms;
    const raw = this.reader.read(px);
    if (!raw.layout || raw.layout !== this.layout) this.history.clear();
    this.layout = raw.layout;
    const next = new Map<string,{value:string;since:number}>();
    const stable = <T,>(key:string, item:T):T|null => {
      if (item == null) return null;
      const value=JSON.stringify(item);
      const prev=this.history.get(key);
      const since=prev?.value===value ? prev.since : ms;
      next.set(key,{value,since});
      return ms-since >= 500 ? item : null;
    };
    const seats=(name:string,items:Record<number,number|null>) =>
      Object.fromEntries(Object.entries(items).map(([i,n])=>[i,stable(name+i,n)]));
    const table:Table = {
      layout:stable("layout",raw.layout),pot:stable("pot",raw.pot),hero_stack:stable("stack",raw.hero_stack),
      dealer:stable("dealer",raw.dealer),accion:stable("accion",raw.accion),raise:stable("raise",raw.raise),
      blinds:stable("blinds",raw.blinds),seat_stack:seats("seat",raw.seat_stack),bet_seat:seats("bet",raw.bet_seat),
      clock:seats("clock",raw.clock),hero_cards:raw.hero_cards.map((c,i)=>stable("hero"+i,c)),
      board:raw.board.map((c,i)=>stable("board"+i,c)),
    };
    const layout=LAYOUTS.find(l=>l.layout===raw.layout);
    const extra=layout && extras(px,layout);
    const confirmed=extra ? {
      fold:stable("fold",extra.fold),
      presets:extra.presets.map((n,i)=>stable("preset"+i,n)),
      pot_recogido:stable("recogido",extra.pot_recogido),
      botes_laterales:stable("laterales",extra.botes_laterales),
    } : null;
    this.history=next;
    return {raw,table,confirmed};
  }
}

// Las fichas de color se separan de las cifras blancas. Si la caja corta
// una cifra de otro bote, rechazar el conjunto en lugar de unir importes.
export function extras(px:Pixels, layout:Layout) {
  const box=(name:string)=>layout.extra?.find(e=>e.nombre===name)?.caja_px;
  const fold=box("fold");
  if (!fold || fold[2]!==138 || layout.layout==="bcpoker-cash-4") return null;
  const [r,g,b]=ring(px,fold);
  const cross=share(px,[fold[0]+43,fold[1]+43,52,52],white(220))>.07;
  const state=!cross ? null : r>135 && r>2*g && r>2*b ? "activo" :
    Math.max(r,g,b)-Math.min(r,g,b)<20 && r>80 ? "gris":null;
  function numeric(area:Box,min:number){
    const votes=[min-16,min,min+16,min+28].map(level=>{
      const mask=inked(px,area,white(level));
      return amounts.readScored(mask,whole(mask),"white");
    }).filter(v=>v.value!==null);
    return votes.length>=2 && votes.every(v=>v.raw===votes[0].raw) ? votes[0].value : null;
  }
  const presets=Array.from({length:5},(_,i)=>{
    const area=box("preset_"+(i+1));
    if(!area || state!=="activo")return null;
    const [x,y]=area;
    const [rr,gg,bb]=ring(px,area);
    if(Math.abs(rr-128)>25 || Math.abs(gg-140)>25 || Math.abs(bb-110)>25)return null;
    return numeric([x+8,y+45,122,48],205);
  });
  const pooled=(name:string)=>{
    const area=box(name);
    if(!area)return null;
    const [x,y,w,h]=area;
    let start=0;
    while(start<w && share(px,[x+start,y,1,h],white(180))===0)start++;
    if(start<5 || start>w*.35)return null;
    let end=start+22;
    // Buscar el espacio entre la ficha y la primera cifra.
    while(end<w*.55 && share(px,[x+end,y,5,h],white(180))>0)end++;
    if(end>=w*.55)return null;
    if(share(px,[x,y,5,h],white(210))>0 || share(px,[x+w-5,y,5,h],white(210))>0)return null;
    return numeric([x+end,y,w-end,h],190);
  };
  return {fold:state,presets,pot_recogido:pooled("pot_recogido"),botes_laterales:pooled("botes_laterales")};
}
