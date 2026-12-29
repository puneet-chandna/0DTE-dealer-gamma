import { describe, expect, it } from 'vitest';
import type { GEXSnapshot, VectorBTBacktestResult } from '@/types';
import { levelsInside, neverReached } from './backtestLevels';
import { readSnapshot } from './reading';
import { pointTicks, skewByDistance, smile } from './smile';

const snapshot = (change: Partial<GEXSnapshot>): GEXSnapshot => ({
  timestamp: '2026-12-29T17:00:00Z', spot_price: 7360, net_gex: 2e9, total_call_gex: 3e9, total_put_gex: -1e9,
  zero_gamma_level: 7340, dominant_strike: 7380, gex_by_strike: {}, metrics: { zero_gamma_crossing_found: true }, ...change,
});

describe('the plain reading', () => {
  it('says which side of zero gamma price is on and what the hedging would do', () => {
    expect(readSnapshot(snapshot({}))).toEqual({ lead: '20.00 points above zero gamma.', detail: expect.stringContaining('leans against moves') });
    expect(readSnapshot(snapshot({ zero_gamma_level: 7380, net_gex: -2e9 }))).toEqual({ lead: '20.00 points below zero gamma.', detail: expect.stringContaining('in the direction of moves') });
  });

  it('refuses to call a side when price is on top of the level', () => {
    expect(readSnapshot(snapshot({ zero_gamma_level: 7358 }))!.detail).toContain('too close to call');
  });

  it('never quotes a level the model did not find', () => {
    const reading = readSnapshot(snapshot({ metrics: { zero_gamma_crossing_found: false } }))!;
    expect(reading.lead).toBe('Net gamma is positive.');
    expect(reading.detail).not.toContain('7340');
  });

  it('stays silent without a usable capture', () => {
    expect(readSnapshot(null)).toBeNull();
    expect(readSnapshot(snapshot({ spot_price: Number.NaN }))).toBeNull();
  });
});

describe('volatility smile', () => {
  const option = (strike: number, type: string, iv: number) => ({ strike, type, iv, mid_price: 1, moneyness: strike / 100 - 1 });

  it('ignores the in-the-money side, where a zero usually means a bad quote', () => {
    const { puts, calls } = smile([option(95, 'put', 0.3), option(95, 'call', 0), option(105, 'call', 0.2), option(105, 'put', 0.00001)]);
    expect([puts.length, calls.length]).toEqual([1, 1]);
  });

  it('reads the put at the same distance when no strike sits exactly there', () => {
    const [row] = skewByDistance([option(96, 'put', 0.3), option(98, 'put', 0.2), option(103, 'call', 0.15)]);
    expect(row.distance).toBeCloseTo(0.03);
    expect(row.skew).toBeCloseTo(10);
  });

  it('does not guess beyond the furthest put', () => {
    expect(skewByDistance([option(98, 'put', 0.2), option(105, 'call', 0.15)])).toEqual([]);
  });

  it.each([
    [[-0.4, 1.1], [-0.5, 0, 0.5, 1, 1.5], 1],
    [[2, 5.5], [0, 1, 2, 3, 4, 5, 6], 0],
    [[0, 0], [0, 0.1], 1],
  ])('labels the axis for %j with distinct steps through zero', (values, ticks, decimals) => {
    expect(pointTicks(values)).toEqual({ ticks, decimals });
  });
});

describe('backtest levels', () => {
  const result = (change: Partial<VectorBTBacktestResult>) => ({ total_trades: 0, net_gex_low: 1e9, net_gex_high: 5e9, ...change }) as VectorBTBacktestResult;

  it('explains only runs that bought nothing because the level was never reached', () => {
    expect(neverReached(result({}), -1e9)).toEqual({ low: 1e9, high: 5e9 });
    expect(neverReached(result({ total_trades: 2 }), -1e9)).toBeNull();
    expect(neverReached(result({ net_gex_low: -2e9 }), -1e9)).toBeNull();
    expect(neverReached(result({ net_gex_low: undefined }), -1e9)).toBeNull();
  });

  it('suggests levels inside the range, and nothing when net GEX barely moved', () => {
    expect(levelsInside(1e9, 5e9)).toEqual({ entry_threshold: 2e9, exit_threshold: 4e9 });
    expect(levelsInside(1e9, 1e9 + 1e6)).toBeNull();
  });
});
