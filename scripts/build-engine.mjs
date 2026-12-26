/**
 * Compila el motor de Rust a WebAssembly y lo guarda como texto dentro de src/. Va incrustado para que
 * funcione igual sin conexión, en un worker y abierto como archivo local.
 *
 * node scripts/build-engine.mjs [--check]   Con --check no escribe: falla si el guardado no es el actual.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const target = "src/solver/engine-binary.ts";
execFileSync("cargo", ["build", "--release", "--lib", "--target", "wasm32-unknown-unknown"], { cwd: "engine", stdio: "inherit" });
const wasm = readFileSync("engine/target/wasm32-unknown-unknown/release/apex_engine.wasm");
const text = `/** Generado por scripts/build-engine.mjs a partir de engine/. No editar. */\nexport const ENGINE =\n  "${wasm.toString("base64")}";\n`;
if (process.argv.includes("--check")) {
  if (readFileSync(target, "utf8") !== text) {
    console.error("El motor guardado no corresponde a engine/: ejecuta npm run engine");
    process.exit(1);
  }
  console.log(`Motor al día: ${wasm.length} bytes`);
} else {
  writeFileSync(target, text);
  console.log(`${target}: ${wasm.length} bytes de WebAssembly`);
}
