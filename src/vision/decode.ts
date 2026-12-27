import { EncodedPacketSink, VideoSample, VideoSampleSink, type EncodedPacket, type InputVideoTrack } from "mediabunny";

export interface Taker {
  /** Recibe un fotograma y las posiciones de `times` a las que contesta. Solo es válido mientras dura la llamada. */
  take: (sample: VideoSample, at: readonly number[]) => void;
  /** Obliga a la GPU a terminar lo que se haya dibujado con los fotogramas recibidos. */
  settle: () => void;
}

/** Paquetes que esperan dentro del decodificador: de sobra para que no pare mientras se analiza un fotograma. */
const FEED = 16;
/** Un fotograma puede salir hasta tantos paquetes después de entrar (límite de H.264 y H.265). */
const REORDER = 16;

/** Espera a que pase algo, sin perderse lo que pase antes de ponerse a esperar. */
class Signal {
  private fired = false;
  private wake = () => {};

  fire() {
    this.fired = true;
    this.wake();
  }

  async wait() {
    if (!this.fired) await new Promise<void>((resolve) => (this.wake = resolve));
    this.fired = false;
  }
}

/**
 * Decodifica el video seguido y entrega cada fotograma pedido en el instante en que sale del decodificador; los
 * demás se sueltan sin tocarlos. A cada instante contesta el último fotograma que empieza en él o antes.
 *
 * Es lo que hace `VideoSampleSink`, salvo que en Chrome para Android esa clase copia entero cada fotograma, los
 * sesenta por segundo de una grabación. Allí uno que espera sin dibujar mientras el decodificador se vacía pierde su
 * imagen (github.com/Vanilagy/mediabunny/issues/573); dibujado al salir, no. Aquí se dibujan solo los que se usan.
 *
 * Avanza un paso cada vez que se le pide: quien consume marca el ritmo.
 */
export async function* decodeDirect(track: InputVideoTrack, times: readonly number[], { take, settle }: Taker): AsyncGenerator<void> {
  const sink = new EncodedPacketSink(track);
  const options = { verifyKeyPackets: true };
  const config = (await track.getDecoderConfig())!;
  const asked = times.map((t) => Math.round(1e6 * t));
  const signal = new Signal();
  /** Cuándo empieza cada fotograma leído del archivo que aún no ha salido, en microsegundos y en orden. */
  const starts: number[] = [];
  let next = 0;
  let flushing = false;
  let flushed = false;
  let failure: unknown = null;
  const fail = (error: unknown) => {
    failure ??= error;
    signal.fire();
  };

  const decoder = new VideoDecoder({
    error: fail,
    output: (frame) => {
      const sample = new VideoSample(frame);
      try {
        while (starts.length && starts[0] <= frame.timestamp) starts.shift();
        const at: number[] = [];
        for (; next < asked.length && asked[next] < (starts[0] ?? Infinity); next++) if (asked[next] >= frame.timestamp) at.push(next);
        if (at.length && failure === null) {
          take(sample, at);
          // Al vaciarse, el decodificador puede reiniciarse antes de que la GPU llegue a dibujar.
          if (flushing) settle();
        }
        signal.fire();
      } catch (error) {
        fail(error);
      } finally {
        sample.close();
      }
    },
  });

  /** Leídos del archivo por delante del decodificador: así se sabe cuándo acaba cada fotograma antes de que salga. */
  const ahead: EncodedPacket[] = [];
  let last: EncodedPacket | null = null;
  let more = true;
  const read = async () => {
    while (more && ahead.length <= REORDER) {
      const packet: EncodedPacket | null = last
        ? await sink.getNextPacket(last, options)
        : ((await sink.getKeyPacket(times[0], options)) ?? (await sink.getFirstKeyPacket(options)));
      if (!packet) {
        more = false;
        break;
      }
      last = packet;
      ahead.push(packet);
      const start = packet.microsecondTimestamp;
      let i = starts.length;
      while (i && starts[i - 1] > start) i--;
      starts.splice(i, 0, start);
    }
    return ahead.shift();
  };

  try {
    // Con los colores a medias, Chromium se los calla a la GPU: se completan como hace él en los demás casos.
    const { primaries, matrix, transfer, fullRange } = config.colorSpace ?? {};
    decoder.configure({ ...config, colorSpace: { primaries: primaries ?? "bt709", matrix: matrix ?? "bt709", transfer: transfer ?? "bt709", fullRange: fullRange ?? false } });
    decoder.addEventListener("dequeue", () => signal.fire());
    while (next < asked.length && !flushed) {
      const packet = decoder.decodeQueueSize < FEED ? await read() : null;
      if (failure !== null) throw failure;
      if (packet) decoder.decode(packet.toEncodedVideoChunk());
      else {
        if (packet === undefined && !flushing) {
          settle();
          flushing = true;
          decoder.flush().then(() => {
            flushed = true;
            signal.fire();
          }, fail);
        }
        await signal.wait();
      }
      if (failure !== null) throw failure;
      yield;
    }
  } finally {
    if (decoder.state !== "closed") decoder.close();
  }
}

/** Lo mismo con el decodificador de la biblioteca: más lento en Android, pero sabe corregir archivos raros. */
export async function* decodeWithLibrary(track: InputVideoTrack, times: readonly number[], { take }: Taker): AsyncGenerator<void> {
  let i = 0;
  for await (const sample of new VideoSampleSink(track).samplesAtTimestamps(times)) {
    try {
      if (sample) take(sample, [i]);
    } finally {
      sample?.close();
    }
    i++;
    yield;
  }
}
