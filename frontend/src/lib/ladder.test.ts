import { describe, expect, it } from 'vitest';
import { cleanStrikes, easternMinutes, formatClock, joinPricePath, sessionDomain, splitAtGaps, strikesNearSpot } from './ladder';

const at = (minutes: number, value = 1) => ({ minutes, value });

describe('session clock', () => {
  it('reads New York time on both sides of a clock change', () => {
    expect(easternMinutes(Date.parse('2026-03-06T14:30:00Z'))).toBe(570);
    expect(easternMinutes(Date.parse('2026-03-09T13:30:00Z'))).toBe(570);
    expect(easternMinutes(Number.NaN)).toBeNull();
    expect(formatClock(965.9)).toBe('16:05');
  });

  it('stretches past the regular session only for nearby data', () => {
    expect(sessionDomain([at(600)])).toEqual([570, 960]);
    expect(sessionDomain([at(540), at(965)])).toEqual([540, 965]);
    expect(sessionDomain([at(60)])).toEqual([570, 960]);
  });
});

describe('lines and gaps', () => {
  it('sorts points and breaks only when the silence is longer than five minutes', () => {
    expect(splitAtGaps([at(616), at(600), at(605)]).map((part) => part.map((point) => point.minutes))).toEqual([[600, 605], [616]]);
  });

  it('puts market bars before the first capture and never overlaps them', () => {
    const path = joinPricePath([at(575, 735), at(580, 736), at(620, 737)], [at(600, 7362)], 7362, 10);
    expect(path).toEqual([at(575, 7350), at(580, 7360), at(600, 7362)]);
  });

  it('ignores bars on another price scale', () => {
    expect(joinPricePath([at(575, 735)], [at(600, 5950)], 5950, 10)).toEqual([at(600, 5950)]);
  });
});

describe('strikes', () => {
  it('drops unusable rows and keeps the ones closest to spot', () => {
    const rows = [120, 80, 100, 90, 110].map((strike) => ({ strike, gex: 1 }));
    const sorted = cleanStrikes([...rows, { strike: 95, gex: Number.NaN }]);
    expect(sorted.map((row) => row.strike)).toEqual([80, 90, 100, 110, 120]);
    expect(strikesNearSpot(sorted, 108, 3).map((row) => row.strike)).toEqual([100, 110, 120]);
  });
});
