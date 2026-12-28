import { copyFileSync, mkdtempSync, readFileSync, statSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "playwright";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { Played } from "@/sessions/session";
import { openApp, type App } from "./harness";

let app: App;
let page: Page;
const MINUTE = 60_000;

beforeAll(async () => {
  app = await openApp();
  page = app.page;
}, 60_000);
afterAll(() => app?.close());

it("el acceso directo abre la sesión, y mientras dura no hay nada más en la app", async () => {
  const manifest = await page.evaluate(async () => (await fetch(document.querySelector<HTMLLinkElement>("link[rel=manifest]")!.href)).json());
  const [shortcut] = manifest.shortcuts as { name: string; url: string; icons: { src: string }[] }[];
  expect(shortcut).toMatchObject({ name: "Sesión", url: "/?sesion" });
  expect(await page.evaluate(async (src) => (await fetch(src)).status, shortcut.icons[0].src)).toBe(200);

  await page.clock.install({ time: new Date("2026-12-27T20:00:00Z") });
  await page.goto(new URL(shortcut.url, page.url()).href);
  const session = page.getByRole("dialog", { name: "Sesión" });
  await session.getByRole("button", { name: "Empezar" }).click();
  // Primer toque, el acceso; segundo, empezar; tercero, marcar.
  await session.getByRole("button", { name: /^Marcar mano/ }).click();
  expect(await session.getByRole("status").textContent()).toMatch(/^1 marcada, la última a las/);
  // Ni las demás secciones ni el modo en vivo se pueden tocar, tampoco al volver a abrir la app sin el acceso directo.
  const locked = () => page.evaluate(() => [...document.querySelectorAll("main, nav")].every((e) => (e as HTMLElement).inert));
  expect(await locked()).toBe(true);
  await page.goto(new URL("/", page.url()).href);
  await session.waitFor();
  expect(await locked()).toBe(true);
  expect(await session.textContent()).not.toMatch(/En vivo|recomendad|EV/);
}, 60_000);

it("avisa a los 90 minutos y al perder dos entradas, y se cierra sola a las tres horas", async () => {
  const session = page.getByRole("dialog", { name: "Sesión" });
  await page.clock.fastForward(91 * MINUTE);
  await expect.poll(() => session.getByRole("alert").textContent()).toContain("Llevas 90 minutos");
  await session.getByRole("button", { name: "Seguir", exact: true }).click();
  for (const lost of ["0 de 2", "1 de 2"]) await session.getByRole("button", { name: `He perdido una entrada ${lost}` }).click();
  await expect.poll(() => session.getByRole("alert").textContent()).toContain("2 entradas perdidas: 4 $");
  await session.getByRole("button", { name: "Seguir", exact: true }).click();
  await page.clock.fastForward(100 * MINUTE);
  await session.getByText("3 horas: se acabó por hoy").waitFor();
  await session.getByLabel("Saldo al empezar").fill("8");
  await session.getByLabel("Saldo al terminar").fill("5,2");
  expect(await session.getByTestId("session-result").textContent()).toBe("−2,80 $");
  await session.getByRole("button", { name: "Guardar en el registro" }).click();
  expect(await page.getByTestId("session").textContent()).toMatch(/−2,80 \$.*180 minutos, 1 mano marcada, 2 entradas perdidas/);
  // El tope es de verdad: hay que descansar antes de abrir otra.
  await page.getByRole("button", { name: "Sesión", exact: true }).click();
  expect(await session.getByRole("button", { name: "Empezar" }).isDisabled()).toBe(true);
}, 60_000);

it("al revisar la grabación guarda lo recomendado y lo jugado, y deja repetir la mano", async () => {
  // La demostración como si fuera una grabación mía, dentro de una sesión en la que marqué la primera mano.
  const file = join(mkdtempSync(join(tmpdir(), "apex-")), "partida.mp4");
  copyFileSync("public/demo/demo.mp4", file);
  // Las páginas del contexto comparten el reloj de Playwright. Un archivo del
  // futuro se recorta a la hora del navegador al importar la grabación.
  const end = Math.round(await page.evaluate(() => Date.now()) / 1000) - 3600;
  utimesSync(file, end, end);
  expect(statSync(file).mtimeMs).toBe(end * 1000);
  const start = end * 1000 - 32_633;
  const played: Played = { start: start - MINUTE, end: end * 1000 + MINUTE, entry: 2, busted: 0, marks: [start + 6000], warned: 0, stayed: 0, capped: false, before: 8, after: 9.4, filed: true };
  const fresh = await page.context().newPage();
  await page.evaluate((s) => localStorage.setItem("apexpoker:sesiones", JSON.stringify([s])), played);
  await fresh.goto(new URL("/", page.url()).href);
  const go = (name: string) => fresh.getByRole("navigation").getByRole("button", { name }).click();

  await go("Grabaciones");
  await fresh.locator('input[type="file"]').setInputFiles(file);
  await expect.poll(() => fresh.getByRole("status").filter({ hasText: "encontradas" }).count(), { timeout: 90_000 }).toBe(1);
  expect(await fresh.getByTestId("marked").count()).toBe(1);
  await fresh.getByRole("button", { name: "Revisar todas mis decisiones" }).click();
  await fresh.getByTestId("review-result").waitFor({ timeout: 480_000 });
  await fresh.getByRole("button", { name: "Ver lo que jugué y lo recomendado" }).click();

  const card = fresh.getByTestId("session").first();
  expect(await card.textContent()).toMatch(/\+1,40 \$.*1 mano marcada.*decisi(ón|ones) con cifra/);
  await card.getByText("Lo que jugaste y lo recomendado").click();
  const rows = await card.getByTestId("played").allTextContents();
  expect(rows.length).toBeGreaterThanOrEqual(3);
  expect(rows.every((r) => /Jugaste/.test(r) && /recomendado/.test(r))).toBe(true);

  const [download] = await Promise.all([fresh.waitForEvent("download"), fresh.getByRole("button", { name: "Exportar" }).click()]);
  expect(download.suggestedFilename()).toMatch(/^apexpoker-sesiones-.*\.json$/);
  const { sesiones } = JSON.parse(readFileSync(await download.path(), "utf8"));
  expect(sesiones).toHaveLength(1);
  expect(sesiones[0]).toMatchObject({ saldoInicial: 8, saldoFinal: 9.4 });
  for (const d of sesiones[0].decisiones) {
    expect(d.jugado.jugada).toBeTruthy();
    expect(d.recomendado.jugada).toBeTruthy();
    // Sin cifra fiable no se inventa un coste.
    if (d.veredicto === "sin cifra fiable") expect(d.coste).toBeNull();
    else expect(d.coste).toBeGreaterThanOrEqual(0);
    // Una segunda opción que cuesta más del 3 % del bote sale como error.
    if (d.segundaOpcion?.costeEnParteDelBote >= 0.03 && d.calle !== "preflop") expect(d.segundaOpcion.esError).toBe(true);
  }

  await go("Entrenar");
  await fresh.getByRole("button", { name: "Mis manos" }).click();
  const mine = fresh.getByRole("region", { name: "Mis manos" });
  // Se decide antes de ver lo recomendado y lo que se jugó.
  expect(await mine.textContent()).not.toMatch(/En la partida|recomendado/);
  await mine.getByRole("group", { name: "Tu jugada" }).getByRole("button").first().click();
  expect(await mine.getByTestId("replay-verdict").textContent()).toMatch(/En la partida elegiste/);
  expect(app.external).toEqual([]);
  expect(app.errors).toEqual([]);
}, 780_000);
