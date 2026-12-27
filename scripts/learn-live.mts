/** Variantes de los glifos aislados de desarrollo, sin fotos ni datos de jugadores. */
import { writeFileSync } from "node:fs";
import { splitAmount } from "@/vision/amount-reader";
import { encodeGlyph, TemplateSet } from "@/vision/glyph";
import { RIVALS, type Rival } from "@/vision/live-table";
import { crops, development, loadSamples, type Labels } from "./lib/live-samples";

// Ejemplos extra de desarrollo para la tipografía del botón y el signo de dólar.
const training: Record<string, Record<string, Labels>> = {
  v1: {165:{call:"960"},320:{call:"320"}},
  v2: {6:{A:"$2.38",C:"$5.08",G:"$6.61",I:"$5.06",stack:"$2.5"},18:{G:"$6.49",I:"$4.48"},30:{G:"$5.31"},38:{G:"$7.26",I:"$5"},45:{A:"$2.36",G:"$7.21"}},
};
const variants: Record<string, string[]> = {};
for (const [i, name] of ["v1", "v2"].entries()) {
  const file = process.argv[i+2];
  const samples = await loadSamples(file, name);
  for (const [t, extra] of Object.entries(training[name])) Object.assign(samples[t] ??= {}, extra);
  for (const [t, labels] of Object.entries(samples)) {
    if (!development(name, Number(t))) continue;
    const tiles = crops(file, Number(t));
    for (const [key, text] of Object.entries(labels)) {
      if (key === "call" && text === "0") continue;
      const index = key === "pot" ? 7 : key === "call" ? 8 : key === "stack" ? 9 : 10 + RIVALS.indexOf(key as Rival);
      const px = tiles[index];
      const parts = splitAmount(px, {x:0,y:0,width:px.width,height:px.height}, index === 7 ? "yellow" : index === 8 ? "button" : "white");
      if (parts.map(p=>p.mark ?? "#").join("") !== text.replace(/[^.,]/g,"#")) continue;
      parts.forEach(({glyph,mark}, j) => {
        if (mark) return;
        const examples = variants[text[j]] ??= [];
        // Descarta duplicados casi idénticos de una misma fuente.
        const match = new TemplateSet(Object.fromEntries(examples.map((s,k)=>[k,s]))).match(glyph);
        if (match.score < 0.95) examples.push(encodeGlyph(glyph));
      });
    }
  }
}
console.table(Object.fromEntries(Object.entries(variants).map(([label, v])=>[label,v.length])));
writeFileSync("src/vision/profiles/live-digits.json", JSON.stringify(variants, null, 2)+"\n");
