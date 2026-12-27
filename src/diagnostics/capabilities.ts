export interface Capabilities {
  device: {
    model: string | null;
    platform: string;
    browser: string;
    cores: number | null;
    memoryGb: number | null;
    screen: string;
    gpu: string | null;
  };
  installed: boolean;
  offlineReady: boolean;
  features: Record<string, boolean>;
  /** Decodificación del formato que graba Android: 1080x2340 a 60 FPS. */
  codecs: Record<string, { supported: boolean; hardware: boolean }>;
  camera: { devices: number | null; permission: string };
}

interface UaData {
  mobile: boolean;
  getHighEntropyValues(hints: string[]): Promise<{ model?: string; platform?: string; platformVersion?: string; fullVersionList?: { brand: string; version: string }[] }>;
}

const CODECS = { h264: "avc1.640033", hevc: "hvc1.1.6.L153.B0", vp9: "vp09.00.51.08", av1: "av01.0.12M.08" };

async function codecSupport(codec: string) {
  const check = async (hardwareAcceleration: HardwareAcceleration) => {
    try {
      const config = { codec, codedWidth: 1080, codedHeight: 2340, hardwareAcceleration };
      return (await VideoDecoder.isConfigSupported(config)).supported ?? false;
    } catch {
      return false;
    }
  };
  if (typeof VideoDecoder === "undefined") return { supported: false, hardware: false };
  return { supported: await check("no-preference"), hardware: await check("prefer-hardware") };
}

function gpuName(): string | null {
  try {
    const gl = document.createElement("canvas").getContext("webgl");
    const info = gl?.getExtension("WEBGL_debug_renderer_info");
    const name = info ? String(gl!.getParameter(info.UNMASKED_RENDERER_WEBGL)) : null;
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    return name;
  } catch {
    return null;
  }
}

/** Solo consulta qué admite el dispositivo; no abre la cámara ni pide permisos. */
export async function readCapabilities(): Promise<Capabilities> {
  const nav = navigator as Navigator & { userAgentData?: UaData; deviceMemory?: number };
  const ua = await nav.userAgentData?.getHighEntropyValues(["model", "platformVersion", "fullVersionList"]).catch(() => null);
  const brand = ua?.fullVersionList?.find((b) => !/not.?a.?brand|chromium/i.test(b.brand)) ?? ua?.fullVersionList?.[0];
  const devices = await navigator.mediaDevices?.enumerateDevices().catch(() => null);
  const permission = await navigator.permissions?.query({ name: "camera" as PermissionName }).then((p) => p.state).catch(() => "desconocido");
  const video = HTMLVideoElement.prototype;
  const probe = new File(["{}"], "p.txt", { type: "text/plain" });
  const names = Object.keys(CODECS) as (keyof typeof CODECS)[];
  const support = await Promise.all(names.map((n) => codecSupport(CODECS[n])));
  return {
    device: {
      model: ua?.model || null,
      platform: ua?.platform ? `${ua.platform} ${ua.platformVersion ?? ""}`.trim() : navigator.platform,
      browser: brand ? `${brand.brand} ${brand.version}` : navigator.userAgent.slice(0, 160),
      cores: navigator.hardwareConcurrency ?? null,
      memoryGb: nav.deviceMemory ?? null,
      screen: `${screen.width}x${screen.height}@${Math.round(devicePixelRatio * 100) / 100}`,
      gpu: gpuName(),
    },
    installed: matchMedia("(display-mode: standalone)").matches,
    offlineReady: Boolean(navigator.serviceWorker?.controller),
    features: {
      https: isSecureContext,
      webWorkers: typeof Worker !== "undefined",
      webCodecs: typeof VideoDecoder !== "undefined",
      offscreenCanvas: typeof OffscreenCanvas !== "undefined",
      imageBitmap: typeof createImageBitmap !== "undefined",
      videoFrameCallback: "requestVideoFrameCallback" in video,
      camera: Boolean(navigator.mediaDevices?.getUserMedia),
      cameraTrackProcessor: "MediaStreamTrackProcessor" in window,
      serviceWorker: "serviceWorker" in navigator,
      wakeLock: "wakeLock" in navigator,
      shareFiles: Boolean(navigator.canShare?.({ files: [probe] })),
      webAssembly: typeof WebAssembly !== "undefined",
      webGpu: "gpu" in navigator,
    },
    codecs: Object.fromEntries(names.map((n, i) => [n, support[i]])),
    camera: { devices: devices?.filter((d) => d.kind === "videoinput").length ?? null, permission: permission ?? "desconocido" },
  };
}
