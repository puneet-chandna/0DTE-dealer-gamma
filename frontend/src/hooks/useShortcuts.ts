'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useRefresh } from '@/hooks/useRefresh';
import { PAGES } from '@/lib/navigation';
import { useOverlayStore } from '@/stores/overlayStore';
import { useUIStore } from '@/stores/uiStore';

const isTyping = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName));

/** Single keys for the things people do all day. They stay quiet while typing. */
export function useShortcuts() {
  const router = useRouter();
  const refresh = useRefresh();

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const { open, show } = useOverlayStore.getState();
      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && key === 'k') {
        event.preventDefault();
        show(open === 'menu' ? null : 'menu');
        return;
      }
      if (open || event.repeat || event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) return;
      const page = PAGES[Number(key) - 1];
      if (page) router.push(page.href);
      else if (key === 'r') refresh();
      else if (key === 'd') useUIStore.getState().toggleDemoMode();
      else if (key === 's') useUIStore.getState().toggleSidebar();
      else if (key === '?') show('help');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [refresh, router]);
}
