import { describe, expect, it } from 'vitest';
import { atrShare, bandPosition, belowPeak, changeOver, largestMoves, realisedVolatility, signed } from './priceStats';

describe('change over a period', () => {
  it('compares the last close with the first', () => {
    expect(changeOver([760, 700, 722])).toEqual({ percent: expect.closeTo(-5, 6), from: 760 });
  });
  it('needs two real prices', () => {
    expect(changeOver([760])).toBeNull();
    expect(changeOver([0, 760])).toBeNull();
    expect(changeOver([])).toBeNull();
  });
});

describe('realised volatility', () => {
  it('is the yearly spread of daily moves', () => {
    // Moves of +1% and −1% in turn: the mean is 0, so the sample variance is 20 × 0.01² / 19.
    const closes = Array.from({ length: 21 }, (_, day) => 100 * Math.exp(day % 2 ? 0.01 : 0));
    expect(realisedVolatility(closes)).toBeCloseTo(Math.sqrt((20 / 19) * 0.01 ** 2 * 252) * 100, 8);
  });
  it('is zero for a price that never moves or always moves the same', () => {
    expect(realisedVolatility(Array(21).fill(50))).toBe(0);
    expect(realisedVolatility(Array.from({ length: 21 }, (_, day) => 50 * 1.01 ** day))).toBeCloseTo(0, 8);
  });
  it('reads only the last 20 moves', () => {
    expect(realisedVolatility([1, 900, ...Array(21).fill(50)])).toBe(0);
  });
  it('is missing without 21 usable closes', () => {
    expect(realisedVolatility(Array(20).fill(50))).toBeNull();
    expect(realisedVolatility([...Array(20).fill(50), Number.NaN])).toBeNull();
  });
});

describe('place in the bands', () => {
  const bands = { bb_lower: 688, bb_upper: 754 };
  it.each([[688, 0], [721, 50], [754, 100], [787, 150], [655, -50]])('puts %d at %d%%', (close, place) => {
    expect(bandPosition({ close, ...bands })).toBeCloseTo(place);
  });
  it('is missing before the bands start, or when they have no width', () => {
    expect(bandPosition({ close: 700, bb_lower: null, bb_upper: null })).toBeNull();
    expect(bandPosition({ close: 700, bb_lower: 700, bb_upper: 700 })).toBeNull();
  });
});

it('gives ATR as a share of the price', () => {
  expect(atrShare({ close: 700, atr: 10.5 })).toBeCloseTo(1.5);
  expect(atrShare({ close: 700, atr: null })).toBeNull();
});

it('measures every value from the highest one before it', () => {
  expect(belowPeak([100, 110, 99, 121, 121]).map((value) => Number(value.toFixed(6)))).toEqual([0, 0, -10, 0, 0]);
});

it('finds the largest rise and fall, or none when price only went one way', () => {
  expect(largestMoves([100, 110, 99, 100])).toEqual({ rise: { index: 1, percent: expect.closeTo(10) }, fall: { index: 2, percent: expect.closeTo(-10) } });
  expect(largestMoves([100, 101]).fall).toBeNull();
});

it.each([[1.234, 2, '+1.23'], [-1.2, 1, '−1.2'], [-0.001, 2, '0.00'], [0, 1, '0.0']])('writes %d with its sign, unless it rounds to nothing', (value, decimals, text) => {
  expect(signed(value, decimals)).toBe(text);
});
