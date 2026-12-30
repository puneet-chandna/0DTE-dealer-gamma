'use client';

import { useEffect, useRef } from 'react';

/** Two quick pushes and a rest, the way a heart beats. */
const BEAT: Keyframe[] = [
  { transform: 'scale(1)', easing: 'ease-out' },
  { transform: 'scale(1.13)', offset: 0.16, easing: 'ease-in-out' },
  { transform: 'scale(0.985)', offset: 0.34, easing: 'ease-out' },
  { transform: 'scale(1.06)', offset: 0.5, easing: 'ease-in-out' },
  { transform: 'scale(1)' },
];
const BEAT_MS = 620;

/** The colour class for a written number, read from its sign so that the two can't disagree. */
export function signClass(text: string): string {
  return /^[−-]/.test(text) ? 'minus' : text.startsWith('+') ? 'plus' : '';
}

/** A number in its sign's colour. It beats once when what it says changes. */
export function Figure({ children, className = '' }: { children: string; className?: string }) {
  const node = useRef<HTMLSpanElement>(null);
  const said = useRef(children);
  useEffect(() => {
    const before = said.current;
    said.current = children;
    // Filling in for a dash is not a change in the market.
    if (before === children || before === '—' || children === '—') return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const beat = node.current?.animate?.(BEAT, BEAT_MS);
    return () => beat?.cancel();
  }, [children]);
  return <span ref={node} className={`figure ${signClass(children)} ${className}`.trim()}>{children}</span>;
}
