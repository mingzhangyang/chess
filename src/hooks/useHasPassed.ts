import { useEffect, useState } from 'react';

/** Whether the moment `at` (`performance.now()`) has come. Null never comes. */
export function useHasPassed(at: number | null): boolean {
  const [passed, setPassed] = useState<number | null>(null);

  useEffect(() => {
    if (at === null) return undefined;
    const timer = window.setTimeout(() => setPassed(at), Math.max(0, at - performance.now()));
    return () => window.clearTimeout(timer);
  }, [at]);

  // A later moment has not come just because an earlier one has.
  return at !== null && passed === at;
}
