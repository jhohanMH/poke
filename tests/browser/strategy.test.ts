import type { Page } from "playwright";
import { afterAll, beforeAll, expect, it } from "vitest";
import { openApp, type App } from "./harness";

let app: App;
let page: Page;
const SUITS: Record<string, string> = { c: "tréboles", d: "diamantes", h: "corazones", s: "picas" };
const pickCard = async (text: string) => {
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: text.slice(0, -1), exact: true }).click();
  await dialog.getByRole("button", { name: SUITS[text.slice(-1)] }).click();
};

beforeAll(async () => {
  app = await openApp();
  page = app.page;
}, 60_000);
afterAll(() => app?.close());

it("contra un rival: decide primero el usuario y después se explica la jugada", async () => {
  await page.getByRole("button", { name: "Contra un rival" }).click();
  await page.getByRole("button", { name: "Sentarme a jugar" }).click();
  const options = page.getByRole("group", { name: "Tu jugada" }).getByRole("button");
  await options.first().waitFor({ timeout: 60_000 });
  // Hasta elegir no se enseña nada del análisis.
  expect(await page.getByTestId("reasoning").count()).toBe(0);
  await options.nth(1).click();
  await page.getByTestId("reasoning").waitFor({ timeout: 60_000 });
  expect(await page.getByTestId("verdict").textContent()).toMatch(/^(Bien jugado|Tu jugada cuesta \d|Sin cifra fiable)/);
  expect(await page.getByTestId("line").count()).toBeGreaterThanOrEqual(2);
  await page.getByTestId("audit").getByText("Comprobar la decisión").click();
  for (const part of ["Contra qué rango", "La cuenta", "Qué la invalidaría", "del bote del equilibrio"]) expect(await page.getByTestId("audit").textContent()).toContain(part);
  await page.getByRole("button", { name: "Seguir con mi jugada" }).click();
  // La mano sigue con otra decisión o termina y enseña lo aprendido.
  await expect.poll(async () => (await options.count()) + (await page.getByTestId("profile").count()), { timeout: 60_000 }).toBeGreaterThan(0);
}, 180_000);

it("las tablas preflop enseñan cada puesto y cada línea, y se pueden practicar", async () => {
  await app.section("Preflop").click();
  const tables = page.getByRole("region", { name: "Tablas preflop" });
  await tables.getByRole("button", { name: "Torneo, 40 ciegas" }).click();
  const cell = (hand: string) => tables.getByRole("button", { name: new RegExp(`^${hand}: `) });
  await cell("AKs").waitFor();
  expect(await cell("AA").getAttribute("aria-label")).toMatch(/^AA: retirarse 0\s%, subir a 2,1 100\s%/);
  await tables.getByLabel("Tu puesto").selectOption({ label: "Ciega grande" });
  await tables.getByLabel("Qué ha pasado").selectOption({ label: "Sube el botón" });
  // Contra el botón se defiende con más manos que contra el primero en hablar.
  const defends = async () => {
    const text = await tables.getByTestId("preflop-legend").textContent();
    return 100 - Number(/Retirarse ([\d,]+)\s%/.exec(text!)![1].replace(",", "."));
  };
  const wide = await defends();
  await tables.getByLabel("Qué ha pasado").selectOption({ label: "Sube UTG" });
  expect(await defends()).toBeLessThan(wide);
  await page.getByRole("button", { name: "Practicar", exact: true }).click();
  await tables.getByRole("group", { name: "Tu jugada" }).getByRole("button").first().click();
  expect(await tables.getByTestId("drill-verdict").textContent()).toMatch(/^(Bien|Cuesta \d|Casi nadie)/);
  await tables.getByRole("button", { name: "Siguiente" }).click();
  expect(await tables.getByTestId("drill-verdict").count()).toBe(0);
}, 60_000);

it("resuelve mi mesa con premios en el dispositivo", async () => {
  await page.getByRole("button", { name: "Mi mesa" }).click();
  const mine = page.getByRole("region", { name: "Mi mesa" });
  await mine.getByLabel("Jugadores").selectOption("4");
  await mine.getByLabel("Todos con").fill("15");
  await mine.getByRole("button", { name: "Resolver mi mesa" }).click();
  await mine.getByTestId("preflop-legend").waitFor({ timeout: 90_000 });
  expect(await mine.getByRole("button", { name: /^AA: retirarse 0\s%/ }).count()).toBe(1);
}, 120_000);

it("en vivo: cartas, mesa y veredicto, sin desplazarse", async () => {
  // El tamaño más justo que da un Galaxy de 1080 de ancho, con la barra de Chrome a la vista.
  const usual = page.viewportSize()!;
  await page.setViewportSize({ width: 360, height: 660 });
  await page.getByRole("button", { name: "En vivo" }).click();
  const live = page.getByRole("dialog", { name: "Modo en vivo" });
  expect(await live.textContent()).toContain("donde se permita ayuda");
  await live.getByRole("group", { name: "Torneo" }).getByRole("button", { name: "100" }).click();
  const tap = async (...cards: string[]) => {
    for (const c of cards) await live.getByRole("button", { name: `${c.slice(0, -1)} de ${SUITS[c.slice(-1)]}`, exact: true }).click();
  };
  /** Lo que se sale de la pantalla, y los botones y cartas cuyo contenido no cabe en su caja. */
  const fits = () => live.evaluate((e) => {
    const tight = [...e.querySelectorAll("button, [data-testid=live-cards]")].filter((x) => {
      const text = document.createRange();
      text.selectNodeContents(x);
      const [inner, outer] = [text.getBoundingClientRect(), x.getBoundingClientRect()];
      return inner.width > outer.width + 0.5;
    });
    return [e.scrollHeight - e.clientHeight, e.scrollWidth - e.clientWidth, ...tight.map((x) => x.textContent)];
  });
  // Soy el botón mientras no diga otra cosa.
  await tap("As", "Kh");
  expect(await live.getByTestId("live-preflop").textContent()).toMatch(/^Si nadie ha entradoSubir a 2,3 BB/);
  await live.getByRole("group", { name: "Él" }).getByRole("button", { name: "CO" }).click();
  expect(await live.getByTestId("live-preflop").textContent()).toMatch(/^Si sube CO/);
  await live.getByLabel("Antes del flop").selectOption({ label: "Sube, resubo y paga" });
  expect(await fits()).toEqual([0, 0]);
  await tap("Kd", "8c", "3s");
  await live.getByRole("button", { name: /Indica bote y pago/ }).click();
  const missing = live.getByRole("button", { name: /Indica «A pagar»/ });
  expect(await live.getByTestId("live-verdict").count()).toBe(0);
  expect(await live.getByText("Pensando…").count()).toBe(0);
  const form = live.getByRole("dialog", { name: "Datos de la mesa" });
  await form.getByRole("textbox", { name: "Ciega grande" }).fill("100");
  await form.getByLabel("Bote total").fill("1800");
  await form.getByLabel("Mi stack").fill("9200");
  await form.getByLabel("Stack rival").fill("9200");
  await form.getByRole("button", { name: "Aplicar" }).click();
  // Falta a pagar. Un campo vacío nunca se convierte en pasar.
  await missing.click();
  expect(await form.getByLabel("A pagar").evaluate(e => document.activeElement === e)).toBe(true);
  await form.getByLabel("A pagar").fill("0");
  await form.getByRole("button", { name: "Aplicar" }).click();
  // Primero la jugada, sin cifra; después la cifra, en el mismo sitio.
  await live.getByTestId("live-verdict").waitFor({ timeout: 30_000 });
  expect(await live.getByTestId("live-verdict").textContent()).toMatch(/^(Pasar|Apostar|Subir|Igualar|All-in|Retirarse)/);
  expect(await live.getByTestId("pace").textContent()).toMatch(/(Jugada en|tardó) \d/);
  expect(await fits()).toEqual([0, 0]);
  await expect.poll(() => live.getByTestId("pace").textContent(), { timeout: 300_000, interval: 500 }).toContain("Cifras en");
  await live.getByRole("button", { name: "Sigue la mano" }).click();
  await live.getByRole("group", { name: "Cómo acabó la calle" }).getByRole("button").first().click();
  await tap("2h");
  await live.getByRole("button", { name: /Bote 1800 · A pagar 0/ }).click();
  await form.getByLabel("Bote total").fill("4000");
  await form.getByLabel("A pagar").fill("500");
  await form.getByRole("button", { name: "Aplicar" }).click();
  await live.getByTestId("live-verdict").waitFor({ timeout: 30_000 });
  // Retirar el pago también retira el veredicto que ya estaba en pantalla.
  await live.getByRole("button", { name: /Bote 4000 · A pagar 500/ }).click();
  await form.getByLabel("A pagar").fill("");
  await form.getByRole("button", { name: "Aplicar" }).click();
  await missing.waitFor();
  expect(await live.getByTestId("live-verdict").count()).toBe(0);
  // En la mano siguiente hablo un puesto antes.
  await live.getByRole("button", { name: "Otra mano" }).click();
  expect(await live.getByRole("group", { name: "Yo" }).getByRole("button", { pressed: true }).getAttribute("aria-label")).toBe("CO");
  await live.getByRole("button", { name: /Posición manual/ }).click();
  expect(await form.getByLabel("Bote total").inputValue()).toBe("");
  expect(await form.getByLabel("Mi stack").inputValue()).toBe("");
  await form.getByRole("button", { name: "Cancelar" }).click();
  await live.getByRole("button", { name: "Salir" }).click();
  expect(await live.count()).toBe(0);
  await page.setViewportSize(usual);
}, 420_000);

it("lo decidido queda en el registro de fugas, solo en este dispositivo", async () => {
  await app.section("Fugas").click();
  const leaks = page.getByRole("region", { name: "Tus fugas" });
  // La decisión contra el rival y la de la práctica preflop.
  expect(await leaks.getByTestId("leaks-total").textContent()).toMatch(/1 decisión.*fuera de la cuenta|2 decisiones en 1 sesión/);
  await leaks.getByRole("button", { name: "Borrar el registro" }).click();
  await leaks.getByRole("button", { name: "Borrar las 2" }).click();
  expect(await leaks.textContent()).toContain("Todavía no he visto ninguna decisión tuya");
}, 30_000);

it("analiza una jugada propia con su línea y la relaciona con lo que ha hecho el rival", async () => {
  await app.section("Calculadora").click();
  await page.getByRole("button", { name: "Jugada completa" }).click();
  expect(await page.getByTestId("missing").textContent()).toBe("Elige tus dos cartas.");
  await page.getByRole("region", { name: "Cartas de la jugada" }).getByRole("button", { name: /^Tu carta 1/ }).click();
  for (const c of ["Kd", "10s", "Kh", "9d", "4s"]) await pickCard(c);
  const cards = page.getByRole("region", { name: "Cartas de la jugada" });
  for (const [slot, c] of [["Turn", "7c"], ["River", "2h"]]) {
    await cards.getByRole("button", { name: new RegExp(`^${slot}`) }).click();
    await pickCard(c);
  }
  const line = page.getByRole("region", { name: "La línea" });
  const flop = line.getByRole("group", { name: /^Flop/ });
  await flop.getByRole("button", { name: "Pasa", exact: true }).click();
  await flop.getByRole("textbox").fill("3");
  await flop.getByRole("button", { name: "Apuesta" }).click();
  await flop.getByRole("button", { name: /^Paga/ }).click();
  const turn = line.getByRole("group", { name: /^Turn/ });
  await turn.getByRole("button", { name: "Pasa", exact: true }).click();
  await turn.getByRole("button", { name: "Pasar", exact: true }).click();
  const river = line.getByRole("group", { name: /^River/ });
  expect(await page.getByTestId("missing").textContent()).toBe("Falta lo que hizo él antes de tu turno.");
  await river.getByRole("textbox").fill("9");
  await river.getByRole("button", { name: "Apuesta" }).click();
  await page.getByRole("button", { name: "Pensar la jugada" }).click();
  await page.getByTestId("headline").filter({ visible: true }).waitFor({ timeout: 90_000 });
  const text = await page.getByTestId("reasoning").filter({ visible: true }).textContent();
  expect(text).toContain("Pongo 9 para un bote que se queda en 30");
  expect(text).toMatch(/En el flop paga 3 BB/);
}, 180_000);

it("resuelve all-in o fold con todos los puestos", async () => {
  await app.section("Preflop").click();
  await page.getByRole("button", { name: "All-in", exact: true }).click();
  await page.getByRole("button", { name: "Mesa completa" }).click();
  await page.getByRole("button", { name: /^Carta 1/ }).click();
  for (const c of ["As", "Kh"]) await pickCard(c);
  await page.getByRole("button", { name: "Resolver la mesa" }).click();
  await page.getByTestId("table-solution").waitFor({ timeout: 60_000 });
  const text = await page.getByTestId("table-solution").textContent();
  expect(text).toMatch(/all-in con el \d+/);
  expect(text).toContain("AKo: sí");
  expect(text).toContain("Empuja HJ");
}, 90_000);

it("todo ocurre en el dispositivo y sin errores", () => {
  expect(app.external).toEqual([]);
  expect(app.errors.join("\n")).toBe("");
});
