/** The decoded last part of a path. Throws if it is not valid percent-encoding. */
export function lastPathSegment(pathname: string): string {
  return decodeURIComponent(pathname.split('/').filter(Boolean).at(-1) ?? '').trim();
}
