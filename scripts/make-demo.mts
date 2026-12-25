/**
 * Dibuja la sesión de demostración en public/demo. No usa ninguna grabación real.
 * Uso: npx tsx scripts/make-demo.mts
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { demoCards, DEMO_STEPS } from "@/demo/scenario";
import { drawFrame, FRAME } from "../tests/synthetic";

const dir = mkdtempSync(join(tmpdir(), "demo-"));
const list = DEMO_STEPS.flatMap((step, i) => {
  const px = drawFrame({ cards: demoCards(step), dimmed: step.dimmed, highlighted: step.highlighted, pot: step.pot, stack: step.stack, table: true });
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${FRAME.width}x${FRAME.height}`, "-i", "-", `${dir}/${i}.png`], { input: Buffer.from(px.data.buffer) });
  return [`file '${dir}/${i}.png'`, `duration ${step.seconds}`];
});
list.push(`file '${dir}/${DEMO_STEPS.length - 1}.png'`);
writeFileSync(`${dir}/list.txt`, list.join("\n"));
mkdirSync("public/demo", { recursive: true });
const input = ["-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", `${dir}/list.txt`, "-an", "-pix_fmt", "yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv"];
// H.264 a 60 FPS y 1080x2340, como graba Android, para medir el mismo decodificador.
execFileSync("ffmpeg", [...input, "-vf", "scale=out_color_matrix=bt709:out_range=tv,fps=60", "-c:v", "libx264", "-profile:v", "high", "-preset", "slow", "-crf", "23", "-g", "60", "-movflags", "+faststart", "public/demo/demo.mp4"]);
execFileSync("ffmpeg", [...input, "-vf", "scale=out_color_matrix=bt709:out_range=tv,fps=15", "-c:v", "libvpx", "-b:v", "350k", "-deadline", "good", "-cpu-used", "4", "-auto-alt-ref", "0", "public/demo/demo.webm"]);
