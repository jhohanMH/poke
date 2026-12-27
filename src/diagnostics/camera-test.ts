import { percentiles, type Percentiles } from "@/shared/stats";

export interface CameraTest {
  ok: boolean;
  message: string | null;
  resolution: string | null;
  declaredFps: number | null;
  measuredFps: number | null;
  /** Tiempo de convertir un fotograma en algo transferible a un worker. */
  bitmapMs: Percentiles | null;
}

const MESSAGES: Record<string, string> = {
  NotAllowedError: "Permiso de cámara denegado",
  NotFoundError: "No hay ninguna cámara",
  NotReadableError: "Otra aplicación está usando la cámara",
};

/** Abre la cámara trasera unos segundos, mide y la cierra. No guarda ni muestra imágenes. */
export async function testCamera(seconds = 3): Promise<CameraTest> {
  let stream: MediaStream | null = null;
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("El navegador no da acceso a la cámara");
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "environment", width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 60 } },
    });
    const { width, height, frameRate } = stream.getVideoTracks()[0].getSettings();
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    await video.play();
    const bitmap: number[] = [];
    let frames = 0;
    let busy = false;
    const start = performance.now();
    await new Promise<void>((done) => {
      const timer = setTimeout(done, seconds * 1000);
      const next = () => {
        frames++;
        if (!busy) {
          busy = true;
          const t = performance.now();
          createImageBitmap(video)
            .then((b) => {
              bitmap.push(performance.now() - t);
              b.close();
            })
            .catch(() => undefined)
            .finally(() => (busy = false));
        }
        if (performance.now() - start < seconds * 1000) video.requestVideoFrameCallback(next);
      };
      if ("requestVideoFrameCallback" in video) video.requestVideoFrameCallback(next);
      else {
        clearTimeout(timer);
        done();
      }
    });
    const elapsed = (performance.now() - start) / 1000;
    video.srcObject = null;
    return {
      ok: true, message: null, resolution: `${width}x${height}`, declaredFps: frameRate ? Math.round(frameRate) : null,
      measuredFps: Math.round((frames / elapsed) * 10) / 10, bitmapMs: percentiles(bitmap),
    };
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    const message = MESSAGES[name] ?? (error instanceof Error ? error.message : String(error));
    return { ok: false, message, resolution: null, declaredFps: null, measuredFps: null, bitmapMs: null };
  } finally {
    stream?.getTracks().forEach((t) => t.stop());
  }
}
