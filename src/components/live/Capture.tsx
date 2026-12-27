import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { useEffect, useEffectEvent, useState } from "react";
import { SLOTS, type Card } from "@/shared/cards";
import { CARD_TILE, type Roi } from "@/vision/atlas";
import { CardReader, type CardReading } from "@/vision/card-reader";
import { HandTracker, doubtful, SURE } from "@/vision/hand-tracker";
import { BCPOKER_MOBILE } from "@/vision/profiles/bcpoker-mobile";
import { Stabilizer } from "@/vision/stabilizer";

type Frame = { id: string; crops: string[] };
const native = registerPlugin<{
  start(options: { zones: Roi[] }): Promise<void>;
  stop(): Promise<void>;
  ack(options: { id: string }): Promise<void>;
  update(options: { text?: string; zones?: Roi[] }): Promise<void>;
  addListener(event: "frame", cb: (frame: Frame) => void): Promise<PluginListenerHandle>;
  addListener(event: "stopped", cb: () => void): Promise<PluginListenerHandle>;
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

export function Capture({ receive, text }: { receive: (result: Observation, at: number) => void; text: string }) {
  const [zones, setZones] = useState(defaults);
  const [status, setStatus] = useState<"off" | "live" | "manual">("off");
  const [edit, setEdit] = useState(false);
  const onRead = useEffectEvent(receive);
  useEffect(() => {
    if (Capacitor.getPlatform() !== "android") return;
    let alive = true;
    const reader = new LiveReader();
    const handles: PluginListenerHandle[] = [];
    function interrupted() {
      if (alive) setStatus("manual");
    }
    async function open() {
      const saved: Roi[] = JSON.parse(localStorage.getItem(key) ?? "null") ?? defaults;
      setZones(saved);
      const listeners = await Promise.all([
        native.addListener("stopped", interrupted),
        native.addListener("frame", frame => {
          try {
            if (alive) onRead(reader.decode(frame), performance.now());
          } catch {
            interrupted();
            void native.stop();
          } finally {
            void native.ack({ id: frame.id });
          }
        }),
      ]);
      if (!alive) return listeners.forEach(l => void l.remove());
      handles.push(...listeners);
      await native.start({ zones: saved });
      if (alive) setStatus("live");
    }
    void open().catch(interrupted);
    return () => {
      alive = false;
      handles.forEach(l => void l.remove());
      void native.stop();
    };
  }, []);
  useEffect(() => {
    if (status === "live") void native.update({ text, zones });
  }, [text, zones, status]);
  if (status === "off") return null;
  if (status === "manual") return <span role="alert" className="text-warn">Captura interrumpida · Modo manual</span>;
  return <>
    <button onClick={() => setEdit(true)}>Ajustar zonas</button>
    <button onClick={() => void native.stop()}>Detener</button>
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
}
