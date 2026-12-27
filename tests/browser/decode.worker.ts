import { BlobSource, Input, MP4, WEBM } from "mediabunny";
import { decodeDirect, decodeWithLibrary } from "@/vision/decode";

/** Qué fotograma contesta a cada instante, en microsegundos, según cada forma de decodificar. */
self.onmessage = async ({ data: { file, from, fps } }: MessageEvent<{ file: File; from: number; fps: number }>) => {
  const track = (await new Input({ source: new BlobSource(file), formats: [MP4, WEBM] }).getPrimaryVideoTrack())!;
  const duration = await track.computeDuration();
  const times = Array.from({ length: Math.floor((duration - from) * fps) }, (_, i) => from + i / fps);
  const pick = async (decode: typeof decodeDirect) => {
    const picks = times.map((): number | null => null);
    let taken = 0;
    const steps = decode(track, times, {
      take(sample, at) {
        taken++;
        for (const i of at) picks[i] = Math.round(1e6 * sample.timestamp);
      },
      settle() {},
    });
    while (!(await steps.next()).done);
    return { picks, taken };
  };
  self.postMessage({ direct: await pick(decodeDirect), library: await pick(decodeWithLibrary) });
};
