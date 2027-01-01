import { useCallback, useEffect, useRef, useState } from 'react';

const FEEDBACK_MS = 2_200;

export type CopyState = 'idle' | 'copied' | 'failed';

/**
 * Copies a text and tells for a moment how it went, so that the button that was pressed can say so.
 * The copying also gives back whether it worked.
 */
export function useCopy(): [CopyState, (text: string) => Promise<boolean>] {
  const [state, setState] = useState<CopyState>('idle');
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const copy = useCallback(async (text: string) => {
    let isCopied = true;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Refused, or a browser without a clipboard for pages.
      isCopied = false;
    }
    setState(isCopied ? 'copied' : 'failed');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState('idle'), FEEDBACK_MS);
    return isCopied;
  }, []);

  return [state, copy];
}
