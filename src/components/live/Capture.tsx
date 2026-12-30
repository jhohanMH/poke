import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { inflateSync } from "fflate";
import { flushSync } from "react-dom";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import type { Card } from "@/shared/cards";
import { CARD_TILE, type Pixels, type Roi } from "@/vision/atlas";
import { CardReader, type CardReading } from "@/vision/card-reader";
import { HandTracker, doubtful, SURE } from "@/vision/hand-tracker";
import { BCPOKER_MOBILE } from "@/vision/profiles/bcpoker-mobile";
import { TableIdentity } from "@/vision/table-id";
import { readBlinds } from "@/vision/blinds";
import { compactTiles, compactIndex, recoverPosition, defaultZones, DESIGNS, type Design, LIVE_ZONES, TableReader, type LiveTable } from "@/vision/live-table";
import { BarUpdates, RejectionLog } from "./messages";
import { LiveHistory } from "./history";
import { Stabilizer } from "@/vision/stabilizer";

type NativeZone = Roi & { w: number; h: number };
type Frame = { id: string; crops: (string | null)[] };
declare global {
  interface Window {
    __apexFrame?: (crops: (string | null)[], frame?:number, recording?:boolean) => boolean;
  }
}
type ServiceState = "live" | "retry" | "restart" | "stopped";
const native = registerPlugin<{
  start(options: { zones: NativeZone[] }): Promise<void>;
  stop(): Promise<void>;
  rejected(options: { detail: string }): Promise<void>;
  diagnostic(options:{op:string}):Promise<{active:boolean;error?:string}>;
  observation(data:Record<string,unknown>):Promise<void>;
  copyLog(): Promise<void>;
  shouldResume(): Promise<{ resume: boolean }>;
  update(options: { text?: string; zones?: NativeZone[]; config?: string }): Promise<void>;
  addListener(event: "state", cb: (event: { status: ServiceState }) => void): Promise<PluginListenerHandle>;
}>("Capture");


const sized = (zones: Roi[], design: Design) => zones.map((z, i) => {
  const source = design === "compact" && i >= 59 ? zones.findIndex((_,j) => compactIndex(j) === i) : i;
  return { ...(zones[source] ?? z), w: LIVE_ZONES[i].w, h: LIVE_ZONES[i].h };
});
const key = BCPOKER_MOBILE.id + ":capture";
const tile = { ...CARD_TILE, x: 0, y: 0 };

export class LiveReader {
  private previous: Pixels[] = [];
  private identity = new TableIdentity();
  private compact = false;
  private design?: Design;
  private seats = new TableReader();
  private reader = new CardReader(BCPOKER_MOBILE.cards);
  private streak = Array<number>(7).fill(0);
  private stable = new Stabilizer(7, 500, 250);
  private tracker = new HandTracker();
  private history = new LiveHistory();
  private pendingSince?: number;
  private board = false;
  private hero = false;

  decode({ crops, id }: Frame, design: Design = "auto", setup = false, inferLevel = true) {
    if (crops.length !== LIVE_ZONES.length) throw Error("Faltan recortes");
    const tiles = crops.map((encoded, i) => {
      const { w, h } = LIVE_ZONES[i];
      if (encoded === null) {
        if (!this.previous[i]) throw Error("Falta recorte inicial");
        return this.previous[i];
      }
      const fromBase64 = (Uint8Array as unknown as { fromBase64?: (value: string) => Uint8Array }).fromBase64;
      const compressed = encoded.startsWith("~");
      const payload = compressed ? encoded.slice(1) : encoded;
      const bytes = fromBase64 ? fromBase64(payload) : atob(payload);
      const packed = typeof bytes === "string" ? new Uint8Array(bytes.length) : bytes;
      if (typeof bytes === "string") {
        for (let i = 0; i < bytes.length; i++) packed[i] = bytes.charCodeAt(i);
      }
      const size = w * h * 4;
      const data = compressed ? inflateSync(packed, { out: new Uint8Array(size + 1) }) : packed;
      if (data.length !== size) throw Error("Tamaño incorrecto");
      return { width: w, height: h, data };
    });
    this.previous = tiles;
    return this.observe(tiles, Number(id), design, setup, inferLevel);
  }

  observe(tiles: Pixels[], ms: number, design: Design = "auto", setup = false, inferLevel = true) {
    const alt = compactTiles(tiles);
    const normalBlind = readBlinds(tiles[39]);
    const altBlind = design === "auto" && !normalBlind ? readBlinds(alt[39]) : null;
    const heroSeen = (set: Pixels[]) => set.slice(0,2).every(p => {
      const r = this.reader.read(p,tile);
      return r.present && r.card !== null && r.confidence >= SURE;
    });
    const useCompact = design === "compact" || (design === "auto" && !normalBlind &&
      (!!altBlind || (!heroSeen(tiles) && (this.compact || heroSeen(alt)))));
    if (useCompact) tiles = alt;
    const switched = this.design !== undefined && (this.design !== design || useCompact !== this.compact);
    this.design = design;
    this.compact = useCompact;
    if (switched) this.identity = new TableIdentity();
    if (switched || this.identity.changed(tiles[58])) {
      this.seats = new TableReader();
      this.history = new LiveHistory();
      this.tracker = new HandTracker();
      this.streak.fill(0);
      this.stable = new Stabilizer(7, 500, 250);
      this.hero = this.board = false;
      this.pendingSince = undefined;
      return { slots:null, table:{changedTable:true,ring:null,holding:[],amounts:{},rejected:[]} as LiveTable };
    }
    const readings = tiles.slice(0, 7).map(px => this.reader.read(px, tile));
    const slots = this.push(readings, ms);
    if (!slots) {
      this.seats.newHand();
      this.history = new LiveHistory();
      this.pendingSince = undefined;
      return { slots, table: null };
    }
    // Tres zonas claras de otra app también pueden quedar marcadas como dudosas.
    // Conservar las marcas para corregirlas, sin iniciar el OCR solo por ellas.
    const evidence = !setup || slots.slice(0, 5).some(s => s.card !== null && !s.uncertain);
    const postflop = evidence && slots.slice(2, 5).every((s, i) =>
      readings[i+2].present && (s.card !== null || s.uncertain));
    const table = this.seats.read(tiles, postflop, useCompact ? "compact" : design, setup && readings.slice(0, 2).every(r => r.present), true);
    if (useCompact && design === "auto") table.failures?.forEach(f => f.index = compactIndex(f.index));
    // Al aparecer otra carta, retirar la decisión anterior desde el primer fotograma.
    const count = slots.findIndex(s => s.uncertain || s.card === null);
    const ready = count < 0 ? slots.length : count;
    const unsettled = readings.some((r,i) => i >= ready && r.present);
    this.pendingSince = unsettled ? this.pendingSince ?? ms : undefined;
    table.transition = this.pendingSince !== undefined && ms - this.pendingSince < 2500;
    const observedRing = table.ring;
    this.history.observe(table, unsettled ? 0 : ready);
    // La memoria de la mano puede suplir un botón oculto, pero no validar un nivel nuevo.
    const verify = inferLevel && !unsettled && !postflop && ready === 2 &&
      observedRing && JSON.stringify(observedRing) === JSON.stringify(table.ring);
    this.seats.reconcile(table, verify ? ready : 0);
    if (inferLevel && !unsettled && !postflop && ready === 2) recoverPosition(table);
    return { slots, table };
  }

  push(readings: CardReading[], ms: number) {
    const cards = this.stable.push(readings, ms);
    const unread = this.stable.unread;
    const filled = (c: Card | null, i: number) => c !== null || unread[i];
    const board = cards.some((c, i) => i >= 2 && filled(c, i));
    const hero = cards.slice(0, 2).some(filled);
    const previous = this.tracker.hands.at(-1);
    const changed = previous && cards.slice(0, 2).some((c, i) =>
      c !== null && previous.hero && previous.hero[i] !== c);
    if ((this.board && !board) || (this.hero && !hero && !board) || changed) {
      this.board = this.hero = false;
      this.tracker = new HandTracker();
      this.streak.fill(0);
      this.stable = new Stabilizer(7, 500, 250);
      return null;
    }
    this.board = board;
    this.hero = hero;
    this.tracker.push({ cards, unread, readings, time: ms / 1000, pot: null, stack: null });
    const hand = this.tracker.hands.at(-1);
    return cards.map((c, i) => {
      const evidence = hand?.evidence[i];
      const clear = i >= 2 && c !== null && evidence?.card === c && readings[i].card === c &&
        readings[i].confidence >= .96 && !readings[i].dimmed &&
        !readings.some((r,j)=>i!==j && r.card === c);
      this.streak[i] = clear ? this.streak[i]+1 : 0;
      return {
        confidence: readings[i].confidence,
        card: evidence?.card ?? c,
        uncertain: filled(c, i) && (!evidence || (doubtful(evidence) && this.streak[i]<5) || readings[i].confidence < SURE || readings[i].card !== evidence.card),
      };
    });
  }
}

export type Observation = ReturnType<LiveReader["push"]>;

export async function resumeCapture() {
  if (Capacitor.getPlatform() !== "android") return false;
  return native.shouldResume().then(result => result.resume, () => false);
}

const designKey = key + ":design";
function savedDesign(): Design {
  const id = localStorage.getItem(designKey);
  return id && Object.hasOwn(DESIGNS, id) ? id as Design : "auto";
}

function savedZones(design: Design) {
  const defaults = defaultZones(design);
  try {
    const raw = localStorage.getItem(key + ":" + design) ?? (design === "auto" ? localStorage.getItem(key) : null);
    const saved: Roi[] = JSON.parse(raw ?? "null");
    if (Array.isArray(saved) && [7,38,47,defaults.length].includes(saved.length) && saved.every(z =>
      [z.x, z.y, z.width, z.height].every(Number.isFinite) &&
      z.x >= 0 && z.y >= 0 && z.width >= 0.01 && z.width <= 0.6 && z.height >= 0.01 &&
      z.height <= 0.2 && z.x + z.width <= 1 && z.y + z.height <= 1)) return [...saved, ...defaults.slice(saved.length)];
  } catch { /* Se puede iniciar con el perfil original. */ }
  return defaults;
}

export function useCapture(receive: (result: Observation, table: LiveTable | null) => void, text: string, invalidate: () => void, setup: boolean, config: string, inferLevel = true, advance?: () => void, context = "") {
  const [design, setDesign] = useState<Design>(() => typeof window === "undefined" ? "auto" : savedDesign());
  const [zones, setZones] = useState(() => savedZones(design));
  const rejections = useRef(new RejectionLog());
  const decode = useEffectEvent((reader: LiveReader, frame: Frame) => {
    const result = reader.decode(frame, design, setup, inferLevel);
    const details = result.table?.failures?.map(({index, reason, raw}) => {
      const z = zones[index];
      const box = [z.x*1080,z.y*2340,z.width*1080,z.height*2340].map(Math.round).join(",");
      return reason + " xywh1080=" + box + " bruto=" + raw;
    });
    const lines = rejections.current.update(details ?? [], performance.now());
    if (lines.length) void native.rejected({ detail: lines.join("|") });
    return result;
  });
  const [status, setStatus] = useState<"web" | "starting" | "live" | "retry" | "stopped">(
    () => Capacitor.getPlatform() === "android" ? "starting" : "web"
  );
  const [error, setError] = useState("");
  const [copy, setCopy] = useState("Copiar registro");
  const [edit, setEdit] = useState(false);
  const onLost = useEffectEvent(invalidate);
  const onRead = useEffectEvent(receive);
  const zonesForLog = useEffectEvent(() => ({design,zones}));
  const snapshot = useEffectEvent(() => ({action:text,config}));
  const onFrame = useEffectEvent(() => advance?.());

  const start = useCallback(async () => {
    setStatus("starting");
    setError("");
    try {
      // La respuesta confirma la solicitud. Solo el servicio confirma que está en marcha.
      await native.start({ zones: sized(savedZones(savedDesign()),savedDesign()) });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Revisa los permisos de captura y superposición");
      setStatus("retry");
    }
  }, []);

  useEffect(() => {
    if (Capacitor.getPlatform() !== "android") return;
    let alive = true;
    let enabled = false;
    let reader = new LiveReader();
    let handle: PluginListenerHandle | undefined;
    let hand=1, turn=0, playing=false, last="";
    window.__apexFrame = (crops,frame,recording) => {
      if (!alive || !enabled) return false;
      try {
        const at = performance.now();
        const { slots, table } = decode(reader, { crops, id: String(at) });
        // El WebView oculto puede dejar de pintar. Confirmar el lote sin esperar al repintado.
        flushSync(() => onRead(slots, table));
        onFrame();
        if (!slots) { hand++; playing=false; }
        if (table?.turn && !playing) turn++;
        playing=!!table?.turn;
        if (recording) {
          const {action,config}=snapshot();
          const reason=config.match(/espera=(.*?) cartas=/)?.[1] ?? "";
          const stamp=JSON.stringify([hand,turn,playing,action,reason,table?.paid]);
          void native.observation({frame,hand,turn,action,config,reason,slots,table,
            call:table?.amounts.call,stack:table?.setupStack,pot:table?.amounts.pot,
            position:table?.ring?.me,paid:table?.paid,summary:stamp!==last,
            zones:stamp!==last ? zonesForLog() : undefined});
          last=stamp;
        }
        return true;
      } catch {
        flushSync(onLost);
        reader = new LiveReader();
        return false;
      }
    };
    async function connect() {
      handle = await native.addListener("state", ({ status }) => {
        if (!alive) return;
        enabled = status === "live";
        if (!enabled) onLost();
        if (status === "restart") {
          void start();
          return;
        }
        if (enabled) reader = new LiveReader();
        setStatus(status);
        if (status !== "live") setEdit(false);
      });
      if (!alive) return handle.remove();
      await start();
    }
    void connect().catch(() => {
      if (alive) {
        setError("No se pudo conectar al servicio de captura");
        setStatus("retry");
      }
    });
    return () => {
      alive = false;
      delete window.__apexFrame;
      void handle?.remove();
      void native.stop();
    };
  }, [start]);

  useEffect(() => {
    if (status === "live") void native.update({ config });
  }, [config, status]);
  const bar = useRef(new BarUpdates());
  useEffect(() => {
    if (status !== "live") {
      bar.current = new BarUpdates();
      return;
    }
    const message = bar.current.next(text, performance.now(), context);
    if (message) void native.update({ text:message });
  });
  useEffect(() => {
    if (status === "live") void native.update({ zones: sized(zones,design) });
  }, [zones, status, design]);

  if (status === "web") return { controls: null, gate: null };
  const gate = status !== "live" && (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 px-4 text-center">
      <p role="status">{status === "starting" ? "Esperando permisos de captura…" :
        status === "stopped" ? "Captura detenida" : error || "Vuelve a autorizar la captura"}</p>
      {status !== "starting" && <button className="rounded-xl bg-accent px-5 py-3 font-bold text-felt" onClick={start}>
        {status === "stopped" ? "Iniciar captura" : "Reintentar"}
      </button>}
    </div>
  );
  const controls = <>
    <Diagnostics live={status==="live"} />
    <button onClick={() => void native.copyLog().then(() => setCopy("Registro copiado"), () => setCopy("Error al copiar"))}>{copy}</button>
    {status === "live" && <>
      <button onClick={() => setEdit(true)}>Ajustar zonas</button>
      <button onClick={() => void native.stop()}>Detener</button>
    </>}
    {edit && <div className="fixed inset-0 z-30 overflow-auto bg-felt p-5 text-base">
      <h2>Zonas relativas · X, Y, ancho y alto</h2>
      <label>Diseño de mesa
        <select className="ml-2 rounded-lg bg-panel p-3" value={design} onChange={e => {
          const next = e.target.value as Design;
          localStorage.setItem(key + ":" + design, JSON.stringify(zones));
          localStorage.setItem(designKey, next);
          setDesign(next);
          setZones(savedZones(next));
        }}>
          {Object.entries(DESIGNS).map(([id,name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>
      <p className="my-3 text-sm text-muted">El diseño automático detecta los asientos laterales. En mesas de cuatro se usan B, E y H.</p>
      {zones.map((zone, i) => (design === "four" && i >= 10 && i < 38 && ![14,19,24,33].includes(i)) ||
        ((design === "ring" || design === "compact") && i >= 41 && i < 47) || (design !== "auto" && i >= 59) ? null : <fieldset key={i} className="my-3 grid grid-cols-2 gap-2">
        <legend>{LIVE_ZONES[i].label}</legend>
        {(["x", "y", "width", "height"] as const).map(k => {
          const min = k === "x" || k === "y" ? 0 : 0.01;
          const max = { x: 1-zone.width, y: 1-zone.height, width: Math.min(0.6, 1-zone.x), height: Math.min(0.2, 1-zone.y) }[k];
          return <label key={k}>{k} {zone[k].toFixed(3)}
            <input className="block w-full" type="range" min={min} max={max} step="0.001" value={zone[k]}
              onChange={e => setZones(zones.map((z, j) => j === i ? { ...z, [k]: e.target.valueAsNumber } : z))} />
          </label>;
        })}
      </fieldset>)}
      <button onClick={() => setZones(defaultZones(design))}>Restablecer</button>
      <button className="sticky bottom-1 rounded-lg bg-accent p-4 text-felt" onClick={() => { localStorage.setItem(key + ":" + design, JSON.stringify(zones)); setEdit(false); }}>Guardar</button>
    </div>}
  </>;
  return { controls, gate };
}

function Diagnostics({live}:{live:boolean}) {
  const [opened,open]=useState(false);
  const [recording,setRecording]=useState(false);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState("");
  async function run(op:string) {
    if (op==="delete" && !confirm("¿Eliminar todas las sesiones de diagnóstico locales?")) return;
    setBusy(true);
    setNotice("");
    try {
      const result=await native.diagnostic({op});
      setRecording(!!result?.active);
      setNotice(op==="export" ? "ZIP guardado" : op==="delete" ? "Sesiones eliminadas" : result?.error ?? "");
    } catch(e) { setNotice(e instanceof Error?e.message:"Error de diagnóstico"); }
    finally { setBusy(false); }
  }
  return <>
    <button onClick={()=>{open(true);void run("status");}}>Diagnóstico</button>
    {opened && <div role="dialog" aria-label="Diagnóstico" className="fixed inset-0 z-40 overflow-auto bg-felt p-6 text-base">
      <h2 className="text-xl font-bold">Diagnóstico del torneo</h2>
      <p className="my-4">Al grabar se guarda la pantalla completa en segundo plano, incluidos nombres, cartas y notificaciones. Sin audio ni envío automático. Activa No molestar y evita abrir otras aplicaciones. Usa esta opción solo donde esté permitido.</p>
      <p>● indica grabación junto al consejo. ⚠ indica un fallo de grabación. Las sugerencias también se guardan para revisión. Calcula 1,35 GB por hora más espacio para exportar.</p>
      <div className="my-5 grid gap-3">
        {live && <button disabled={busy} className="rounded-xl bg-accent p-3 font-bold text-felt" onClick={()=>void run(recording?"stop":"start")}>{recording?"Finalizar grabación":"Grabar sesión de diagnóstico"}</button>}
        <button disabled={busy||recording} onClick={()=>void run("export")}>Exportar sesiones cerradas (ZIP)</button>
        <button disabled={busy||recording} onClick={()=>void run("delete")}>Eliminar sesiones locales</button>
        <p role="status">{busy?"Procesando…":notice || (recording?"Grabación activa. Vuelve a la mesa.":"")}</p>
        <button disabled={busy} onClick={()=>open(false)}>Volver</button>
      </div>
    </div>}
  </>;
}
