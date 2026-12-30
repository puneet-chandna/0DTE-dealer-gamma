import { create } from 'zustand';
import { getAppDataMode } from '@/lib/appMode';
import type { GEXSnapshot } from '@/types';
import { useUIStore } from './uiStore';

/** What the Hawkes score said at one capture. Squeeze is out of 100. */
export interface HawkesPoint { time: number; calls: number; puts: number; squeeze: number }

/** About three hours at one capture every 30 seconds. */
const KEPT = 360;

/**
 * The server keeps only the latest score, so the app remembers them itself for as long as it is open.
 * Each source has its own list, so demo and live never share a chart.
 */
export const useHawkesHistory = create<{ bySource: Record<string, HawkesPoint[]>; record: (source: string, snapshot: GEXSnapshot | null) => void }>()((set) => ({
  bySource: {},
  record: (source, snapshot) => set((state) => {
    const hawkes = snapshot?.advanced_analytics?.hawkes;
    const time = Date.parse(snapshot?.timestamp ?? '');
    const seen = state.bySource[source] ?? [];
    const last = seen[seen.length - 1]?.time ?? -Infinity;
    // The demo plays saved captures in a loop. When it goes back to an earlier one, the chart starts again.
    const again = time < last && source.startsWith('demo');
    const kept = again ? [] : seen;
    if (!hawkes?.baseline_ready || ![time, hawkes.call_intensity, hawkes.put_intensity].every(Number.isFinite)) {
      return again ? { bySource: { ...state.bySource, [source]: kept } } : state;
    }
    // Asking twice for one capture gives a faded copy of the same score, so the first answer stands.
    if (time === last || (time < last && !again)) return state;
    const point = { time, calls: hawkes.call_intensity, puts: hawkes.put_intensity, squeeze: Number.isFinite(hawkes.squeeze_score) ? hawkes.squeeze_score * 100 : 0 };
    return { bySource: { ...state.bySource, [source]: [...kept, point].slice(-KEPT) } };
  }),
}));

/** The name of the list that belongs to the source chosen now. */
export function useHawkesSource(): string {
  const { demoModeEnabled, selectedProvider } = useUIStore();
  return `${getAppDataMode(demoModeEnabled)}:${selectedProvider}`;
}
