import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const resolve = { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } };
export default defineConfig({
  test: {
    projects: [
      { resolve, test: { name: "unit", include: ["tests/*.test.ts"] } },
      // Necesita `npm run build`, FFmpeg y Chromium.
      { resolve, test: { name: "browser", include: ["tests/browser/*.test.ts"] } },
    ],
  },
});
