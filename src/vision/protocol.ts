import type { Card, SlotId } from "@/shared/cards";

/** Rectángulo normalizado (0..1) respecto al fotograma de video, no a la pantalla. */
export interface Roi {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type RoiMap = Record<SlotId, Roi>;
export type DeckMode = "two-color" | "four-color";

export interface Detection {
  slot: SlotId;
  /** null = zona vacía o confianza insuficiente. */
  card: Card | null;
  confidence: number;
}

export type VisionRequest =
  | { type: "configure"; rois: RoiMap; deck: DeckMode }
  /** `frame` va en la lista de transferencia y el worker debe llamar a `close()`. */
  | { type: "frame"; id: number; frame: ImageBitmap };

export type VisionResponse =
  | { type: "ready" }
  | { type: "detections"; id: number; detections: Detection[]; elapsedMs: number };
