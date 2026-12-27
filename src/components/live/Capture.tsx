import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { flushSync } from "react-dom";
import { useCallback, useEffect, useEffectEvent, useState } from "react";
import { SLOTS, type Card } from "@/shared/cards";
import { CARD_TILE, type Roi } from "@/vision/atlas";
import { CardReader, type CardReading } from "@/vision/card-reader";
import { HandTracker, doubtful, SURE } from "@/vision/hand-tracker";
import { BCPOKER_MOBILE } from "@/vision/profiles/bcpoker-mobile";
import { Stabilizer } from "@/vision/stabilizer";

type Frame = { id: string; crops: string[] };
declare global {
  interface Window {
    __apexFrame?: (crops: string[]) => boolean;
  }
}
type ServiceState = "live" | "retry" | "restart" | "stopped";
const native = registerPlugin<{
  start(options: { zones: Roi[] }): Promise<void>;
  stop(): Promise<void>;
  copyLog(): Promise<void>;
  shouldResume(): Promise<{ resume: boolean }>;
  update(options: { text?: string; zones?: Roi[] }): Promise<void>;
  addListener(event: "state", cb: (event: { status: ServiceState }) => void): Promise<PluginListenerHandle>;
}>("Capture");

const defaults = SLOTS.map(s => BCPOKER_MOBILE.rois[s]);
const key = BCPOKER_MOBILE.id + ":capture";
const tile = { ...CARD_TILE, x: 0, y: 0 };

export class LiveReader {
  private reader = new CardReader(BCPOKER_MOBILE.cards);
  private stable = new Stabilizer(7);
  private tracker = new HandTracker();
  private board = false;
  private hero = false;

  decode({ crops, id }: Frame) {
    if (crops.length !== 7) throw Error("Faltan recortes");
    const readings = crops.map(encoded => {
      const bytes = atob(encoded);
      const data = new Uint8Array(bytes.length);
      for (let i = 0; i < data.length; i++) data[i] = bytes.charCodeAt(i);
      if (data.length !== tile.width * tile.height * 4) throw Error("Tamaño incorrecto");
      return this.reader.read({ ...tile, data }, tile);
    });
    return this.push(readings, Number(id));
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
      this.stable = new Stabilizer(7);
      return null;
    }
    this.board = board;
    this.hero = hero;
    this.tracker.push({ cards, unread, readings, time: ms / 1000, pot: null, stack: null });
    const hand = this.tracker.hands.at(-1);
    return cards.map((c, i) => {
      const evidence = hand?.evidence[i];
      return {
        card: evidence?.card ?? c,
        uncertain: filled(c, i) && (!evidence || doubtful(evidence) || readings[i].confidence < SURE || readings[i].card !== evidence.card),
      };
    });
  }
}

export type Observation = ReturnType<LiveReader["push"]>;

export async function resumeCapture() {
  if (Capacitor.getPlatform() !== "android") return false;
  return native.shouldResume().then(result => result.resume, () => false);
}

function savedZones() {
  try {
    const saved: Roi[] = JSON.parse(localStorage.getItem(key) ?? "null");
    if (Array.isArray(saved) && saved.length === 7 && saved.every(z =>
      z.x >= 0 && z.y >= 0 && z.width >= 0.01 && z.width <= 0.25 && z.height >= 0.01 &&
      z.height <= 0.2 && z.x + z.width <= 1 && z.y + z.height <= 1)) return saved;
  } catch { /* Se puede iniciar con el perfil original. */ }
  return defaults;
}

export function useCapture(receive: (result: Observation, at: number) => void, text: string) {
  const [zones, setZones] = useState(savedZones);
  const [status, setStatus] = useState<"web" | "starting" | "live" | "retry" | "stopped">(
    () => Capacitor.getPlatform() === "android" ? "starting" : "web"
  );
  const [error, setError] = useState("");
  const [copy, setCopy] = useState("Copiar registro");
  const [edit, setEdit] = useState(false);
  const onRead = useEffectEvent(receive);

  const start = useCallback(async () => {
    setStatus("starting");
    setError("");
    try {
      // La respuesta confirma la solicitud. Solo el servicio confirma que está en marcha.
      await native.start({ zones: savedZones() });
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
    window.__apexFrame = crops => {
      if (!alive || !enabled) return false;
      try {
        const at = performance.now();
        const result = reader.decode({ crops, id: String(at) });
        // El WebView oculto puede dejar de pintar. Confirmar el lote sin esperar al repintado.
        flushSync(() => onRead(result, at));
        return true;
      } catch {
        reader = new LiveReader();
        return false;
      }
    };
    async function connect() {
      handle = await native.addListener("state", ({ status }) => {
        if (!alive) return;
        enabled = status === "live";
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
    if (status === "live") void native.update({ text, zones });
  }, [text, zones, status]);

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
    <button onClick={() => void native.copyLog().then(() => setCopy("Registro copiado"), () => setCopy("Error al copiar"))}>{copy}</button>
    {status === "live" && <>
      <button onClick={() => setEdit(true)}>Ajustar zonas</button>
      <button onClick={() => void native.stop()}>Detener</button>
    </>}
    {edit && <div className="fixed inset-0 z-30 overflow-auto bg-felt p-5 text-base">
      <h2>Zonas relativas · X, Y, ancho y alto</h2>
      {zones.map((zone, i) => <fieldset key={i} className="my-3 grid grid-cols-2 gap-2">
        <legend>{SLOTS[i]}</legend>
        {(["x", "y", "width", "height"] as const).map(k => {
          const min = k === "x" || k === "y" ? 0 : 0.01;
          const max = { x: 1-zone.width, y: 1-zone.height, width: Math.min(0.25, 1-zone.x), height: Math.min(0.2, 1-zone.y) }[k];
          return <label key={k}>{k} {zone[k].toFixed(3)}
            <input className="block w-full" type="range" min={min} max={max} step="0.001" value={zone[k]}
              onChange={e => setZones(zones.map((z, j) => j === i ? { ...z, [k]: e.target.valueAsNumber } : z))} />
          </label>;
        })}
      </fieldset>)}
      <button onClick={() => setZones(defaults)}>Restablecer</button>
      <button className="p-4" onClick={() => { localStorage.setItem(key, JSON.stringify(zones)); setEdit(false); }}>Guardar</button>
    </div>}
  </>;
  return { controls, gate };
}
