import { BlobSource, Input, MP4, QTFF, VideoSampleSink, WEBM, type VideoSample } from "mediabunny";
import { ATLAS, REGIONS, TILES, type Pixels, type RoiMap } from "./atlas";
import type { SeatStrips, StripId } from "./seats";

export interface RecordingInfo {
  duration: number;
  width: number;
  height: number;
  codec: string | null;
  sizeMb: number;
}

export type ReadPath = "gpu" | "cpu";

export interface AtlasFrame {
  time: number;
  pixels: Pixels;
  /** Asientos, uno de cada `SEATS_EVERY` fotogramas. */
  seats: Pixels | null;
  /** Espera hasta tener el fotograma decodificado. */
  waitMs: number;
  /** Copia de las zonas y lectura de sus píxeles. */
  readMs: number;
  path: ReadPath;
  /** Diferencia de color entre la GPU y la CPU en los primeros fotogramas. */
  drift: number;
}

export class UnsupportedRecording extends Error {}

/** Fotogramas de prueba por cada vía antes de elegir la más rápida. */
export const CALIBRATION_FRAMES = 12;
/** Primeros fotogramas que se leen por las dos vías para compararlas. */
const TWICE = 4;
/**
 * Diferencia media por canal, de 255, a partir de la cual no se usa la GPU. Algún controlador devuelve otros
 * colores, y una carta leída con ellos se rechazaría o, peor, se confundiría. Antes acertar que correr.
 */
export const DRIFT = 8;
/** Los asientos cambian despacio: cinco lecturas por segundo no pierden ninguna acción. */
const SEATS_EVERY = 2;

/**
 * Compone el mosaico por dos vías. En un móvil el fotograma vive en la GPU: componerlo allí y leer
 * solo el resultado suele ganar, pero depende del dispositivo, así que se mide y se elige.
 */
class AtlasReader {
  private readonly contexts: Record<ReadPath, OffscreenCanvasRenderingContext2D>;
  private readonly seatContexts: Record<ReadPath, OffscreenCanvasRenderingContext2D>;
  private readonly timings: Record<ReadPath, number[]> = { gpu: [], cpu: [] };
  private chosen: ReadPath | null = null;
  private frames = 0;
  /** Lo más que se han separado las dos vías en un fotograma. */
  drift = 0;

  constructor(private readonly rois: RoiMap, private readonly strips: SeatStrips) {
    const create = (size: { width: number; height: number }, willReadFrequently: boolean) => {
      const context = new OffscreenCanvas(size.width, size.height).getContext("2d", { willReadFrequently, alpha: false });
      if (!context) throw new UnsupportedRecording("No se pudo crear el lienzo de lectura");
      return context;
    };
    this.contexts = { gpu: create(ATLAS, false), cpu: create(ATLAS, true) };
    this.seatContexts = { gpu: create(strips, false), cpu: create(strips, true) };
  }

  private readSeats(sample: VideoSample, width: number, height: number, path: ReadPath): Pixels {
    const { rois, tiles } = this.strips;
    const context = this.seatContexts[path];
    for (const id of Object.keys(tiles) as StripId[]) {
      const r = rois[id];
      const t = tiles[id];
      sample.draw(context, r.x * width, r.y * height, r.width * width, r.height * height, t.x, t.y, t.width, t.height);
    }
    return context.getImageData(0, 0, this.strips.width, this.strips.height);
  }

  private compose(sample: VideoSample, width: number, height: number, path: ReadPath): ImageData {
    const context = this.contexts[path];
    for (const id of REGIONS) {
      const r = this.rois[id];
      const t = TILES[id];
      sample.draw(context, r.x * width, r.y * height, r.width * width, r.height * height, t.x, t.y, t.width, t.height);
    }
    return context.getImageData(0, 0, ATLAS.width, ATLAS.height);
  }

  /** Las dos vías deben dar el mismo color. Un borde un poco más o menos suave no llega a mover la media. */
  private compare(sample: VideoSample, width: number, height: number) {
    const [a, b] = [this.compose(sample, width, height, "gpu").data, this.compose(sample, width, height, "cpu").data];
    let [sum, n] = [0, 0];
    for (let i = 0; i < a.length; i += 28, n += 3) sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
    this.drift = Math.max(this.drift, sum / n);
    if (this.drift > DRIFT) this.chosen = "cpu";
  }

  read(sample: VideoSample, width: number, height: number, withSeats: boolean): Omit<AtlasFrame, "time" | "waitMs"> {
    if (this.frames++ < TWICE) this.compare(sample, width, height);
    const count = this.timings.gpu.length + this.timings.cpu.length;
    const path = this.chosen ?? (count % 2 ? "cpu" : "gpu");
    const start = performance.now();
    const pixels = this.compose(sample, width, height, path);
    let readMs = performance.now() - start;
    if (!this.chosen) {
      // La vía se elige solo con el mosaico de cartas, que se lee igual en todos los fotogramas.
      this.timings[path].push(readMs);
      if (count + 1 >= 2 * CALIBRATION_FRAMES) {
        const median = (p: ReadPath) => [...this.timings[p]].sort((a, b) => a - b)[CALIBRATION_FRAMES >> 1];
        this.chosen = median("gpu") <= median("cpu") ? "gpu" : "cpu";
      }
    }
    const seats = withSeats ? this.readSeats(sample, width, height, path) : null;
    if (seats) readMs = performance.now() - start;
    return { pixels, seats, readMs, path, drift: this.drift };
  }
}

/**
 * Recorre un archivo de video ya terminado con WebCodecs, dentro del worker. Lee el archivo por
 * partes, así que un video de 1 GB no se carga entero en memoria.
 */
export async function* readRecording(
  file: Blob,
  { rois, strips }: { rois: RoiMap; strips: SeatStrips },
  fps: number,
  onOpen: (info: RecordingInfo) => void,
): AsyncGenerator<AtlasFrame> {
  if (typeof VideoDecoder === "undefined") throw new UnsupportedRecording("Este navegador no puede decodificar video (WebCodecs)");
  const input = new Input({ source: new BlobSource(file), formats: [MP4, QTFF, WEBM] });
  try {
    const track = await input.getPrimaryVideoTrack().catch(() => {
      throw new UnsupportedRecording("No se pudo leer el archivo. Elige un video MP4, MOV o WebM.");
    });
    if (!track) throw new UnsupportedRecording("El archivo no contiene video");
    if (!(await track.canDecode())) throw new UnsupportedRecording("Este dispositivo no admite el códec del video");
    const [width, height, duration, codec] = [
      await track.getDisplayWidth(),
      await track.getDisplayHeight(),
      await track.computeDuration(),
      await track.getCodecParameterString(),
    ];
    onOpen({ duration, width, height, codec, sizeMb: Math.round(file.size / 104857.6) / 10 });

    const reader = new AtlasReader(rois, strips);
    const times = Array.from({ length: Math.floor(duration * fps) }, (_, i) => i / fps);
    let i = 0;
    let asked = performance.now();
    for await (const sample of new VideoSampleSink(track).samplesAtTimestamps(times)) {
      const waitMs = performance.now() - asked;
      const time = times[i++];
      if (sample) {
        const frame = reader.read(sample, width, height, (i - 1) % SEATS_EVERY === 0);
        sample.close();
        yield { time, waitMs, ...frame };
      }
      asked = performance.now();
    }
  } finally {
    input.dispose();
  }
}
