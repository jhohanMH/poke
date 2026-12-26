/**
 * Convierte una grabación en mosaicos sin pérdida (FFV1) para repetir la evaluación en segundos.
 * Uso: npx tsx scripts/extract-atlas.mts video.mp4 carpeta [fps] [segmento_s] [asientos]
 * La carpeta de salida contiene cartas e importes de la grabación: no se sube al repositorio.
 */
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { BCPOKER_MOBILE } from "@/vision/profiles/bcpoker-mobile";
import { atlasFilter, seatFilter } from "./lib/atlas-stream";
import { pool, sha256 } from "./lib/dataset";

const [file, dir, fpsArg = "10", lengthArg = "100", what] = process.argv.slice(2);
const fps = Number(fpsArg);
const length = Number(lengthArg);
const filter = what === "asientos" ? seatFilter(BCPOKER_MOBILE.strips, fps) : atlasFilter(BCPOKER_MOBILE.rois, fps);
const duration = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]).toString());
mkdirSync(dir, { recursive: true });
const starts = Array.from({ length: Math.ceil(duration / length) }, (_, i) => i * length);
await pool(starts, (start) =>
  new Promise<void>((ok, ko) => {
    const args = ["-v", "error", "-y", "-threads", "1", "-ss", String(start), "-t", String(length), "-i", file,
      "-filter_complex", filter, "-map", "[out]", "-pix_fmt", "bgr0", "-c:v", "ffv1", `${dir}/${String(start).padStart(5, "0")}.mkv`];
    spawn("ffmpeg", args, { stdio: "inherit" }).on("exit", (c) => (c ? ko(new Error(`ffmpeg ${c}`)) : ok()));
  }),
);
writeFileSync(`${dir}/index.json`, JSON.stringify({ sha256: await sha256(file), fps, starts, profile: BCPOKER_MOBILE.id }));
