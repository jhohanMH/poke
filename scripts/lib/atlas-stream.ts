import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { ATLAS, REGIONS, TILES, type Pixels, type RoiMap } from "@/vision/atlas";

/** Grafo de FFmpeg que produce el mismo mosaico que el worker. `before` degrada la imagen (p. ej. `scale=540:-2,`). */
export function atlasFilter(rois: RoiMap, fps: number | null, before = ""): string {
  const n = REGIONS.length;
  const chains = REGIONS.map((id, i) => {
    const r = rois[id];
    const t = TILES[id];
    return `[s${i}]crop=iw*${r.width}:ih*${r.height}:iw*${r.x}:ih*${r.y}:exact=1,scale=${t.width}:${t.height}:flags=bilinear[c${i}]`;
  });
  const layout = REGIONS.map((id) => `${TILES[id].x}_${TILES[id].y}`).join("|");
  // gbrp evita que el recorte se alinee a píxeles pares por el submuestreo de color.
  return [
    `[0:v]${fps ? `fps=${fps}:round=down,` : ""}${before}format=gbrp,split=${n}${REGIONS.map((_, i) => `[s${i}]`).join("")}`,
    ...chains,
    `${REGIONS.map((_, i) => `[c${i}]`).join("")}xstack=inputs=${n}:layout=${layout}:fill=black,format=rgba[out]`,
  ].join(";");
}

async function* rawFrames(args: string[]): AsyncGenerator<Pixels> {
  const p = spawn("ffmpeg", ["-v", "error", ...args, "-f", "rawvideo", "-pix_fmt", "rgba", "-"], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  const size = ATLAS.width * ATLAS.height * 4;
  const frame = Buffer.alloc(size);
  let filled = 0;
  for await (const chunk of p.stdout as AsyncIterable<Buffer>) {
    for (let at = 0; at < chunk.length; ) {
      const n = Math.min(size - filled, chunk.length - at);
      chunk.copy(frame, filled, at, at + n);
      filled += n;
      at += n;
      if (filled === size) {
        filled = 0;
        yield { data: new Uint8ClampedArray(frame.buffer, frame.byteOffset, size), width: ATLAS.width, height: ATLAS.height };
      }
    }
  }
}

/** Mosaico de un instante, leído directamente del video. */
export async function atlasAt(file: string, time: number, rois: RoiMap, before = ""): Promise<Pixels> {
  const args = ["-ss", String(time), "-i", file, "-filter_complex", atlasFilter(rois, null, before), "-map", "[out]", "-frames:v", "1"];
  for await (const px of rawFrames(args)) return { ...px, data: px.data.slice() };
  throw new Error(`Sin fotograma en ${time} s`);
}

/** Mosaicos ya extraídos con `scripts/extract-atlas.mts`. El búfer se reutiliza entre fotogramas. */
export async function* storedAtlases(dir: string): AsyncGenerator<{ time: number; pixels: Pixels }> {
  const { fps, starts } = JSON.parse(readFileSync(`${dir}/index.json`, "utf8")) as { fps: number; starts: number[] };
  for (const start of starts) {
    let n = 0;
    for await (const pixels of rawFrames(["-i", `${dir}/${String(start).padStart(5, "0")}.mkv`]))
      yield { time: start + n++ / fps, pixels };
  }
}
