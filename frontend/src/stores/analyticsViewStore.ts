import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export interface Layers { bands: boolean; moves: boolean; rsi: boolean; atr: boolean }

/** Which parts of the price history are drawn. Remembered, because people settle on what they read. */
export const useAnalyticsView = create<{ layers: Layers; toggle: (layer: keyof Layers) => void }>()(persist(
  (set) => ({
    layers: { bands: true, moves: true, rsi: true, atr: true },
    toggle: (layer) => set(({ layers }) => ({ layers: { ...layers, [layer]: !layers[layer] } })),
  }),
  {
    name: 'rehedge-analytics-view',
    partialize: ({ layers }) => ({ layers }),
    merge: (saved, current) => ({ ...current, layers: { ...current.layers, ...(saved as { layers?: Partial<Layers> } | undefined)?.layers } }),
  },
));
