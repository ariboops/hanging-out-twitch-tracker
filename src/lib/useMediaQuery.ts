import { useEffect, useRef, useState } from 'react';

function matchesQuery(query: string): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia(query).matches;
}

/**
 * Returns true while the media query matches. Falls back to false when matchMedia is unavailable.
 * onBeforeChange runs before React re-renders for the new value, so a caller can note what had focus.
 */
export function useMediaQuery(query: string, onBeforeChange?: (nextMatches: boolean) => void): boolean {
  const [matches, setMatches] = useState(() => matchesQuery(query));
  const matchesRef = useRef(matches);
  const callbackRef = useRef(onBeforeChange);

  useEffect(() => {
    callbackRef.current = onBeforeChange;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia(query);
    const update = () => {
      const next = media.matches;
      if (next === matchesRef.current) return;
      callbackRef.current?.(next);
      matchesRef.current = next;
      setMatches(next);
    };
    update();
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', update);
      return () => media.removeEventListener('change', update);
    }
    media.addListener(update);
    return () => media.removeListener(update);
  }, [query]);

  return matches;
}
