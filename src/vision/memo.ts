import type { Pixels, Tile } from "./atlas";

/**
 * Recuerda lo leído en cada zona mientras sus píxeles no cambien. En una grabación, nueve de cada diez cartas son
 * idénticas, byte a byte, a las del fotograma anterior, y los mismos píxeles dan la misma lectura.
 *
 * Guarda copia propia: quien lee los fotogramas puede reutilizar su memoria.
 */
export class Memo {
  private readonly seen = new Map<Tile, { pixels: Uint32Array; value: unknown }>();

  /** `zone` hace también de clave: para la misma zona hay que pasar siempre el mismo objeto. */
  read<T>({ data, width }: Pixels, zone: Tile, read: () => T): T {
    const now = new Uint32Array(data.buffer, data.byteOffset, data.length >> 2);
    let last = this.seen.get(zone);
    let same = last !== undefined;
    if (!last) this.seen.set(zone, (last = { pixels: new Uint32Array(zone.width * zone.height), value: undefined }));
    const { pixels } = last;
    for (let y = 0, i = 0; y < zone.height; y++)
      for (let p = (zone.y + y) * width + zone.x, end = p + zone.width; p < end; p++, i++)
        if (now[p] !== pixels[i]) {
          pixels[i] = now[p];
          same = false;
        }
    if (!same) last.value = read();
    return last.value as T;
  }
}
