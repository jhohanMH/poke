import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { chromium, devices, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { scoreDemo } from "@/demo/scenario";
import type { VisionResponse } from "@/vision/protocol";

let browser: Browser;
let page: Page;
const dir = mkdtempSync(join(tmpdir(), "apex-video-"));
const bundle = async (entry: string) => (await build({ entryPoints: [entry], bundle: true, write: false, format: "iife" })).outputFiles[0].text;

beforeAll(async () => {
  browser = await chromium.launch();
  // Dice ser Android: allí la biblioteca copia todos los fotogramas, y por eso aquí se decodifica sin ella.
  page = await (await browser.newContext({ userAgent: devices["Pixel 7"].userAgent })).newPage();
  await page.route("https://apex.test/", (route) => route.fulfill({ contentType: "text/html", body: '<input type="file">' }));
  await page.goto("https://apex.test/");
}, 60_000);
afterAll(() => browser?.close());

/** Abre un worker con ese código, le pasa el video y devuelve su último mensaje. */
async function run<T>(code: string, file: string, message: object): Promise<T> {
  await page.locator("input").setInputFiles(file);
  return page.evaluate(
    ([code, message]) =>
      new Promise((resolve, reject) => {
        const worker = new Worker(URL.createObjectURL(new Blob([code], { type: "text/javascript" })));
        worker.onerror = (e) => reject(new Error(e.message));
        worker.onmessage = ({ data }) => {
          if (data.type === "progress") return;
          worker.terminate();
          resolve(data);
        };
        worker.postMessage({ ...message, file: document.querySelector("input")!.files![0] });
      }),
    [code, message] as const,
  ) as Promise<T>;
}

describe("decodificación directa", () => {
  const h264 = ["-c:v", "libx264", "-pix_fmt", "yuv420p"];
  const cases: [name: string, file: string, args: string[]][] = [
    ["como graba un móvil", "movil.mp4", [...h264, "-bf", "0", "-g", "60"]],
    ["con fotogramas que salen en otro orden", "orden.mp4", [...h264, "-bf", "3", "-g", "50", "-x264-params", "open-gop=1"]],
    ["con ritmo variable y huecos largos", "variable.mp4", ["-vf", "select='lt(mod(n\\,97)\\,5)+eq(n\\,0)'", "-fps_mode", "vfr", ...h264, "-g", "30"]],
    ["en WebM", "vp9.webm", ["-c:v", "libvpx-vp9", "-deadline", "realtime", "-cpu-used", "8"]],
  ];
  let code: string;
  beforeAll(async () => {
    code = await bundle("tests/browser/decode.worker.ts");
  });

  it.each(cases)("elige los mismos fotogramas que la biblioteca %s", async (_, name, args) => {
    const file = join(dir, name);
    const made = spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=320x240:rate=60", "-t", "6", ...args, file]);
    expect(made.stderr.toString()).toBe("");
    // Desde el principio y retomando a mitad, como tras perder la GPU.
    for (const [from, fps] of [[0, 10], [2.35, 7]]) {
      const { direct, library } = await run<Record<"direct" | "library", { picks: (number | null)[]; taken: number }>>(code, file, { from, fps });
      expect(direct.picks.length).toBeGreaterThan(20);
      // La biblioteca no redondea las marcas de tiempo al microsegundo de abajo; el decodificador, sí.
      const other = direct.picks.filter((x, i) => (x === null ? library.picks[i] !== null : Math.abs(x - (library.picks[i] ?? Infinity)) > 1));
      expect(other).toEqual([]);
      // Un fotograma que contesta a varios instantes se entrega una sola vez.
      expect(direct.taken).toBe(new Set(direct.picks).size);
    }
  }, 60_000);
});

it("llega al final con todo bien leído aunque le quiten la GPU y el decodificador", async () => {
  // Cada avería, una vez y en un momento distinto. La última obliga a seguir con el decodificador de la biblioteca.
  const breakdowns = `
    const gl = WebGL2RenderingContext.prototype, { fenceSync, getBufferSubData } = gl, Native = VideoDecoder;
    let fences = 0, reads = 0, chunks = 0;
    gl.fenceSync = function (...a) { if (++fences === 40) this.getExtension("WEBGL_lose_context").loseContext(); return fenceSync.apply(this, a); };
    gl.getBufferSubData = function (...a) { if (++reads !== 100) getBufferSubData.apply(this, a); };
    self.VideoDecoder = class extends Native {
      constructor(init) { super(init); this.fail = init.error; }
      decode(chunk) {
        const name = { 900: "QuotaExceededError", 1400: "EncodingError" }[++chunks];
        if (!name) return super.decode(chunk);
        this.close();
        this.fail(new DOMException("avería de prueba", name));
      }
    };`;
  const done = await run<Extract<VisionResponse, { type: "done" }>>(breakdowns + (await bundle("src/vision/vision.worker.ts")), "public/demo/demo.mp4", { type: "analyse", id: 1 });
  expect(done.type).toBe("done");
  expect(done.stats.frames).toBe(326);
  expect(done.stats.choice!.direct).toBe(false);
  expect(scoreDemo(done.hands)).toMatchObject({ hands: 4, expectedHands: 4, cardsCorrect: 22, cardsExpected: 22, actionsCorrect: 11, actionsExpected: 11 });
}, 180_000);
