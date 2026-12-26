import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { chromium, devices, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, expect, it } from "vitest";
import { DEMO_HANDS } from "@/demo/scenario";
import { parseCards, SLOTS } from "@/shared/cards";
import { drawFrame, FRAME, type Scene } from "../synthetic";

const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png" };
const { headers } = JSON.parse(readFileSync("vercel.json", "utf8")).headers[0] as { headers: { key: string; value: string }[] };
let server: Server;
let browser: Browser;
let page: Page;
let origin: string;
const errors: string[] = [];
const external: string[] = [];
const section = (name: string) => page.getByRole("navigation").getByRole("button", { name });

beforeAll(async () => {
  if (!existsSync("out/index.html")) throw new Error("Falta el build: npm run build");
  server = createServer((req, res) => {
    const path = decodeURIComponent(req.url!.split("?")[0]);
    for (const h of headers) res.setHeader(h.key, h.value);
    try {
      const body = readFileSync(join("out", path === "/" ? "index.html" : path));
      res.setHeader("content-type", TYPES[extname(path === "/" ? ".html" : path)] ?? (path === "/" ? "text/html" : "application/octet-stream"));
      res.end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((ok) => server.listen(0, ok));
  origin = `http://localhost:${(server.address() as { port: number }).port}`;
  browser = await chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
  page = await (await browser.newContext({ ...devices["Pixel 7"], acceptDownloads: true })).newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("request", (r) => !/^(blob|data):/.test(r.url()) && !r.url().startsWith(origin) && external.push(r.url()));
  await page.goto(origin);
}, 60_000);

afterAll(async () => {
  await browser?.close();
  server?.close();
});

it("primero pide la jugada y luego cambia la lectura del rival", async () => {
  expect(await page.getByTestId("feedback").count()).toBe(0);
  await page.getByRole("button", { name: "Pagar 20 BB" }).click();
  await expect.poll(() => page.getByTestId("feedback").textContent()).toContain("+4");
  await page.getByRole("button", { name: /Cambiar una condición/ }).click();
  await page.getByRole("button", { name: "Pagar 20 BB" }).click();
  await expect.poll(() => page.getByTestId("feedback").textContent()).toContain("-5");
  expect(await page.getByTestId("feedback").textContent()).toContain("5 BB de diferencia");
}, 30_000);

it("calcula al elegir las cartas con dos toques", async () => {
  await section("Calculadora").click();
  await page.getByRole("button", { name: /^Tu carta 1/ }).click();
  for (const suit of ["picas", "corazones"]) {
    await page.getByRole("button", { name: "A", exact: true }).click();
    await page.getByRole("button", { name: suit }).click();
  }
  // AA contra una mano cualquiera: 85,2 % en enumeración completa.
  await expect.poll(() => page.getByTestId("equity").textContent()).toMatch(/^8[45],?\d? %$/);
  await expect.poll(() => page.getByRole("dialog").count()).toBe(0);
});

it("analiza un video y lleva la mano a la calculadora", async () => {
  const [h1, h2, a, b, c] = parseCards("9d Ad Kh Qd 9h");
  const hero = { hero1: h1, hero2: h2 };
  const scenes: [number, Scene][] = [
    [10, {}],
    [15, { cards: hero, pot: "2,000", stack: "8,420" }],
    [20, { cards: { ...hero, flop1: a, flop2: b, flop3: c }, pot: "10.42K", stack: "8,420" }],
    [10, {}],
  ];
  const frames = scenes.flatMap(([n, s]) => {
    const px = drawFrame(s);
    return Array<Buffer>(n).fill(Buffer.from(px.data.buffer));
  });
  const file = join(mkdtempSync(join(tmpdir(), "apex-")), "mesa.webm");
  const run = spawnSync("ffmpeg", ["-v", "error", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${FRAME.width}x${FRAME.height}`, "-r", "10", "-i", "-", "-pix_fmt", "yuv420p", "-c:v", "libvpx", "-b:v", "8M", "-deadline", "realtime", "-cpu-used", "8", file], { input: Buffer.concat(frames), maxBuffer: 1e9 });
  expect(run.stderr.toString()).toBe("");
  await section("Grabaciones").click();
  await page.locator('input[type="file"]').setInputFiles(file);
  await expect.poll(() => page.getByRole("status").filter({ hasText: "encontrada" }).textContent(), { timeout: 60_000 }).toMatch(/^1 mano encontrada/);
  await page.getByRole("button", { name: "Flop", exact: true }).click();
  const label = await page.getByRole("button", { name: /^Flop 1/ }).getAttribute("aria-label");
  expect(label).toBe("Flop 1: K de corazones");
  expect(await page.getByLabel("Bote").inputValue()).toBe("10420");
  expect(await page.getByLabel("Stack").inputValue()).toBe("8420");
  expect(await page.getByTestId("equity").count()).toBe(0);
  await page.getByRole("button", { name: "Simular con estos datos" }).click();
  await expect.poll(() => page.getByText("cálculo exacto").count()).toBe(1);
  expect(SLOTS).toHaveLength(7);
}, 120_000);

it("rechaza un archivo que no es video con un mensaje claro", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "apex-")), "falso.mp4");
  writeFileSync(file, "no soy un video");
  await section("Grabaciones").click();
  await page.locator('input[type="file"]').setInputFiles(file);
  await expect.poll(() => page.getByRole("main").getByRole("alert").allTextContents()).toEqual(["No se pudo leer el archivo. Elige un video MP4, MOV o WebM."]);
});

it("ejecuta la prueba completa y exporta un JSON sin datos privados", async () => {
  await section("Diagnóstico").click();
  await page.getByRole("switch").check();
  await page.getByRole("button", { name: "Probar la cámara (3 s)" }).click();
  await page.getByRole("button", { name: "Ejecutar prueba completa" }).click({ timeout: 15_000 });
  // Primero el resultado del video y después el botón libre: el orden evita guardar un informe a medias.
  await page.getByRole("region", { name: "Resultados" }).getByText("22 de 22").waitFor({ timeout: 120_000 });
  await page.getByRole("button", { name: "Ejecutar prueba completa" }).waitFor({ timeout: 60_000 });
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Guardar" }).click()]);
  expect(download.suggestedFilename()).toMatch(/^apexpoker-diagnostico-.*\.json$/);
  const text = readFileSync(await download.path(), "utf8");
  const report = JSON.parse(text);
  const cards = DEMO_HANDS.reduce((n, h) => n + h.hero.length + h.board.length, 0);
  expect(report.videos.at(-1)).toMatchObject({ source: "demo", conflicts: 0, score: { hands: 4, expectedHands: 4, cardsCorrect: cards, cardsExpected: cards } });
  expect(report.benchmark.exactFlop.p50).toBeGreaterThan(0);
  expect(report.camera).toMatchObject({ ok: true, message: null });
  expect(report.interface.fps).toBeGreaterThan(0);
  expect(report.capabilities.features).toMatchObject({ https: true, webCodecs: true, offscreenCanvas: true, videoFrameCallback: true });
  // El archivo analizado antes se llamaba mesa.webm: ni su nombre ni la dirección deben salir.
  expect(text).not.toMatch(/mesa\.webm|localhost|blob:|"hero"|"board"/);
  expect(report.benchmarkAfterVideo).not.toBeNull();
}, 240_000);

it("reproduce la demostración junto a lo leído", async () => {
  await section("Grabaciones").click();
  await page.getByRole("button", { name: "Probar con la demostración" }).click();
  await expect.poll(() => page.getByRole("status").filter({ hasText: "Cartas correctas" }).count(), { timeout: 150_000, interval: 500 }).toBe(1);
  await page.getByRole("button", { name: /^Ver desde/ }).nth(2).click();
  await expect.poll(() => page.getByTestId("reading").textContent()).toContain("8♥8♣");
}, 180_000);

it("se puede instalar como aplicación", async () => {
  const cdp = await page.context().newCDPSession(page);
  const { installabilityErrors } = (await cdp.send("Page.getInstallabilityErrors")) as { installabilityErrors: { errorId: string }[] };
  // Las ventanas de prueba son de incógnito, donde Chrome nunca instala.
  expect(installabilityErrors.map((e) => e.errorId).filter((e) => e !== "in-incognito")).toEqual([]);
});

it("calcula sin conexión después de la primera visita", async () => {
  await page.evaluate(async () => void (await navigator.serviceWorker.ready));
  await page.context().setOffline(true);
  await page.reload();
  await section("Calculadora").click();
  await page.getByRole("button", { name: /^Tu carta 1/ }).click();
  for (const suit of ["picas", "corazones"]) {
    await page.getByRole("button", { name: "K", exact: true }).click();
    await page.getByRole("button", { name: suit }).click();
  }
  await expect.poll(() => page.getByTestId("equity").textContent()).toMatch(/^8[123]/);
  await page.context().setOffline(false);
}, 60_000);

it("no hizo llamadas externas ni produjo errores", () => {
  expect(external).toEqual([]);
  expect(errors.join("\n")).toBe("");
});
