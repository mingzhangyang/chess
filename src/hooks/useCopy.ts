import { useCallback, useEffect, useRef, useState } from 'react';

const FEEDBACK_MS = 2_200;

export type CopyState = 'idle' | 'copied' | 'failed';

/** Copies a text and tells for a moment how it went, so that the button that was pressed can say so. */
export function useCopy(): [CopyState, (text: string) => Promise<void>] {
  const [state, setState] = useState<CopyState>('idle');
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const copy = useCallback(async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setState('copied');
    } catch {
      // Refused, or a browser without a clipboard for pages.
      setState('failed');
    }
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState('idle'), FEEDBACK_MS);
  }, []);

  return [state, copy];
}
