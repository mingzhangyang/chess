// No chess.js here: the eagerly loaded app reads the link before any board loads.

const POSITION_PARAMETER = 'fen';
const MAX_FEN_LENGTH = 100;
// Pieces, digits, ranks and the five other FEN fields; nothing that could run or redirect.
const FEN_CHARACTERS = /^[pnbrqkPNBRQK0-9a-h\/ w-]+$/;

/** A FEN in a link: spaces become underscores so the link stays readable and unencoded. */
export const fenToParameter = (fen: string): string => fen.trim().split(/\s+/).join('_');

export const hasPositionParameter = (url: string): boolean => new URL(url).searchParams.has(POSITION_PARAMETER);

/** The position a link points at, or null. Only the form is checked; the setup page checks the position. */
export function positionFromUrl(url: string): string | null {
  const raw = new URL(url).searchParams.get(POSITION_PARAMETER);
  if (!raw) return null;
  const fen = raw.replace(/_/g, ' ').trim().split(/\s+/).join(' ');
  return fen.length > 0 && fen.length <= MAX_FEN_LENGTH && FEN_CHARACTERS.test(fen) ? fen : null;
}

/** The same page with the position added, or removed when `fen` is null. */
export function withPosition(url: string, fen: string | null): string {
  const next = new URL(url);
  next.searchParams.delete(POSITION_PARAMETER);
  if (fen) {
    // Appended by hand: searchParams would encode every slash of the FEN.
    next.search = `${next.search ? `${next.search}&` : '?'}${POSITION_PARAMETER}=${fenToParameter(fen)}`;
  }
  return next.toString();
}

/** The link to share: this language's page with only the position, never the room or other settings. */
export function positionLink(url: string, fen: string): string {
  const page = new URL(url);
  return withPosition(`${page.origin}${page.pathname}`, fen);
}
