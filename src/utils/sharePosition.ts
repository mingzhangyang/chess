import { positionLink } from './positionLink';

export type ShareResult = 'shared' | 'copied' | 'cancelled' | 'failed';

function copyWithSelection(text: string): boolean {
  const field = document.createElement('textarea');
  field.value = text;
  field.setAttribute('readonly', '');
  field.style.position = 'fixed';
  field.style.opacity = '0';
  document.body.append(field);
  field.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    field.remove();
  }
}

/**
 * Shares a link to `fen`: the system share sheet where there is one (phones),
 * otherwise the clipboard.
 */
export async function sharePosition(fen: string, title: string): Promise<{ result: ShareResult; url: string }> {
  const url = positionLink(window.location.href, fen);
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, url });
      return { result: 'shared', url };
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return { result: 'cancelled', url };
      // Fall back to copying, for example when sharing is not allowed here.
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    return { result: 'copied', url };
  } catch {
    return { result: copyWithSelection(url) ? 'copied' : 'failed', url };
  }
}
