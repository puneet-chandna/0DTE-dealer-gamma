'use client';

import { useSyncExternalStore } from 'react';

const subscribe = () => () => {};

/** The keys that open the command menu, as this computer's keyboard labels them. */
export function useMenuKey(): string {
  return useSyncExternalStore(subscribe, () => navigator.platform.startsWith('Mac') ? '⌘ K' : 'Ctrl K', () => 'Ctrl K');
}
