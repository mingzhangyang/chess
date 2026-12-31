import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent } from 'react';
import type { Color } from 'chess.js';
import { toggleMark, type BoardMark } from '../utils/boardMarks';

/** The square under the pointer. The event itself stays with the square where the pointer was captured. */
function targetSquare({ clientX, clientY, currentTarget }: PointerEvent<HTMLDivElement>) {
  const square = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>('[data-square]');
  return square && currentTarget.contains(square) ? square.dataset.square! : null;
}

export function useBoardMarks(bottom: Color, drawing: boolean, position: unknown, cleared: number) {
  const [marks, setMarks] = useState<BoardMark[]>([]);
  const [preview, setPreview] = useState<BoardMark | null>(null);
  const pointer = useRef<number | null>(null);
  const [keyboardStart, setKeyboardStart] = useState<string | null>(null);

  useLayoutEffect(() => {
    setMarks([]);
  }, [position, cleared]);
  useLayoutEffect(() => {
    pointer.current = null;
    setPreview(null);
    setKeyboardStart(null);
  }, [position, cleared, drawing, bottom]);

  const selectMark = useCallback((square: string) => {
    if (!keyboardStart) setKeyboardStart(square);
    else {
      setMarks(current => toggleMark(current, keyboardStart, square));
      setKeyboardStart(null);
    }
  }, [keyboardStart]);

  const { arrows, circles } = useMemo(() => {
    const all = preview ? [...marks, preview] : marks;
    const arrows = all.filter(m => m.from !== m.to).map(m => ({
      startSquare: m.from, endSquare: m.to, color: 'rgba(225, 77, 18, 0.88)',
    }));
    const circles = new Set(all.filter(m => m.from === m.to).map(m => m.from));
    if (keyboardStart) circles.add(keyboardStart);
    return { arrows, circles };
  }, [marks, preview, keyboardStart]);

  const handlers = {
    onPointerDownCapture(event: PointerEvent<HTMLDivElement>) {
      if (!event.isPrimary || !(event.button === 2 || drawing && event.button === 0)) return;
      const from = targetSquare(event);
      if (!from) return;
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.setPointerCapture(event.pointerId);
      pointer.current = event.pointerId;
      setKeyboardStart(null);
      setPreview({ from, to: from });
    },
    onPointerMove(event: PointerEvent<HTMLDivElement>) {
      if (pointer.current !== event.pointerId || !preview) return;
      const to = targetSquare(event);
      if (to && preview.to !== to) setPreview({ from: preview.from, to });
    },
    onPointerUp(event: PointerEvent<HTMLDivElement>) {
      if (pointer.current !== event.pointerId || !preview) return;
      const to = targetSquare(event);
      if (to) setMarks(current => toggleMark(current, preview.from, to));
      setPreview(null);
      pointer.current = null;
    },
    onLostPointerCapture(event: PointerEvent<HTMLDivElement>) {
      if (pointer.current !== event.pointerId) return;
      pointer.current = null;
      setPreview(null);
    },
  };
  return { arrows, circles, handlers, selectMark };
}
