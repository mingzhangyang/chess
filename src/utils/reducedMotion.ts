const query = '(prefers-reduced-motion: reduce)';
const motion = () => (typeof window === 'undefined' ? undefined : window.matchMedia?.(query));

export const prefersReducedMotion = () => motion()?.matches ?? false;

export function subscribeToMotionChange(update: () => void) {
  const list = motion();
  list?.addEventListener('change', update);
  return () => list?.removeEventListener('change', update);
}
