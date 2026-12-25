import { BlobSource, Input, MP4, QTFF, VideoSampleSink, WEBM } from "mediabunny";
import { ATLAS, REGIONS, TILES, type Pixels, type RoiMap } from "./atlas";

export interface RecordingInfo {
  duration: number;
  width: number;
  height: number;
}

export class UnsupportedRecording extends Error {}

/**
 * Recorre un archivo de video ya terminado con WebCodecs, dentro del worker. Lee el archivo por
 * partes, así que un video de 1 GB no se carga entero en memoria.
 */
export async function* readRecording(
  file: Blob,
  rois: RoiMap,
  fps: number,
  onOpen: (info: RecordingInfo) => void,
): AsyncGenerator<{ time: number; pixels: Pixels }> {
  if (typeof VideoDecoder === "undefined") throw new UnsupportedRecording("Este navegador no puede decodificar video (WebCodecs)");
  const input = new Input({ source: new BlobSource(file), formats: [MP4, QTFF, WEBM] });
  try {
    const track = await input.getPrimaryVideoTrack().catch(() => {
      throw new UnsupportedRecording("No se pudo leer el archivo. Elige un video MP4, MOV o WebM.");
    });
    if (!track) throw new UnsupportedRecording("El archivo no contiene video");
    if (!(await track.canDecode())) throw new UnsupportedRecording("Este dispositivo no admite el códec del video");
    const [width, height, duration] = [await track.getDisplayWidth(), await track.getDisplayHeight(), await track.computeDuration()];
    onOpen({ duration, width, height });

    const canvas = new OffscreenCanvas(ATLAS.width, ATLAS.height);
    const context = canvas.getContext("2d", { willReadFrequently: true, alpha: false });
    if (!context) throw new UnsupportedRecording("No se pudo crear el lienzo de lectura");
    const times = Array.from({ length: Math.floor(duration * fps) }, (_, i) => i / fps);
    let i = 0;
    for await (const sample of new VideoSampleSink(track).samplesAtTimestamps(times)) {
      const time = times[i++];
      if (!sample) continue;
      for (const id of REGIONS) {
        const r = rois[id];
        const t = TILES[id];
        sample.draw(context, r.x * width, r.y * height, r.width * width, r.height * height, t.x, t.y, t.width, t.height);
      }
      sample.close();
      yield { time, pixels: context.getImageData(0, 0, ATLAS.width, ATLAS.height) };
    }
  } finally {
    input.dispose();
  }
}
