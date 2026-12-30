// Prueba de la ruta completa en el emulador desechable de CI, sin una mesa ni datos personales.
import { execFileSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";

const pkg = "app.apexpoker.live";
const adb = (...args) => execFileSync("adb", args, { encoding: "utf8", timeout: 20000 }).trim();
const shell = (...args) => adb("shell", ...args);
const log = () => shell("run-as", pkg, "cat", "no_backup/capture.log");
const open = () => shell("am", "start", "-W", "-n", pkg + "/.MainActivity");

async function waitFor(check, description) {
  for (let i = 0; i < 30; i++) {
    const found = await check();
    if (found) return found;
    await sleep(1000);
  }
  throw Error(description);
}

// Se desconecta el inspector antes de ir a segundo plano para probar el ciclo de vida real.
async function click(name) {
  const pid = shell("pidof", pkg);
  adb("forward", "tcp:9222", "localabstract:webview_devtools_remote_" + pid);
  const page = await waitFor(async () => {
    try {
      const pages = await (await fetch("http://127.0.0.1:9222/json/list")).json();
      return pages.find(p => p.url.startsWith("https://localhost"));
    } catch { return false; }
  }, "WebView local no disponible");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  try {
    const expression = `(() => {
      const b = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(name)});
      if (!b || b.disabled || !b.getClientRects().length) return false;
      b.click();
      return true;
    })()`;
    await waitFor(() => new Promise(resolve => {
      ws.onmessage = event => {
        const response = JSON.parse(event.data);
        if (response.id === 1) resolve(response.result?.result?.value);
      };
      ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression } }));
    }), "No se encontró " + name);
  } finally {
    ws.close();
  }
}

async function acceptProjection() {
  // El control positivo de SystemUI confirma el diálogo normal de MediaProjection.
  for (let i = 0; i < 15; i++) {
    await sleep(1000);
    if (log().includes("Estado=live")) return;
    shell("uiautomator", "dump", "/sdcard/permissions.xml");
    const xml = shell("cat", "/sdcard/permissions.xml");
    const nodes = xml.match(/<node [^>]*>/g) ?? [];
    const wait = nodes.find(n => /text="Wait"/.test(n) && /package="android"/.test(n));
    const settings = nodes.filter(n => n.includes('package="com.android.settings"'));
    const toggle = settings.find(n => n.includes('checkable="true"'));
    if (!wait && toggle?.includes('checked="true"')) {
      shell("input", "keyevent", "BACK");
      await sleep(1200);
      shell("input", "keyevent", "BACK");
      continue;
    }
    const positive = wait ?? toggle ?? settings.find(n => n.includes('text="ApexPoker"')) ?? nodes.find(n => /package="com.android.systemui"/.test(n) &&
      /resource-id="android:id\/button1"|text="(Start now|Start|Share screen|Share|Continue)"/i.test(n));
    if (!positive) {
      console.log(nodes.map(n => n.match(/text="([^"]*)"/)?.[1]).filter(Boolean));
      continue;
    }
    const [x, y, right, bottom] = positive.match(/bounds="([^"]+)"/)[1].match(/\d+/g).map(Number);
    shell("input", "tap", String((x + right) >> 1), String((y + bottom) >> 1));
  }
  throw Error("No se confirmó MediaProjection");
}

assert.equal(shell("getprop", "ro.boot.qemu") || shell("getprop", "ro.kernel.qemu"), "1");
adb("install", "-r", "app-debug.apk");
try {
  // El permiso de ventana se aplica por UID en esta versión del emulador.
  console.log(shell("appops", "set", "--uid", pkg, "SYSTEM_ALERT_WINDOW", "allow"));
  console.log(shell("appops", "get", "--uid", pkg, "SYSTEM_ALERT_WINDOW"));
  open();
  await sleep(5000);
  await click("En vivo");
  await acceptProjection();
  await waitFor(() => log().includes("Estado=live"), "No arrancó el servicio");
  await click("Diagnóstico");
  await click("Grabar sesión de diagnóstico");
  await waitFor(()=>log().includes("Diagnóstico activo"),"No arrancó el diagnóstico");
  shell("am", "start", "-W", "-a", "android.settings.SETTINGS");
  await waitFor(() => log().includes("Primer fotograma procesado: 69 recortes"), "No llegó el primer lote");
  const frames = () => Number([...log().matchAll(/JS=(\d+)/g)].at(-1)?.[1] ?? 0);
  const first = frames();
  for (let i = 0; i < 8; i++) {
    const [a, b] = i % 2 ? ["450", "1150"] : ["1150", "450"];
    shell("input", "swipe", "300", a, "300", b, "400");
    await sleep(1100);
  }
  // El contador JS se publica cada cinco segundos, incluso en emuladores lentos.
  await waitFor(() => frames() > first + 2, "El WebView dejó de procesar recortes");
  assert.match(log(), /Barra FLAG_SECURE=true/);
  // Los paneles blancos de Ajustes no son cartas ni justifican instrucciones de juego.
  assert.match(log(), /Mensaje de barra=Buscando mesa/);
  assert.match(log(), /Texto grabando=●  Buscando mesa/);
  assert.doesNotMatch(log(), /Mensaje de barra=(?!Buscando mesa)/);
  const window = shell("dumpsys", "window", "windows").split(/Window #\d+ /).find(w => w.includes("ApexPoker En vivo") && w.includes("APPLICATION_OVERLAY"));
  assert.ok(window, "No se encontró la ventana de la barra");
  assert.match(window, /\bSECURE\b/);
  assert.doesNotMatch(log(), /Servicio destruido|Recuperación:/);
  open();
  await click("Finalizar grabación");
  await waitFor(()=>shell("run-as",pkg,"ls","-R","no_backup/sessions").includes("frames.csv"),"No se escribió vídeo");
  const dir="no_backup/sessions/"+shell("run-as",pkg,"ls","no_backup/sessions").split("\n").at(-1);
  const read = name => execFileSync("adb",["exec-out","run-as",pkg,"cat",dir+"/"+name],{maxBuffer:64000000});
  await waitFor(()=>read("events.jsonl").toString().includes('"end":'),"Sesión sin cerrar");
  const events=read("events.jsonl").toString().trim().split("\n").map(line=>JSON.parse(line));
  assert.equal(events.at(-1).error,"");
  const video=read("video-1.mp4");
  for (const box of ["mdat","moov","avc1"]) assert.ok(video.includes(box),"Falta "+box);
  const framesRecorded=read("frames.csv").toString().trim().split("\n").map(row=>Number(row.split(",")[0]));
  const synced=events.filter(e=>e.frame && framesRecorded.includes(e.frame));
  assert.ok(synced.length>=2,"Faltan imágenes sincronizadas");
  console.log("Vídeo y datos",video.length,framesRecorded.length,synced.length);
  await click("Volver");
  await click("Copiar registro");
  await waitFor(() => log().includes("Copiar registro"), "No se pudo solicitar el registro");
  await click("Detener");
  await waitFor(() => log().includes("Servicio destruido"), "No se detuvo el servicio");
} finally {
  console.log(log());
  console.log(shell("appops", "get", pkg, "SYSTEM_ALERT_WINDOW"));
  console.log(shell("logcat", "-d", "-b", "crash", "-t", "50"));
}
