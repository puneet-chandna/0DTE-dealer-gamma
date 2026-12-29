'use client';

import { useCallback, useSyncExternalStore } from 'react';

/** Matches the widest layout step in globals.css. */
/** Room for all four dealer flow models at once, two by two. */
export const ROOMY_SCREEN = '(min-width: 1600px)';
export const WIDE_SCREEN = '(min-width: 2400px)';

export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback((notify: () => void) => {
    const media = window.matchMedia?.(query);
    media?.addEventListener('change', notify);
    return () => media?.removeEventListener('change', notify);
  }, [query]);
  return useSyncExternalStore(subscribe, () => window.matchMedia?.(query)?.matches ?? false, () => false);
}
