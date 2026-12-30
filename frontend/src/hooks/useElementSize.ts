'use client';

import { useEffect, useState } from 'react';

export interface ElementSize { width: number; height: number; rem: number }

const rootFontSize = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 14;

/** Live size of an element plus the current root font size, for drawing in real pixels. */
export function useElementSize<T extends Element>(): [(node: T | null) => void, ElementSize] {
  const [node, setNode] = useState<T | null>(null);
  const [size, setSize] = useState<ElementSize>({ width: 0, height: 0, rem: 14 });

  useEffect(() => {
    if (!node || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize({ width, height, rem: rootFontSize() });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);

  return [setNode, size];
}
