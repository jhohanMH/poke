import { CARD_BOX, CARD_TILE, type Roi, type RoiMap } from "../atlas";
import type { CardTemplates } from "../card-reader";
import { SEAT_SCALE, type SeatSpot, type SeatStrips } from "../seats";
import templates from "./bcpoker-mobile.templates.json";

const FRAME = { width: 1080, height: 2340 };

/** Zona cuya carta cae exactamente en CARD_BOX tras escalarla a la tesela. */
function cardRoi(x: number, y: number, width: number, height: number): Roi {
  const sx = width / CARD_BOX.width;
  const sy = height / CARD_BOX.height;
  return pixels(x - CARD_BOX.x * sx, y - CARD_BOX.y * sy, CARD_TILE.width * sx, CARD_TILE.height * sy);
}
const pixels = (x: number, y: number, width: number, height: number): Roi => ({
  x: x / FRAME.width,
  y: y / FRAME.height,
  width: width / FRAME.width,
  height: height / FRAME.height,
});
const board = (i: number) => cardRoi(232 + 126 * i, 1148, 112, 158);

/** Recortes de los asientos: las dos columnas, el de arriba y el botón junto a mis fichas. */
const SIDE = { width: 228, height: 1044 };
const TOP = { width: 256, height: 264 };
const k = (n: number) => Math.round(n * SEAT_SCALE);
const strips: SeatStrips = {
  rois: {
    left: pixels(0, 530, SIDE.width, SIDE.height),
    right: pixels(FRAME.width - SIDE.width, 530, SIDE.width, SIDE.height),
    top: pixels(420, 300, TOP.width, TOP.height),
    button: pixels(408, 1982, 48, 48),
  },
  tiles: {
    left: { x: 0, y: 0, width: k(SIDE.width), height: k(SIDE.height) },
    right: { x: k(SIDE.width), y: 0, width: k(SIDE.width), height: k(SIDE.height) },
    top: { x: 0, y: k(SIDE.height), width: k(TOP.width), height: k(TOP.height) },
    button: { x: k(TOP.width), y: k(SIDE.height), width: 36, height: 36 },
  },
  width: 2 * k(SIDE.width),
  height: k(SIDE.height) + k(TOP.height),
};
const left = (y: number): SeatSpot => ({ strip: "left", x: 94, y, inward: 1 });
const right = (y: number): SeatSpot => ({ strip: "right", x: 987, y, inward: -1 });
/**
 * Asientos en el sentido de las agujas del reloj, empezando por el que habla después de mí. Una
 * mesa de 8 y una de 6 comparten todos menos los dos de arriba: por eso esas filas están repetidas.
 */
const spots: readonly SeatSpot[] = [
  left(1534), left(1148), left(802), left(761), { strip: "top", x: 540, y: 535, inward: 1 }, right(761), right(802), right(1148), right(1534),
];

/**
 * App de Android en vertical, grabada a 1080x2340 el 25-12-2026. Solo para grabaciones de
 * manos terminadas. Otras resoluciones con la misma proporción se escalan; otra proporción
 * no está comprobada y se rechaza.
 */
export const BCPOKER_MOBILE = {
  id: "bcpoker-mobile-2026-12",
  aspect: FRAME.width / FRAME.height,
  rois: {
    hero1: cardRoi(428, 2049, 104, 147),
    hero2: cardRoi(548, 2049, 104, 147),
    flop1: board(0),
    flop2: board(1),
    flop3: board(2),
    turn: board(3),
    river: board(4),
    pot: pixels(400, 898, 320, 48),
    stack: pixels(460, 1985, 160, 48),
  } satisfies RoiMap,
  frame: FRAME,
  strips,
  spots,
  cards: templates.cards as CardTemplates,
  digits: templates.digits as Record<string, string>,
};

export const matchesProfile = (width: number, height: number) =>
  Math.abs(width / height / BCPOKER_MOBILE.aspect - 1) < 0.01;
