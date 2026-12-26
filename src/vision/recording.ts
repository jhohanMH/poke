import { BlobSource, Input, MP4, QTFF, WEBM, type InputVideoTrack, type VideoSample } from "mediabunny";
import { ATLAS, REGIONS, TILES, type Pixels, type RoiMap } from "./atlas";
import { decodeDirect, decodeWithLibrary, type Taker } from "./decode";
import { assertRead, GlReader, GpuLost, type Mosaic, type Pending, type Read } from "./gl-reader";
import type { SeatStrips, StripId } from "./seats";

export interface RecordingInfo {
  duration: number;
  width: number;
  height: number;
  codec: string | null;
  sizeMb: number;
}

/** Lienzo en la GPU, lienzo en memoria, y WebGL pidiendo varios fotogramas por delante. */
export type ReadPath = "gpu" | "cpu" | "webgl";

/** Cómo se lee en este dispositivo, y por qué. */
export interface PathChoice {
  path: ReadPath;
  /** Lo que tarda cada vía en leer un fotograma con el worker parado hasta tenerlo; null si no la hay. */
  ms: Record<ReadPath, number | null>;
  /** Cuánto se separan sus colores de los de la CPU, de 255. */
  drift: Record<"gpu" | "webgl", number | null>;
  /** Decodificación directa, o a través de la biblioteca. */
  direct: boolean;
}

export interface AtlasFrame {
  time: number;
  pixels: Pixels;
  /** Asientos, uno de cada `SEATS_EVERY` fotogramas. */
  seats: Pixels | null;
  /** Espera al decodificador desde el fotograma anterior. */
  waitMs: number;
  /** Tiempo dedicado desde el fotograma anterior a copiar zonas y traer sus píxeles. */
  readMs: number;
  /** null en los primeros fotogramas, que se leen por las tres vías. */
  choice: PathChoice | null;
}

export class UnsupportedRecording extends Error {}

/** Primeros fotogramas, que se leen por las tres vías para comparar colores y tiempos. */
const COMPARED = 3;
/** WebGL se mide parando el worker, y luego no lo para: puede tardar hasta tantas veces lo que el mejor lienzo. */
const SLACK = 1.5;
/** Fotogramas leídos que se dejan por recoger, para que la GPU tenga tiempo de contestar. */
const AHEAD = 4;
/**
 * Diferencia media por canal, de 255, a partir de la cual no se usa la GPU. Algún controlador devuelve otros
 * colores, y una carta leída con ellos se rechazaría o, peor, se confundiría. Antes acertar que correr.
 */
export const DRIFT = 8;
/** Veces que se retoma la lectura si el navegador quita la GPU o el decodificador, y a partir de cuál se sigue sin WebGL. */
const RESUMES = 5;
const WITHOUT_WEBGL = 3;
/** Los asientos cambian despacio: cinco lecturas por segundo no pierden ninguna acción. */
const SEATS_EVERY = 2;

const median = (x: readonly number[]) => [...x].sort((a, b) => a - b)[x.length >> 1];

/** Cuánto se separan dos lecturas del mismo fotograma. Un borde un poco más o menos suave no llega a mover la media. */
function distance(x: Read, y: Read): number {
  const mean = ({ data: a }: Pixels, { data: b }: Pixels) => {
    let [sum, n] = [0, 0];
    for (let i = 0; i < a.length; i += 28, n += 3) sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
    return sum / n;
  };
  return Math.max(mean(x.first, y.first), x.second && y.second ? mean(x.second, y.second) : 0);
}

/** Compone los mosaicos en un lienzo, en la GPU o en memoria, y espera a tener sus píxeles. */
class CanvasReader {
  private readonly cards: OffscreenCanvasRenderingContext2D;
  private readonly around: OffscreenCanvasRenderingContext2D;

  constructor(private readonly mosaics: readonly [Mosaic, Mosaic], inMemory: boolean) {
    const create = ({ width, height }: Mosaic) => {
      const context = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: inMemory, alpha: false });
      if (!context) throw new UnsupportedRecording("No se pudo crear el lienzo de lectura");
      return context;
    };
    [this.cards, this.around] = [create(mosaics[0]), create(mosaics[1])];
  }

  read(sample: VideoSample, withSeats: boolean): Read {
    const { displayWidth: w, displayHeight: h } = sample;
    const compose = (context: OffscreenCanvasRenderingContext2D, { width, height, parts }: Mosaic) => {
      for (const { roi: r, tile: t } of parts) sample.draw(context, r.x * w, r.y * h, r.width * w, r.height * h, t.x, t.y, t.width, t.height);
      const pixels = context.getImageData(0, 0, width, height);
      assertRead(context, pixels);
      return pixels;
    };
    return { first: compose(this.cards, this.mosaics[0]), second: withSeats ? compose(this.around, this.mosaics[1]) : null };
  }
}

/** Un fotograma ya leído, o pedido a la GPU y por recoger. */
interface Shot {
  at: readonly number[];
  read: Read | Pending;
  choice: PathChoice | null;
}

/**
 * Lee los fotogramas de `times`. En un móvil el fotograma vive en la GPU, y lo que cuesta traer sus píxeles depende
 * del dispositivo: los primeros se leen por las tres vías y se sigue con la mejor que dé los colores de la CPU.
 */
async function* readFrames(
  track: InputVideoTrack, mosaics: readonly [Mosaic, Mosaic], times: readonly number[], fps: number, { webgl, direct }: { webgl: boolean; direct: boolean },
): AsyncGenerator<AtlasFrame> {
  const canvas = { gpu: new CanvasReader(mosaics, false), cpu: new CanvasReader(mosaics, true) };
  const gl = webgl ? GlReader.create(...mosaics) : null;
  const drift: PathChoice["drift"] = { gpu: 0, webgl: null };
  const took: Record<ReadPath, number[]> = { gpu: [], cpu: [], webgl: [] };
  let choice: PathChoice | null = null;
  const withSeats = (i: number) => Math.round(times[i] * fps) % SEATS_EVERY === 0;

  const submit = (sample: VideoSample, both: boolean): Pending => {
    const frame = sample.toVideoFrame();
    try {
      return gl!.submit(frame, both);
    } finally {
      frame.close();
    }
  };
  /** Lee un fotograma por las tres vías; con el último, elige. */
  const compare = (sample: VideoSample, both: boolean): Read => {
    const timed = (path: ReadPath, read: () => Read) => {
      const start = performance.now();
      const result = read();
      took[path].push(performance.now() - start);
      return result;
    };
    const sure = timed("cpu", () => canvas.cpu.read(sample, both));
    drift.gpu = Math.max(drift.gpu!, distance(timed("gpu", () => canvas.gpu.read(sample, both)), sure));
    // WebGL no gira ni voltea: un video que lo necesite se lee con los lienzos.
    if (gl && !sample.rotation && !sample.flip) drift.webgl = Math.max(drift.webgl ?? 0, distance(timed("webgl", () => gl.fetch(submit(sample, both))), sure));
    // Si ninguna de las dos le da la razón, quien falla puede ser la CPU: mejor seguir con la biblioteca.
    if (direct && drift.gpu > DRIFT && (drift.webgl ?? Infinity) > DRIFT) throw new DOMException("Las tres vías dan imágenes distintas", "EncodingError");
    if (took.cpu.length === COMPARED) {
      const typical = (p: ReadPath) => (took[p].length ? Math.round(10 * median(took[p])) / 10 : null);
      const round = (x: number | null) => (x === null ? null : Math.round(100 * x) / 100);
      const ms = { gpu: typical("gpu"), cpu: typical("cpu"), webgl: typical("webgl") };
      // Quien no da los colores de la CPU no compite.
      const still = drift.gpu <= DRIFT && ms.gpu! <= ms.cpu! ? "gpu" : "cpu";
      const path = drift.webgl !== null && drift.webgl <= DRIFT && ms.webgl! <= SLACK * ms[still]! ? "webgl" : still;
      choice = { path, ms, drift: { gpu: round(drift.gpu), webgl: round(drift.webgl) }, direct };
    }
    return sure;
  };

  const shots: Shot[] = [];
  /** Tiempo dedicado a leer desde la última entrega. */
  let busy = 0;
  const taker: Taker = {
    take(sample, at) {
      const start = performance.now();
      const both = at.some(withSeats);
      const now = choice;
      shots.push({ at, choice: now, read: !now ? compare(sample, both) : now.path === "webgl" ? submit(sample, both) : canvas[now.path].read(sample, both) });
      busy += performance.now() - start;
    },
    settle: () => gl?.settle(),
  };

  let asked = performance.now();
  async function* deliver(): AsyncGenerator<AtlasFrame> {
    const { at, read, choice } = shots.shift()!;
    const start = performance.now();
    const { first, second } = "fence" in read ? await gl!.collect(read) : read;
    busy += performance.now() - start;
    for (const i of at) {
      yield { time: times[i], pixels: first, seats: withSeats(i) ? second : null, waitMs: Math.max(0, performance.now() - asked - busy), readMs: busy, choice };
      asked = performance.now();
      busy = 0;
    }
  }

  const steps = (direct ? decodeDirect : decodeWithLibrary)(track, times, taker);
  try {
    while (!(await steps.next()).done) while (shots.length > AHEAD) yield* deliver();
    while (shots.length) yield* deliver();
  } finally {
    await steps.return(undefined);
    gl?.dispose();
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

    const mosaics: [Mosaic, Mosaic] = [
      { ...ATLAS, parts: REGIONS.map((id) => ({ roi: rois[id], tile: TILES[id] })) },
      { width: strips.width, height: strips.height, parts: (Object.keys(strips.tiles) as StripId[]).map((id) => ({ roi: strips.rois[id], tile: strips.tiles[id] })) },
    ];
    const times = Array.from({ length: Math.floor(duration * fps) }, (_, i) => i / fps);
    // Solo Chromium asegura que los fotogramas salen en orden.
    let direct = /Chrome\//.test(navigator.userAgent);
    let next = 0;
    let lost = 0;
    while (next < times.length) {
      try {
        for await (const frame of readFrames(track, mosaics, times.slice(next), fps, { webgl: lost < WITHOUT_WEBGL, direct })) {
          next = Math.round(frame.time * fps) + 1;
          yield frame;
        }
        return;
      } catch (error) {
        // En Android, al cambiar de app el navegador puede quitar la GPU o el decodificador. Se retoma en el primer
        // fotograma sin entregar, dando tiempo a que vuelvan.
        if (error instanceof GpuLost || (error instanceof DOMException && error.name === "QuotaExceededError")) {
          if (lost++ === RESUMES) throw error;
          await new Promise((resolve) => setTimeout(resolve, 500));
        } else if (direct && error instanceof DOMException) direct = false;
        else throw error;
      }
    }
  } finally {
    input.dispose();
  }
}
