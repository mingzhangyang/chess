import { Check, Copy, X } from 'lucide-react';
import { useCopy, type CopyState } from '../hooks/useCopy';

const ICONS = { idle: Copy, copied: Check, failed: X };

/** Screen readers do not reliably read a button again when its name changes. */
export function CopyAnnouncement({ state, labels }: { state: CopyState; labels: { copied: string; failed: string } }) {
  return <span role="status" className="sr-only">{state !== 'idle' && labels[state]}</span>;
}

interface CopyButtonProps {
  text: string;
  /** What the button says in each state. */
  labels: Record<CopyState, string>;
  /** Shows only the icon. */
  isIconOnly?: boolean;
  onCopied?: () => void;
  className: string;
}

/** Copies a text and says so itself, where the player is looking. */
export function CopyButton({ text, labels, isIconOnly = false, onCopied, className }: CopyButtonProps) {
  const [state, copy] = useCopy();
  const Icon = ICONS[state];
  const label = labels[state];
  return (
    <>
      <button
        type="button"
        onClick={() => void copy(text).then((isCopied) => isCopied && onCopied?.())}
        className={className}
        title={isIconOnly ? label : undefined}
        aria-label={isIconOnly ? label : undefined}
      >
        <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />
        {!isIconOnly && <span>{label}</span>}
      </button>
      <CopyAnnouncement state={state} labels={labels} />
    </>
  );
}
