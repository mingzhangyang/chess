/** Sits on the corner of a button, whose accessible name has to give the number. */
export function UnreadBadge({ count }: { count: number }) {
  if (count === 0) return null;
  return (
    <span
      aria-hidden="true"
      data-unread
      className="absolute -right-2 -top-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[0.65rem] font-bold leading-none text-[var(--accent-contrast)]"
    >
      {count > 9 ? '9+' : count}
    </span>
  );
}
