import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { LIVE_ZONES, type Field } from "@/vision/live-table";
import { sha256, truth } from "./dataset";

export type Labels = Partial<Record<Field, string>>;
const extra: Record<string, Record<string, Labels>> = JSON.parse(readFileSync("research/bcpoker/evidence/live-amounts.json", "utf8"));

// Las teselas numéricas y de asiento son 1:1 en los vídeos de referencia.
export function crops(file: string, time: number) {
  const frame = execFileSync("ffmpeg", ["-threads","2","-loglevel","error","-ss",String(time),"-i",file,"-frames:v","1","-pix_fmt","rgba","-f","rawvideo","-"], {maxBuffer: 11000000});
  if (frame.length !== 1080 * 2340 * 4) throw Error(file + " " + time);
  return LIVE_ZONES.map(({roi, w, h}, i) => {
    const data = Buffer.alloc(w*h*4);
    if (i === 40 || i >= 59) {
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const sx = Math.floor((roi.x + (x+.5)*roi.width/w)*1080);
        const sy = Math.floor((roi.y + (y+.5)*roi.height/h)*2340);
        data.writeUInt32LE(frame.readUInt32LE(4*(sy*1080+sx)),4*(y*w+x));
      }
    } else if (i >= 7) {
      const left = Math.round(roi.x * 1080);
      const top = Math.round(roi.y * 2340);
      if (Math.round(roi.width*1080) !== w || Math.round(roi.height*2340) !== h) throw Error("Se requiere reescalado");
      for (let y = 0; y < h; y++) {
        const from = ((top+y)*1080+left)*4;
        frame.copy(data, y*w*4, from, from+w*4);
      }
    }
    return { width:w, height:h, data };
  });
}

export async function loadSamples(file: string, name: string) {
  if (await sha256(file) !== truth.recordings[name].sha256) throw Error("SHA-256 incorrecto " + name);
  const labels = extra[name];
  for (const [t, value] of Object.entries(truth.pots[name])) (labels[t] ??= {}).pot = value;
  for (const [t, value] of Object.entries(truth.stacks[name] ?? {})) (labels[t] ??= {}).stack = value;
  return labels;
}

export const development = (name: string, time: number) => time < (name === "v1" ? 489 : 60);
