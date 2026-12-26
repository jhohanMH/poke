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
  await app.section("All-in o fold").click();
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
