import { CARD_BOX, CARD_TILE, type Roi, type RoiMap } from "../atlas";
import type { CardTemplates } from "../card-reader";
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
  cards: templates.cards as CardTemplates,
  digits: templates.digits as Record<string, string>,
};

export const matchesProfile = (width: number, height: number) =>
  Math.abs(width / height / BCPOKER_MOBILE.aspect - 1) < 0.01;
