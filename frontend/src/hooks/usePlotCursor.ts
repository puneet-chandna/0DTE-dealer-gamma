'use client';

import type { KeyboardEvent, PointerEvent } from 'react';
import { clamp } from '@/lib/plot';

const JUMP = 10;

interface PlotCursor {
  /** How many positions the cursor can stand on. */
  count: number;
  /** Where it stands, or null when nobody is pointing. */
  index: number | null;
  onIndex: (index: number | null) => void;
  /** The position nearest to a distance in pixels from the left edge. */
  indexAt: (x: number) => number;
  label: string;
  /** What a screen reader says at a position. */
  describe: (index: number) => string;
}

/** Makes a plot readable by pointer, touch and arrow keys. It is a slider over its own points. */
export function usePlotCursor({ count, index, onIndex, indexAt, label, describe }: PlotCursor) {
  const last = count - 1;
  const current = index ?? last;
  const follow = (event: PointerEvent<HTMLElement>) => onIndex(clamp(indexAt(event.clientX - event.currentTarget.getBoundingClientRect().left), 0, last));
  const onKeyDown = (event: KeyboardEvent) => {
    const step = event.shiftKey ? JUMP : 1;
    const to: Record<string, number> = { ArrowLeft: current - step, ArrowRight: current + step, PageDown: current - JUMP, PageUp: current + JUMP, Home: 0, End: last };
    if (event.key === 'Escape') onIndex(null);
    else if (event.key in to) onIndex(clamp(to[event.key], 0, last));
    else return;
    event.preventDefault();
  };
  return {
    role: 'slider' as const, tabIndex: 0, 'aria-label': label,
    'aria-valuemin': 1, 'aria-valuemax': count, 'aria-valuenow': current + 1, 'aria-valuetext': describe(current),
    onPointerMove: follow, onPointerDown: follow, onPointerLeave: () => onIndex(null), onBlur: () => onIndex(null), onKeyDown,
  };
}
