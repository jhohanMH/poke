/** Genera el HTML de bolsillo tras npm run build. No forma parte de out/ ni se publica. */
import { build } from "esbuild";
import { readFileSync, mkdirSync, writeFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";

const read = (p) => readFileSync(p, "utf8");
const b64 = (p) => readFileSync(p).toString("base64");
const bundle = async (opts) => (await build({
  bundle: true, minify: true, write: false, target: "es2022", jsx:"automatic", format:"iife",
  define: { "process.env.NODE_ENV": '"production"', "process.env.NEXT_PUBLIC_BUILD": '"portable-1"' }, ...opts,
})).outputFiles[0].text;
const embed = (sources) => "const workerURLs=Object.fromEntries(Object.entries(" + JSON.stringify(sources) + ').map(([k,v])=>[k,URL.createObjectURL(new Blob([v],{type:"text/javascript"}))]));';
const nested = {
  name: "nested",
  setup(build) {
    build.onLoad({ filter: /[/\\]solver[/\\]arms\.ts$/ }, ({ path }) => {
      const contents = read(path).replace('new URL("./solver.worker.ts", import.meta.url)', "workerURLs.solver").replace('{ type: "module" }', '{ type: "classic" }');
      if (contents === read(path)) throw new Error("Revisar worker en " + path);
      return { contents, loader: "ts" };
    });
  },
};
const sources = {};
for (const [name, dir] of [["engine", "worker"], ["vision", "vision"], ["solver", "solver"], ["strategy", "strategy"]]) {
  sources[name] = await bundle({ entryPoints: ["src/" + dir + "/" + name + ".worker.ts"], plugins: [nested] });
}
// Los workers de cálculo los abre el de estrategia, así que su código viaja dentro de él.
sources.strategy = embed({ solver: sources.solver }) + "\n" + sources.strategy;
delete sources.solver;
const plugin = {
  name: "offline",
  setup(build) {
    build.onLoad({filter:/[/\\](vision|worker|strategy)[/\\]client\.ts$/}, ({path}) => {
      const contents = read(path).replace(/new URL\("\.\/(vision|engine|strategy)\.worker\.ts", import\.meta\.url\)/,
        (_, name) => "workerURLs." + name).replace('{ type: "module" }', '{ type: "classic" }');
      if (contents === read(path)) throw new Error("Revisar worker en " + path);
      return { contents, loader: "ts" };
    });
    build.onLoad({filter:/[/\\]diagnostics[/\\]full-test\.ts$/}, ({path}) => {
      const contents = read(path).replace(/  const response = await fetch[^]*?return response\.blob\(\);/,
        '  return bundledVideo(h264 && h264.supported ? "mp4" : "webm");');
      if (contents === read(path)) throw new Error("Revisar demo");
      return { contents, loader:"ts" };
    });
    build.onLoad({filter:/[/\\]diagnostics[/\\]capabilities\.ts$/}, ({path}) => ({
      contents:read(path).replace("Boolean(navigator.serviceWorker?.controller)", "true")
        .replace("https: isSecureContext", 'https: location.protocol === "https:"'), loader:"ts",
    }));
    build.onLoad({filter:/[/\\]diagnostics[/\\]report\.ts$/}, ({path}) => ({
      contents:read(path).replace(/\{ name: "Conexión segura \(HTTPS\)".*?,\n/,
        '{ name: "Archivo local", ok: true, value: "Sin servidor" },\n'), loader:"ts",
    }));
  },
};
const app = await bundle({
  stdin:{loader:"tsx",resolveDir:process.cwd(),
    contents:'import { createRoot } from "react-dom/client"; import { PokerVisionApp } from "./src/components/PokerVisionApp"; createRoot(document.getElementById("root")).render(<PokerVisionApp />);'},
  plugins:[plugin],
});
const style = readdirSync("out/_next/static/chunks").filter((n)=>n.endsWith(".css")).map((n)=>read("out/_next/static/chunks/"+n)).join("\n");
if (!style.includes(".coach-table")) throw new Error("Primero compila la PWA actual");
const licenses = ["react","react-dom","scheduler","tailwindcss","mediabunny"].map((n)=>n+"\n"+read("node_modules/"+n+"/LICENSE")).join("\n");
const code = [
  embed(sources),
  'const bundledVideo=ext=>new Blob([Uint8Array.from(atob(document.getElementById(ext).textContent),c=>c.charCodeAt(0))],{type:"video/"+ext});', app,
].join("\n").replace(/<\/script/gi,"<\\/script");
const hash = createHash("sha256").update(code).digest("base64");
const html = `<!doctype html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#07130e">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${hash}' 'wasm-unsafe-eval'; worker-src blob:; style-src 'unsafe-inline'; img-src data: blob:; media-src blob:; connect-src 'none'; form-action 'none'; base-uri 'none'">
<title>ApexPoker Vision · Entrenamiento</title>
<link rel="icon" href="data:image/png;base64,${b64("public/icons/icon-192.png")}"><style>${style}</style>
</head><body class="min-h-dvh font-sans"><div id="root">Abre este archivo con Chrome para entrenar en tu dispositivo.</div>
<script type="application/octet-stream" id="mp4">${b64("public/demo/demo.mp4")}</script>
<script type="application/octet-stream" id="webm">${b64("public/demo/demo.webm")}</script>
<script type="text/plain" id="licenses">Mediabunny 1.66.8 · https://www.npmjs.com/package/mediabunny/v/1.66.8\n${licenses}</script>
<script>${code}</script></body></html>`;
mkdirSync("build",{recursive:true});
writeFileSync("build/ApexPoker-Vision.html",html);
console.log("build/ApexPoker-Vision.html", Buffer.byteLength(html), "bytes");
