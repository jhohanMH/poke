import { BCPOKER_MOBILE, matchesProfile } from "./profiles/bcpoker-mobile";
import type { VisionRequest, VisionResponse } from "./protocol";
import { readRecording, UnsupportedRecording } from "./recording";
import { RecordingAnalyzer } from "./recording-analyzer";

const post = (message: VisionResponse) => self.postMessage(message);
const SAMPLE_FPS = 10;
let current = 0;

async function analyse(id: number, file: File) {
  const start = performance.now();
  const analyzer = new RecordingAnalyzer();
  let duration = 0;
  let frames = 0;
  let reported = 0;
  const reader = readRecording(file, BCPOKER_MOBILE.rois, SAMPLE_FPS, (info) => {
    duration = info.duration;
    if (!matchesProfile(info.width, info.height))
      throw new UnsupportedRecording(`Formato ${info.width}x${info.height} no compatible: se espera la app en vertical (1080x2340)`);
  });
  for await (const { time, pixels } of reader) {
    if (id !== current) return;
    analyzer.push(pixels, time);
    frames++;
    if (performance.now() - reported > 250) {
      reported = performance.now();
      post({ type: "progress", id, time, duration, hands: [...analyzer.hands] });
    }
  }
  if (id === current) post({ type: "done", id, hands: [...analyzer.hands], elapsedMs: performance.now() - start, frames });
}

self.onmessage = ({ data }: MessageEvent<VisionRequest>) => {
  if (data.type === "cancel") {
    current = 0;
    return;
  }
  current = data.id;
  analyse(data.id, data.file).catch((error: unknown) => {
    if (data.id === current) post({ type: "error", id: data.id, message: error instanceof Error ? error.message : String(error) });
  });
};

post({ type: "ready" });
