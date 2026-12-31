// The geometry of the 2.5D view. The board is a flat plane that CSS tilts away
// around its near edge; the pieces are pictures standing on it. Lengths are in
// widths of the squares' area unless noted.
import type { CSSProperties } from 'react';
import type { Color } from 'chess.js';
import { squarePosition } from './boardPieces';

/** The area that a piece image covers, in squares from the middle of the piece's foot. */
export const SPRITE = { left: -0.7, right: 0.5, bottom: -0.3, top: 1.05 } as const;

const ANGLE = 38;
/** Distance of the eye. Further away the rows get more alike. */
const EYE = 3.4;
/** Width of the wooden rim, and the visible height of the board's front. */
const RIM = 0.034;
const FRONT = 0.03;

const sine = Math.sin(ANGLE * Math.PI / 180);
const cosine = Math.cos(ANGLE * Math.PI / 180);

/** How wide things look at a distance from the near edge, where they are life-size. */
const widthAt = (distance: number) => EYE / (EYE + distance * sine);
/** How far above the near edge they appear. */
const heightAt = (distance: number) => distance * cosine * widthAt(distance);

const FAR_ROW = 7.5 / 8;
const areaWidth = (1 + 2 * RIM) * widthAt(-RIM);
const above = Math.max(heightAt(1 + RIM), heightAt(FAR_ROW) + SPRITE.top / 8 * widthAt(FAR_ROW));
const below = FRONT - heightAt(-RIM);
const percent = (value: number) => `${(value * 100).toFixed(3)}%`;

export const RIM_IN_SQUARES = percent(RIM * 8);

/** Height of the area for a tilted board, with room for the pieces of the far row, by its width. */
export const TILTED_ASPECT = (above + below) / areaWidth;

/** Styles the plane of the squares within an area of that shape, which must be a size container. */
export const tiltedBoardStyle = {
  '--rim': percent(RIM),
  '--front': percent(FRONT / cosine),
  position: 'absolute',
  left: percent((1 - 1 / areaWidth) / 2),
  bottom: percent(below / (above + below)),
  width: percent(1 / areaWidth),
  height: 'auto',
  overflow: 'visible',
  transformOrigin: '50% 100%',
  transform: `perspective(${(EYE / areaWidth * 100).toFixed(3)}cqw) rotateX(${ANGLE}deg)`,
} as CSSProperties;

/**
 * How a square looks, compared with one of the flat board: the width of the box
 * around it on the screen, and how much a piece on it must be stretched to stand
 * upright. Squares lean towards the middle, so the box is wider than the square.
 */
export function squareTilt(square: string, bottom: Color): { boxWidth: number; upright: number } {
  const { column, row } = squarePosition(square, bottom);
  const near = widthAt((7 - row) / 8);
  const far = widthAt((8 - row) / 8);
  const squaresFromMiddle = Math.max(column - 4, 3 - column);
  return { boxWidth: near + squaresFromMiddle * (near - far), upright: 1 / (cosine * near) };
}
