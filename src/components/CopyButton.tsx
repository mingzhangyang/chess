import { useEffect, useRef, useState } from 'react';
import { Check, Copy, X } from 'lucide-react';

const FEEDBACK_MS = 2_200;
const ICONS = { idle: Copy, copied: Check, failed: X };

interface CopyButtonProps {
  text: string;
  /** What the button says in each state. */
  labels: { idle: string; copied: string; failed: string };
  /** Shows only the icon. */
  isIconOnly?: boolean;
  className: string;
}

/** Copies a text and says so itself, where the player is looking. */
export function CopyButton({ text, labels, isIconOnly = false, className }: CopyButtonProps) {
  const [state, setState] = useState<keyof typeof ICONS>('idle');
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState('copied');
    } catch {
      // Refused, or a browser without a clipboard for pages.
      setState('failed');
    }
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState('idle'), FEEDBACK_MS);
  };

  const Icon = ICONS[state];
  const label = labels[state];
  return (
    <>
      <button
        type="button"
        onClick={() => void copy()}
        className={className}
        title={isIconOnly ? label : undefined}
        aria-label={isIconOnly ? label : undefined}
      >
        <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />
        {!isIconOnly && <span>{label}</span>}
      </button>
      {/* Screen readers do not reliably read a button again when its name changes. */}
      <span role="status" className="sr-only">{state !== 'idle' && label}</span>
    </>
  );
}
