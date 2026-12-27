import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { extname, join } from "node:path";
import { chromium, devices, type Browser, type Page } from "playwright";

const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png" };
const { headers } = JSON.parse(readFileSync("vercel.json", "utf8")).headers[0] as { headers: { key: string; value: string }[] };

export interface App {
  page: Page;
  errors: string[];
  /** Peticiones a cualquier sitio que no sea la propia app. */
  external: string[];
  section: (name: string) => ReturnType<Page["getByRole"]>;
  close: () => Promise<void>;
}

/** Sirve `out/` con las cabeceras de producción y la abre en un móvil simulado. */
export async function openApp(): Promise<App> {
  if (!existsSync("out/index.html")) throw new Error("Falta el build: npm run build");
  const server: Server = createServer((req, res) => {
    const path = decodeURIComponent(req.url!.split("?")[0]);
    for (const h of headers) res.setHeader(h.key, h.value);
    try {
      const body = readFileSync(join("out", path === "/" ? "index.html" : path));
      res.setHeader("content-type", TYPES[extname(path === "/" ? "index.html" : path)] ?? "application/octet-stream");
      res.end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((ok) => server.listen(0, ok));
  const origin = `http://localhost:${(server.address() as { port: number }).port}`;
  const browser: Browser = await chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
  const page = await (await browser.newContext({ ...devices["Pixel 7"], acceptDownloads: true })).newPage();
  const errors: string[] = [];
  const external: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("request", (r) => !/^(blob|data):/.test(r.url()) && !r.url().startsWith(origin) && external.push(r.url()));
  await page.goto(origin);
  return {
    page, errors, external,
    section: (name) => page.getByRole("navigation").getByRole("button", { name }),
    close: async () => {
      await browser.close();
      server.close();
    },
  };
}
