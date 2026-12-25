import { BlobSource, Input, MP4, QTFF, VideoSampleSink, WEBM, type VideoSample } from "mediabunny";
import { ATLAS, REGIONS, TILES, type Pixels, type RoiMap } from "./atlas";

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
  /** Espera hasta tener el fotograma decodificado. */
  waitMs: number;
  /** Copia de las zonas y lectura de sus píxeles. */
  readMs: number;
  path: ReadPath;
}

export class UnsupportedRecording extends Error {}

/** Fotogramas de prueba por cada vía antes de elegir la más rápida. */
export const CALIBRATION_FRAMES = 12;

/**
 * Compone el mosaico por dos vías. En un móvil el fotograma vive en la GPU: componerlo allí y leer
 * solo el resultado suele ganar, pero depende del dispositivo, así que se mide y se elige.
 */
class AtlasReader {
  private readonly contexts: Record<ReadPath, OffscreenCanvasRenderingContext2D>;
  private readonly timings: Record<ReadPath, number[]> = { gpu: [], cpu: [] };
  private chosen: ReadPath | null = null;

  constructor(private readonly rois: RoiMap) {
    const create = (willReadFrequently: boolean) => {
      const context = new OffscreenCanvas(ATLAS.width, ATLAS.height).getContext("2d", { willReadFrequently, alpha: false });
      if (!context) throw new UnsupportedRecording("No se pudo crear el lienzo de lectura");
      return context;
    };
    this.contexts = { gpu: create(false), cpu: create(true) };
  }

  read(sample: VideoSample, width: number, height: number): Omit<AtlasFrame, "time" | "waitMs"> {
    const count = this.timings.gpu.length + this.timings.cpu.length;
    const path = this.chosen ?? (count % 2 ? "cpu" : "gpu");
    const context = this.contexts[path];
    const start = performance.now();
    for (const id of REGIONS) {
      const r = this.rois[id];
      const t = TILES[id];
      sample.draw(context, r.x * width, r.y * height, r.width * width, r.height * height, t.x, t.y, t.width, t.height);
    }
    const pixels = context.getImageData(0, 0, ATLAS.width, ATLAS.height);
    const readMs = performance.now() - start;
    if (!this.chosen) {
      this.timings[path].push(readMs);
      if (count + 1 >= 2 * CALIBRATION_FRAMES) {
        const median = (p: ReadPath) => [...this.timings[p]].sort((a, b) => a - b)[CALIBRATION_FRAMES >> 1];
        this.chosen = median("gpu") <= median("cpu") ? "gpu" : "cpu";
      }
    }
    return { pixels, readMs, path };
  }
}

/**
 * Recorre un archivo de video ya terminado con WebCodecs, dentro del worker. Lee el archivo por
 * partes, así que un video de 1 GB no se carga entero en memoria.
 */
export async function* readRecording(
  file: Blob,
  rois: RoiMap,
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

    const reader = new AtlasReader(rois);
    const times = Array.from({ length: Math.floor(duration * fps) }, (_, i) => i / fps);
    let i = 0;
    let asked = performance.now();
    for await (const sample of new VideoSampleSink(track).samplesAtTimestamps(times)) {
      const waitMs = performance.now() - asked;
      const time = times[i++];
      if (sample) {
        const frame = reader.read(sample, width, height);
        sample.close();
        yield { time, waitMs, ...frame };
      }
      asked = performance.now();
    }
  } finally {
    input.dispose();
  }
}
