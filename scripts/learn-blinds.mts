import { writeFileSync } from "node:fs";
import { blindGlyphs } from "@/vision/blinds";
import { encodeGlyph, GLYPH_SIZE } from "@/vision/glyph";
import { execFileSync } from "node:child_process";
import { sha256, truth } from "./lib/dataset";

const examples: Record<string, string>[] = [
  { 60:"100/200(25)", 120:"160/320(40)", 145:"160/320(40)", 405:"240/480(60)" },
  { 9:"$0.02/0.05", 18:"$0.02/0.05" },
];
const sums = new Map<string, Float32Array[]>();
for (const [i, times] of examples.entries()) {
  const file = process.argv[i+2];
  if (await sha256(file) !== truth.recordings["v"+(i+1)].sha256) throw Error("SHA-256");
  for (const [t, text] of Object.entries(times)) {
    const data = execFileSync("ffmpeg", ["-threads","2","-loglevel","error","-ss",t,"-i",file,"-vf","crop=540:46:270:996","-frames:v","1","-pix_fmt","rgba","-f","rawvideo","-"]);
    const line = blindGlyphs({data, width:540, height:46});
    if (line?.parts.length !== text.length) throw Error(t + " segmentación " + line?.parts.length);
    line.parts.forEach(({glyph,dot}, j) => {
      if (dot) return;
      const ch = text[j];
      sums.set(ch, [...(sums.get(ch) ?? []), glyph]);
    });
  }
}
const digits = Object.fromEntries([...sums].map(([key, list]) => [key, encodeGlyph(
  Array.from({length:GLYPH_SIZE}, (_, j) => list.reduce((s,g) => s + g[j], 0) / list.length)
)]));
writeFileSync("src/vision/profiles/blind-digits.json", JSON.stringify(digits,null,2)+"\n");
