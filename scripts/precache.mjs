/** Tras `next build`, escribe en out/sw.js la lista exacta de archivos para usar la app sin conexión. */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";

const files = readdirSync("out", { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile())
  .map((f) => `${f.parentPath}/${f.name}`.replaceAll("\\", "/").slice(3))
  .filter((f) => f.startsWith("/_next/static/") || f.startsWith("/icons/") || f.startsWith("/demo/") || f === "/manifest.webmanifest" || f === "/icon.svg" || f === "/apple-icon.png")
  .sort();
const hash = createHash("sha256");
for (const f of [...files, "/index.html"]) hash.update(f).update(readFileSync(`out${f}`));
const source = readFileSync("public/sw.js", "utf8");
const result = source
  .replace('"__VERSION__"', JSON.stringify(`apexpoker-${hash.digest("hex").slice(0, 12)}`))
  .replace('["__FILES__"]', JSON.stringify(["/", ...files]));
if (result.includes("__VERSION__") || result.includes("__FILES__")) throw new Error("public/sw.js no tiene los marcadores esperados");
writeFileSync("out/sw.js", result);
console.log(`Sin conexión: ${files.length + 1} archivos`);
