import React, { useEffect, useState } from 'react';
import type { PieceRenderObject } from 'react-chessboard';
import { MATERIALS, type Material } from '../hooks/useBoardAppearance';
import { SPRITE } from '../utils/boardTilt';

/** Drawn by scripts/renderPieces.ts, each with its shadow on the board. */
export const pieceImage = (material: Material, piece: string) =>
  new URL(`../assets/pieces/${material}-${piece}.webp`, import.meta.url).href;

/**
 * The picture of a piece, or the one in ivory if it cannot be loaded: only ivory is
 * stored for offline use before it is needed (see scripts/serviceWorkerPrecache.ts).
 */
function useAvailableImage(material: Material, piece: string): string {
  const wanted = pieceImage(material, piece);
  const [missing, setMissing] = useState(false);
  // Asks separately, because the picture on the board can fail before React has
  // put it on the page, and React does not report that.
  useEffect(() => {
    if (material === 'ivory') return;
    const probe = new Image();
    probe.onerror = () => setMissing(true);
    probe.src = wanted;
    return () => { probe.onerror = null; };
  }, [material, wanted]);
  return missing ? pieceImage('ivory', piece) : wanted;
}

/** The picture of a piece beside the board, as large as on a square that fills the parent. */
export function PiecePicture({ material, piece }: { material: Material; piece: string }) {
  const heightInSquares = SPRITE.top - SPRITE.bottom;
  return (
    <span className="piece-picture flex h-full items-center justify-center">
      <img src={useAvailableImage(material, piece)} alt="" className="w-auto max-w-none" style={{ height: `${heightInSquares * 100}%` }} />
    </span>
  );
}

function sculpt(material: Material): PieceRenderObject {
  return Object.fromEntries(['w', 'b'].flatMap(side => ['P', 'N', 'B', 'R', 'Q', 'K'].map(type => {
    const piece = side + type;
    return [piece, function SculptedPiece() {
      const image = useAvailableImage(material, piece);
      // The view box is the square. The picture reaches out of it, and still does
      // when the piece is dragged in a box that is lower than wide.
      return (
        <svg viewBox="0 0 1 1" width="100%" height="100%" preserveAspectRatio="xMidYMid slice" aria-hidden="true" className="sculpted-piece">
          <image href={image} x={0.5 + SPRITE.left} y={0.5 - SPRITE.top}
            width={SPRITE.right - SPRITE.left} height={SPRITE.top - SPRITE.bottom} />
        </svg>
      );
    }];
  })));
}

export const sculptedPieces = Object.fromEntries(
  MATERIALS.map(material => [material, sculpt(material)]),
) as Record<Material, PieceRenderObject>;
