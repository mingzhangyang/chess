import React from 'react';
import type { PieceRenderObject } from 'react-chessboard';

// Original silhouettes share a stepped plinth and a heavy keyline for small squares.
const shapes = {
  P: {
    body: 'M15 37Q20 31 20 25A7.5 7.5 0 1 1 28 25Q28 31 33 37Z',
  },
  R: {
    body: 'M13 37L16 20L11 16V8H17V13H21V8H27V13H31V8H37V16L32 20L35 37Z',
    detail: 'M16 20H32M16 32H32',
  },
  N: {
    body: 'M12 37Q13 31 22 23L14 26Q10 27 8 22L17 10L16 5L23 9L28 6L28 11Q39 17 37 37Z',
    detail: 'M18 16L19 15M27 16Q34 23 32 32',
  },
  B: {
    body: 'M11 37Q18 34 19 29Q7 21 22 10A3 3 0 1 1 26 10Q41 21 29 29Q30 34 37 37Z',
    detail: 'M29 14L23 21M18 29H30',
  },
  Q: {
    body: 'M14 37L8 14L18 22L24 9L30 22L40 14L34 37Z',
    detail: 'M15 29H33M16 33H32',
    jewels: [[8,13], [24,8], [40,13]],
  },
  K: {
    body: 'M14 37L9 23C6 15 17 12 24 20C31 12 42 15 39 23L34 37Z',
    detail: 'M24 20V30M15 30H33',
    cross: true,
  },
};

export const modernPieces: PieceRenderObject = {};
for (const side of ['w', 'b']) {
  const fill = side === 'w' ? '#fffdf4' : '#172334';
  const line = side === 'w' ? '#172334' : '#fffdf4';
  for (const [type, shape] of Object.entries(shapes)) {
    modernPieces[side + type] = function ModernPiece(props) {
      return (
        <svg viewBox="0 0 48 48" width="100%" height="100%" style={props?.svgStyle} aria-hidden="true"
          fill={props?.fill ?? fill} stroke={line} strokeWidth={side === 'w' ? 2.2 : 1.5}
          strokeLinejoin="round" strokeLinecap="round">
          {'cross' in shape && <>
            <path d="M24 5V20M19 10H29" stroke={line} strokeWidth="6" />
            <path d="M24 5V20M19 10H29" stroke={fill} strokeWidth="3" />
          </>}
          <path d={shape.body} />
          {'detail' in shape && <path d={shape.detail} fill="none" strokeWidth="2.2" />}
          {'jewels' in shape && shape.jewels.map(([x, y]) => <circle key={x} cx={x} cy={y} r="2.7" />)}
          <path d="M9 42L12 36H36L39 42Z" />
        </svg>
      );
    };
  }
}
