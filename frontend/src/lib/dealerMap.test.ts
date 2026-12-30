import { describe, expect, it } from 'vitest';
import { NOW, OPEN, dealerMap } from '@/test/flow';
import {
  bracket, dollars, expectedMove, fieldColour, fieldPixels, fullColour, gammaAt, hedgeAt, hedgeProfile, readAhead, readMap, readNow, readPast, trialMove, viewFor, zeroLine,
} from './dealerMap';

const HOUR = 3_600_000;
const field = readMap(dealerMap());

describe('reading the dealer map', () => {
  it('finds the place between two entries, and stays inside the list', () => {
    expect(bracket([10, 20, 40], 30)).toEqual([1, 0.5]);
    expect(bracket([10, 20, 40], 5)).toEqual([0, 0]);
    expect(bracket([10, 20, 40], 99)).toEqual([1, 1]);
    expect(bracket([10], 10)).toEqual([0, 0]);
  });

  it('reads between the prices and times that were worked out', () => {
    expect(gammaAt(field, NOW, 7305)).toBeCloseTo(-75);
    expect(hedgeAt(field, NOW + HOUR / 4, 7315)).toBeCloseTo(140);
    expect(hedgeAt(field, NOW, 9999)).toBeCloseTo(1000);
  });

  it('follows the zero gamma line through the whole day', () => {
    const line = zeroLine(field);
    expect(line).toHaveLength(14);
    expect(line.every(([, price]) => Math.abs(price - 7320) < 1e-6)).toBe(true);
    expect(line.map(([time]) => time)).toEqual(field.times);
  });

  it('ends the zero gamma line where it jumps, instead of joining two different lines', () => {
    const gamma = dealerMap().gamma.map((row, index) => (index === 9 ? row.map((_, at) => (field.prices[at] - 7250) * 5) : row));
    expect(zeroLine(readMap(dealerMap({ gamma }))).at(-1)![0]).toBe(field.times[8]);
    expect(zeroLine(readMap(dealerMap({ gamma: gamma.map((row) => row.map(() => 5)) })))).toEqual([]);
  });

  it('gives the rest of the session at least half of the width', () => {
    const [from, to] = viewFor(field, false);
    expect(to).toBe(field.closes);
    expect((field.closes - NOW) / (to - from)).toBeGreaterThan(0.5);
    expect(viewFor(field, true)).toEqual([OPEN, field.closes]);
  });

  it('expects price to go further the more time there is, and nowhere at once', () => {
    expect(expectedMove(field, NOW)).toBe(0);
    // 7300 × 16% × √(3.5 hours ÷ a year)
    expect(expectedMove(field, field.closes)).toBeCloseTo(23.34, 1);
  });
});

describe('what dealers would trade', () => {
  it('changes colour at the price when hedging pushes both ways along', () => {
    const profile = hedgeProfile(field, NOW);
    expect(profile.map(({ pushes }) => pushes)).toEqual([true]);
    expect(profile[0].trades[0]).toEqual({ price: 7200, amount: -1000 });
  });

  it('cuts the profile where the trades turn from pushing to leaning against', () => {
    // An hour on, $40M is sold already, so a small rise would still be sold into.
    const profile = hedgeProfile(field, NOW + HOUR);
    expect(profile.map(({ pushes }) => pushes)).toEqual([true, false, true]);
    expect(profile[1].trades[0].price).toBe(7300);
    expect(profile[1].trades.at(-1)!.price).toBeCloseTo(7304);
  });
});

describe('the map in words', () => {
  it('says what hedging does here and what a move either way would make dealers do', () => {
    expect(readNow(field)).toEqual({
      lead: 'Dealers push moves along at this price.',
      detail: 'If SPX fell 20 points now, they would sell about $200M. If it rose 20, they would buy about $200M.',
    });
    const above = readMap(dealerMap({ spot_price: 7350 }));
    expect(readNow(above).lead).toBe('Dealers absorb moves at this price.');
    expect(readNow(readMap(dealerMap({ spot_price: 7320 }))).lead).toBe('Hedging is close to neutral at this price.');
  });

  it('does not call an old capture now', () => {
    expect(readNow(field, true).lead).toBe('This was the last capture of the session, from 12:30 PM.');
    expect(readNow(readMap(dealerMap({ now: dealerMap().closes_at })), true).lead).toBe('This session is over.');
  });

  it('calls the session over at the close, or once it has closed after its last capture', () => {
    const late = dealerMap({ now: new Date(field.closes - 2 * 60_000).toISOString() });
    expect(readMap(late).over).toBe(false);
    expect(readNow(readMap(late)).lead).toMatch(/at this price/);
    expect(readMap(late, true).over).toBe(true);
    expect(readMap(dealerMap({ now: dealerMap().closes_at })).over).toBe(true);
  });

  it('reads a point ahead, and says which way the trades lean', () => {
    expect(readAhead(field, NOW, 7280)).toEqual({ lead: '7,280 now:', detail: 'dealers would sell about $200M. That pushes the move along.' });
    expect(readAhead(field, NOW + HOUR, 7302)).toEqual({ lead: '7,302 by 1:30 PM:', detail: 'dealers would have sold about $20M. That is mostly from time passing.' });
    expect(readAhead(field, NOW, 7302).detail).toBe('dealers would buy about $20M. That pushes the move along.');
    expect(readAhead(field, NOW + 3 * HOUR, 7306).detail).toBe('dealers would have sold about $60M. That leans against the move.');
    expect(readAhead(field, NOW, 7300).detail).toMatch(/next to nothing/);
  });

  it('reads a point that has passed', () => {
    expect(readPast(field, NOW - HOUR, 7290)).toEqual({ lead: '11:30 AM:', detail: 'SPX was at 7,290, where hedging pushed moves along.' });
  });

  it('writes dollars without a sign and tries a move that suits the price', () => {
    expect(dollars(-1240)).toBe('$1.24B');
    expect([7300, 730, 210].map(trialMove)).toEqual([20, 2, 0.5]);
  });
});

describe('the map in colour', () => {
  const brightness = (colour: readonly number[]) => colour.reduce((sum, part) => sum + part, 0);

  it('gets brighter with size on both sides, orange for pushing and blue for absorbing', () => {
    for (const side of [-1, 1]) {
      const steps = [0, 0.1, 0.4, 1].map((size) => brightness(fieldColour(side * size)));
      expect([...steps].sort((a, b) => a - b)).toEqual(steps);
    }
    const [red, , blue] = fieldColour(-0.5);
    expect(red).toBeGreaterThan(blue);
    expect(fieldColour(0.5)[2]).toBeGreaterThan(fieldColour(0.5)[0]);
    expect(fieldColour(7)).toEqual(fieldColour(1));
  });

  it('paints every pixel, the highest price on top and the past darker', () => {
    const [width, height] = [40, 20];
    const pixels = fieldPixels(field, [OPEN, field.closes], width, height);
    const at = (x: number, y: number) => [...pixels.slice((y * width + x) * 4, (y * width + x) * 4 + 4)];
    expect(pixels).toHaveLength(width * height * 4);
    expect(at(39, 0)[2]).toBeGreaterThan(at(39, 0)[0]);
    expect(at(39, 19)[0]).toBeGreaterThan(at(39, 19)[2]);
    expect(brightness(at(0, 19))).toBeLessThan(brightness(at(39, 19)));
    expect(at(20, 10)[3]).toBe(255);
  });

  it('keeps a map without any gamma dark instead of dividing by zero', () => {
    const empty = readMap(dealerMap({ gamma: dealerMap().gamma.map((row) => row.map(() => 0)) }));
    expect(fullColour(empty, [OPEN, empty.closes])).toBe(1);
    expect([...fieldPixels(empty, [OPEN, empty.closes], 2, 2)].slice(0, 3)).toEqual([23, 23, 22]);
  });
});
