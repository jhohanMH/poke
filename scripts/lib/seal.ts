import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

const isFile = (path: string) => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;

/** Archivos del proyecto que intervienen al ejecutar `entry`: él y todo lo que importa, directa o indirectamente. */
export function sources(entry: string, seen = new Set<string>()): Set<string> {
  if (seen.has(entry)) return seen;
  seen.add(entry);
  for (const [, from] of readFileSync(entry, "utf8").matchAll(/(?:\bfrom|\bimport)\s*\(?\s*["']((?:@|\.{1,2})\/[^"']+)["']/g)) {
    const base = from.startsWith("@/") ? join("src", from.slice(2)) : join(dirname(entry), from);
    const file = ["", ".ts", ".tsx", ".mts"].map((end) => base + end).find(isFile);
    if (!file) throw new Error(`${entry} importa ${from}, que no existe`);
    sources(file, seen);
  }
  return seen;
}

/** Huella de lo que decide el resultado del arnés: su código, el del motor, las situaciones y sus soluciones exactas. */
export function sealOf(entry: string): string {
  const files = [...sources(entry), "validation/spots.json", ...readdirSync("validation/exact").map((f) => `validation/exact/${f}`)].sort();
  const hash = createHash("sha256");
  for (const f of files) hash.update(`${f}\0${createHash("sha256").update(readFileSync(f)).digest("hex")}\n`);
  return hash.digest("hex");
}
