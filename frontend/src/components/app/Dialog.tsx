'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { useOverlayStore } from '@/stores/overlayStore';

/** A native modal: the browser handles focus, Escape and the page behind it. */
export function Dialog({ name, label, children }: { name: 'menu' | 'help'; label: string; children: ReactNode }) {
  const { open, show } = useOverlayStore();
  const ref = useRef<HTMLDialogElement>(null);
  const isOpen = open === name;

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (isOpen && !dialog.open) dialog.showModal();
    else if (!isOpen && dialog.open) dialog.close();
  }, [isOpen]);

  const dismiss = () => { if (useOverlayStore.getState().open === name) show(null); };
  return <dialog ref={ref} className="overlay" aria-label={label} onClose={dismiss} onClick={(event) => { if (event.target === event.currentTarget) dismiss(); }}>
    {isOpen && children}
  </dialog>;
}
