import { SLOTS, type SlotId } from "@/shared/cards";

/** Rectángulo normalizado (0..1) respecto al fotograma de video, no a la pantalla. */
export interface Roi {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Pixels {
  data: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
}

export interface Tile {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type RegionId = SlotId | "pot" | "stack";

/**
 * Cada zona se copia a un mosaico pequeño de tamaño fijo. Así el lector no depende de la
 * resolución del video y solo se leen unos 160.000 píxeles en vez del fotograma entero.
 */
export const CARD_TILE = { width: 128, height: 176 } as const;
/** Posición de la carta dentro de su tesela; alrededor queda margen para bordes resaltados. */
export const CARD_BOX = { x: 8, y: 9, width: 112, height: 158 } as const;

export const TILES: Record<RegionId, Tile> = {
  ...(Object.fromEntries(
    SLOTS.map((s, i) => [s, { x: i * CARD_TILE.width, y: 0, ...CARD_TILE }]),
  ) as Record<SlotId, Tile>),
  pot: { x: 0, y: CARD_TILE.height, width: 320, height: 48 },
  stack: { x: 320, y: CARD_TILE.height, width: 160, height: 48 },
};
export const REGIONS = Object.keys(TILES) as RegionId[];
export const ATLAS = { width: SLOTS.length * CARD_TILE.width, height: CARD_TILE.height + 48 } as const;

export type RoiMap = Record<RegionId, Roi>;
