import { describe, expect, it } from 'vitest';
import { smileNote, skewNote, priceNote } from './analyticsNotes';
import { atMoneyVolatility, impliedMove, sidesAt, skewByDistance } from './smile';

const option = (strike: number, type: 'put' | 'call', iv: number, mid_price = 1, spot = 100) => ({ strike, type, iv, mid_price, moneyness: strike / spot - 1 });

describe('volatility at the price', () => {
  it('sits between the nearest put and call, weighted by distance', () => {
    // A quarter of the way from the put at 99.75 to the call at 100.75.
    expect(atMoneyVolatility([option(99.75, 'put', 0.2), option(100.75, 'call', 0.16)])).toBeCloseTo(19);
  });
  it('uses a strike that is exactly there', () => {
    expect(atMoneyVolatility([option(100, 'put', 0.2), option(100, 'call', 0.2), option(101, 'call', 0.3)])).toBeCloseTo(20);
  });
  it('is missing with one side, or when the nearest strikes are far away', () => {
    expect(atMoneyVolatility([option(99.5, 'put', 0.2)])).toBeNull();
    expect(atMoneyVolatility([option(97, 'put', 0.2), option(100.5, 'call', 0.2)])).toBeNull();
  });
});

describe('implied move', () => {
  const chain = [option(730, 'call', 0.15, 2.11, 731.4), option(730, 'put', 0.15, 0.35, 731.4), option(731, 'call', 0.15, 1.35, 731.4), option(731, 'put', 0.15, 0.61, 731.4), option(732, 'call', 0.14, 0.79, 731.4)];
  it('is the cost of the call and put at the nearest strike that has both', () => {
    expect(impliedMove(chain, 731.4)).toEqual({ strike: 731, cost: expect.closeTo(1.96), percent: expect.closeTo((1.96 / 731.4) * 100) });
  });
  it('takes a strike exactly half a percent away on either side', () => {
    for (const strike of [99.5, 100.5]) expect(impliedMove([option(strike, 'call', 0.2), option(strike, 'put', 0.2)], 100)?.strike).toBe(strike);
  });
  it('is missing without a priced pair near the price', () => {
    expect(impliedMove(chain.filter((item) => item.type === 'call'), 731.4)).toBeNull();
    expect(impliedMove(chain, 740)).toBeNull();
    expect(impliedMove(chain, 0)).toBeNull();
    expect(impliedMove([option(100, 'call', 0.2, 0), option(100, 'put', 0.2, 1)], 100)).toBeNull();
  });
});

describe('put minus call', () => {
  const chain = [option(98, 'put', 0.3), option(99, 'put', 0.24), option(101, 'call', 0.2), option(103, 'call', 0.28)];
  it('compares equal distances and reads between strikes', () => {
    expect(sidesAt(chain, 0.01)).toEqual({ put: expect.closeTo(24), call: expect.closeTo(20), skew: expect.closeTo(4) });
    expect(sidesAt(chain, 0.02).skew).toBeCloseTo(30 - 24);
  });
  it('leaves out a side no strike reaches', () => {
    expect(sidesAt(chain, 0.025)).toEqual({ put: null, call: expect.closeTo(26), skew: null });
  });
  it('turns at the strikes of both sides, and names the one each distance came from', () => {
    const rows = skewByDistance([option(97, 'put', 0.3), option(98, 'put', 0.2), option(99, 'put', 0.2), option(101, 'call', 0.2), option(103, 'call', 0.2)]);
    expect(rows.map((row) => row.moneyness.toFixed(2))).toEqual(['0.01', '-0.02', '0.03']);
    expect(rows.map((row) => row.skew.toFixed(1))).toEqual(['0.0', '0.0', '10.0']);
  });
});

describe('what each chart says', () => {
  const chain = [option(99, 'put', 0.24), option(99.9, 'put', 0.15), option(100.1, 'call', 0.15), option(101, 'call', 0.2)];
  it('puts the smile and the skew in a sentence', () => {
    expect(smileNote(chain)).toBe('15.0% at the price, 24.0% for a 1% fall, 20.0% for a 1% rise.');
    expect(skewNote(chain)).toBe('Falls cost 4.0 points more than rises at 1%, the widest gap.');
    expect(skewNote(chain.map((item) => ({ ...item, type: item.type === 'put' ? 'call' : 'put', moneyness: -item.moneyness })))).toBe('Rises cost 4.0 points more than falls at 1%, the widest gap.');
  });
  it('says which side is missing instead of guessing it', () => {
    expect(smileNote(chain.filter((item) => item.type === 'call'))).toContain('falls cannot be read');
    expect(smileNote(chain.filter((item) => item.type === 'put'))).toContain('rises cannot be read');
    expect(smileNote([])).toBeNull();
    expect(skewNote(chain.slice(0, 2))).toBeNull();
  });

  const bar = (close: number, bands: [number, number, number] | null = null) => ({ timestamp: '', close, atr: null, rsi: null, bb_lower: bands?.[0] ?? null, bb_mid: bands?.[1] ?? null, bb_upper: bands?.[2] ?? null });
  it.each([
    [[bar(100), bar(110, [90, 100, 120])], 'Up 10.00% over 3 months. The last close is above its 20-bar average and inside the bands.'],
    [[bar(100), bar(95, [90, 100, 120])], 'Down 5.00% over 3 months. The last close is below its 20-bar average and inside the bands.'],
    [[bar(100), bar(130, [90, 100, 120])], 'Up 30.00% over 3 months. The last close is above the upper Bollinger band.'],
    [[bar(100), bar(80, [90, 100, 120])], 'Down 20.00% over 3 months. The last close is under the lower Bollinger band.'],
    [[bar(100), bar(100)], 'Unchanged over 3 months.'],
  ])('reads the price history %#', (bars, note) => { expect(priceNote(bars, '3mo')).toBe(note); });
  it('needs more than one bar', () => { expect(priceNote([bar(100)], '3mo')).toBeNull(); });
});
