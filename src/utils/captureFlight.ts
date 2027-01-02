/** From the hit until the piece lies beside the board. */
export const FLIGHT_MS = 440;

type Box = Pick<DOMRect, 'x' | 'y' | 'width' | 'height'>;

interface Flight {
  /** The box of the piece that flies, and its picture, which can reach out of that box. */
  copy: Box;
  picture: Box;
  /** The same picture on the board, and the place beside the board where the piece is counted. */
  square: Box;
  tray: Box;
  /** The direction that the other piece came from, of length 1. */
  push: { x: number; y: number };
}

const middle = ({ x, y, width, height }: Box) => ({ x: x + width / 2, y: y + height / 2 });

/**
 * Lifts a taken piece off its square and carries it to the tray. Distances are in parts of
 * the copy, so that they follow the board when it gets smaller, as for the result of a mate.
 */
export function flightFrames({ copy, picture, square, tray, push }: Flight) {
  const [from, start, end] = [picture, square, tray].map(middle);
  const parts = (x: number, y: number) => `${x / copy.width * 100}% ${y / copy.height * 100}%`;
  const to = (x: number, y: number) => ({ translate: parts(x - from.x, y - from.y) });
  const size = square.height / picture.height;
  const step = copy.height * size;
  const lift = { easing: 'cubic-bezier(0.2, 0.6, 0.4, 1)' };
  return {
    origin: parts(from.x - copy.x, from.y - copy.y),
    path: [
      { ...to(start.x, start.y), ...lift },
      { ...to(start.x + push.x * step * 0.2, start.y + (push.y * 0.2 - 0.25) * step), offset: 0.24, easing: 'cubic-bezier(0.45, 0, 0.3, 1)' },
      to(end.x, end.y),
    ] as Keyframe[],
    // It stays large over the board, where it has to be followed by eye.
    size: [
      { scale: size, ...lift },
      { scale: size * 1.18, offset: 0.24, easing: 'cubic-bezier(0.6, 0, 0.6, 1)' },
      { scale: tray.height / copy.height },
    ] as Keyframe[],
  };
}
