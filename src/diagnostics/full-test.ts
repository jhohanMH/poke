import { scoreDemo } from "@/demo/scenario";
import { benchmarkStrategy } from "@/strategy/client";
import { analyseVideo } from "@/vision/client";
import { doubtsOf } from "@/vision/hand-tracker";
import { benchmarkEngine } from "@/worker/client";
import { readCapabilities } from "./capabilities";
import { getDiagnostics, reportError, update, type VideoRun } from "./store";
import { keepAwake } from "./wake-lock";

/** El mismo perfil de H.264 que graba Android; si no se admite, hay una copia en WebM. */
export async function loadDemo(): Promise<Blob> {
  const h264 = typeof VideoDecoder !== "undefined" && (await VideoDecoder.isConfigSupported({ codec: "avc1.640033", codedWidth: 1080, codedHeight: 2340 }).catch(() => null));
  const response = await fetch(h264 && h264.supported ? "/demo/demo.mp4" : "/demo/demo.webm");
  if (!response.ok) throw new Error("No se pudo cargar la demostración");
  return response.blob();
}

export function recordVideoRun(run: VideoRun) {
  update({ videos: [...getDiagnostics().videos, run].slice(-10), videoSpeed: run.stats.speed });
}

export async function runFullTest(onStep: (text: string) => void): Promise<void> {
  const release = await keepAwake();
  // Un paso que falla queda anotado y no impide medir los demás.
  const step = async (name: string, run: () => Promise<void>) => {
    onStep(name);
    await run().catch((e: unknown) => reportError(name, e));
  };
  try {
    await step("Dispositivo", async () => update({ capabilities: await readCapabilities() }));
    await step("Motor matemático", async () => update({ benchmark: await benchmarkEngine() }));
    await step("Motor de estrategia", async () => update({ strategy: await benchmarkStrategy() }));
    await step("Video de demostración", async () => {
      const job = analyseVideo(await loadDemo(), (p) => update({ videoSpeed: p.speed, frameMs: p.frameMs }));
      const { hands, stats } = await job.result;
      recordVideoRun({ source: "demo", hands: hands.length, conflicts: hands.reduce((n, h) => n + h.conflicts, 0), doubts: hands.reduce((n, h) => n + doubtsOf(h).length, 0), stats, score: scoreDemo(hands) });
    });
    await step("Motor tras el video", async () => update({ benchmarkAfter: await benchmarkEngine() }));
  } finally {
    release();
  }
}
