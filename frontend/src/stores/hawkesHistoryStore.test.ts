import { beforeEach, describe, expect, it } from 'vitest';
import { useHawkesHistory } from './hawkesHistoryStore';
import type { GEXSnapshot, HawkesState } from '@/types';

const capture = (second: number, hawkes: Partial<HawkesState> | null = {}) => ({
  timestamp: new Date(Date.UTC(2026, 11, 30, 17, 0, second)).toISOString(),
  advanced_analytics: { charm_vanna: null, smoothed_net_gex: null, hawkes: hawkes && { call_intensity: 0.2, put_intensity: 0.6, net_toxicity: -0.4, squeeze_score: 0.8, baseline_ready: true, ...hawkes } },
} as unknown as GEXSnapshot);
const points = (source = 'live:yfinance') => useHawkesHistory.getState().bySource[source] ?? [];
const record = (snapshot: GEXSnapshot | null, source = 'live:yfinance') => useHawkesHistory.getState().record(source, snapshot);

describe('Hawkes history', () => {
  beforeEach(() => useHawkesHistory.setState({ bySource: {} }));

  it('adds each capture once and keeps its first answer', () => {
    record(capture(0));
    record(capture(0, { call_intensity: 0.1 }));
    record(capture(30));
    record(capture(10));
    expect(points().map(({ calls, squeeze }) => [calls, squeeze])).toEqual([[0.2, 80], [0.2, 80]]);
  });

  it('keeps every source apart', () => {
    record(capture(0));
    record(capture(5), 'demo:yfinance');
    expect([points().length, points('demo:yfinance').length]).toEqual([1, 1]);
  });

  it('starts again when the demo loops back to an earlier capture', () => {
    for (const second of [50, 10, 15]) record(capture(second), 'demo:yfinance');
    expect(points('demo:yfinance').map((point) => new Date(point.time).getUTCSeconds())).toEqual([10, 15]);
  });

  it('clears the demo as soon as it loops, even when that capture has no score yet', () => {
    record(capture(50), 'demo:yfinance');
    record(capture(10, { baseline_ready: false }), 'demo:yfinance');
    expect(points('demo:yfinance')).toEqual([]);
    record(capture(50));
    record(capture(10, { baseline_ready: false }));
    expect(points()).toHaveLength(1);
  });

  it('leaves out captures with no usable score', () => {
    record(null);
    record(capture(0, null));
    record(capture(1, { baseline_ready: false }));
    record(capture(1, { baseline_ready: undefined }));
    record(capture(2, { put_intensity: Number.NaN }));
    expect(points()).toEqual([]);
    record(capture(3, { squeeze_score: Number.NaN }));
    expect(points()[0].squeeze).toBe(0);
  });

  it('forgets the oldest captures rather than growing all day', () => {
    for (let second = 0; second < 400; second += 1) record(capture(second));
    expect(points()).toHaveLength(360);
    expect(points()[0].time).toBe(Date.parse(capture(40).timestamp));
  });
});
