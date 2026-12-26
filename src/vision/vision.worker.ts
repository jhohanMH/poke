import { percentiles } from "@/shared/stats";
import { BCPOKER_MOBILE, matchesProfile } from "./profiles/bcpoker-mobile";
import type { VisionRequest, VisionResponse } from "./protocol";
import { CALIBRATION_FRAMES, readRecording, UnsupportedRecording, type ReadPath, type RecordingInfo } from "./recording";
import { HOLD_MS } from "./stabilizer";
import { RecordingAnalyzer } from "./recording-analyzer";

const post = (message: VisionResponse) => self.postMessage(message);
const SAMPLE_FPS = 10;

async function analyse(id: number, file: Blob) {
  const start = performance.now();
  const analyzer = new RecordingAnalyzer();
  let video: RecordingInfo = { duration: 0, width: 0, height: 0, codec: null, sizeMb: 0 };
  let path: ReadPath = "gpu";
  let drift = 0;
  const calibration: Record<ReadPath, number[]> = { gpu: [], cpu: [] };
  const wait: number[] = [];
  const read: number[] = [];
  const work: number[] = [];
  const combined: number[] = [];
  const processing: number[] = [];
  let cardsRead = 0;
  let cardsRejected = 0;
  let reported = 0;
  const frames = readRecording(file, BCPOKER_MOBILE, SAMPLE_FPS, (info) => {
    video = info;
    if (!matchesProfile(info.width, info.height))
      throw new UnsupportedRecording(`Formato ${info.width}x${info.height} no compatible: se espera la app en vertical (1080x2340)`);
  });
  for await (const frame of frames) {
    const t = performance.now();
    const { readings } = analyzer.push(frame.pixels, frame.time, frame.seats);
    const now = performance.now();
    const combinedMs = frame.readMs + (now - t);
    combined.push(combinedMs);
    processing.push(frame.waitMs + combinedMs);
    work.push(now - t);
    wait.push(frame.waitMs);
    path = frame.path;
    drift = frame.drift;
    if (work.length <= 2 * CALIBRATION_FRAMES) calibration[path].push(frame.readMs);
    else read.push(frame.readMs);
    for (const r of readings) {
      if (r.card !== null) cardsRead++;
      else if (r.present) cardsRejected++;
    }
    if (now - reported > 250) {
      reported = now;
      post({
        type: "progress", id, time: frame.time, duration: video.duration, hands: [...analyzer.hands],
        speed: (frame.time * 1000) / (now - start), frameMs: combinedMs,
      });
    }
  }
  const hands = analyzer.finish();
  const elapsedMs = performance.now() - start;
  post({
    type: "done",
    id,
    hands,
    stats: {
      video, frames: work.length, elapsedMs: Math.round(elapsedMs), speed: Math.round((video.duration * 1e5) / elapsedMs) / 100, path,
      pathMs: { gpu: percentiles(calibration.gpu)?.p50 ?? null, cpu: percentiles(calibration.cpu)?.p50 ?? null }, pathDrift: Math.round(drift * 100) / 100,
      waitMs: percentiles(wait), readMs: percentiles(read.length ? read : calibration[path]), analyseMs: percentiles(work),
      readAndAnalyseMs: percentiles(combined), processMs: percentiles(processing),
      sampleFps: SAMPLE_FPS, holdMs: HOLD_MS,
      cardsRead, cardsRejected,
    },
  });
}

self.onmessage = ({ data }: MessageEvent<VisionRequest>) => {
  analyse(data.id, data.file).catch((error: unknown) =>
    post({ type: "error", id: data.id, message: error instanceof Error ? error.message : String(error) }),
  );
};
