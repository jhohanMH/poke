import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const resolve = { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } };
export default defineConfig({
  test: {
    projects: [
      // Las de estrategia resuelven árboles enteros: con la máquina ocupada pasan de los 5 s de serie.
      { resolve, test: { name: "unit", include: ["tests/*.test.ts"], testTimeout: 30_000 } },
      // Necesita `npm run build`, FFmpeg y Chromium.
      { resolve, test: { name: "browser", include: ["tests/browser/*.test.ts"] } },
    ],
  },
});
