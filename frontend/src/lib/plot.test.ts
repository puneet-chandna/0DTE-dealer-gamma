import { describe, expect, it } from 'vitest';
import { area, clearSpot, crosses, line, roundTicks, runs, timeTicks } from './plot';

const HOUR = 3_600_000;
/** Bars at the given New York times, all in winter unless an offset says otherwise. */
const at = (...stamps: string[]) => stamps.map((stamp) => Date.parse(stamp.length > 16 ? stamp : `${stamp}:00-05:00`));
const labels = (times: number[], spacing: number, gap = 80) => timeTicks(times, (index) => index * spacing, gap).map((tick) => tick.text);

describe('round axis values', () => {
  it.each([
    [684, 787, 6, [700, 720, 740, 760, 780], 0],
    [0, 0.42, 4, [0, 0.2, 0.4], 1],
    [-4.4, 4.7, 6, [-4, -2, 0, 2, 4], 0],
    [100, 100, 4, [100], 2],
  ])('marks %d to %d', (low, high, about, ticks, decimals) => {
    expect(roundTicks(low, high, about)).toEqual({ ticks, decimals });
  });
});

describe('lines', () => {
  it('never bridges a missing value', () => {
    expect(runs([1, 2, null, 4], (value) => value !== null)).toEqual([{ start: 0, items: [1, 2] }, { start: 3, items: [4] }]);
  });
  it('closes a shape on a level or on a second line', () => {
    expect(line([[0, 1], [10, 2]])).toBe('M0.0,1.0L10.0,2.0');
    expect(area([[0, 1], [10, 2]], 5)).toBe('M0.0,1.0L10.0,2.0L10.0,5.0L0.0,5.0Z');
    expect(area([[0, 1], [10, 2]], [[0, 8], [10, 9]])).toBe('M0.0,1.0L10.0,2.0L10.0,9.0L0.0,8.0Z');
  });
});

describe('time labels', () => {
  it('names the start of each day for hourly bars', () => {
    const bars = ['2026-12-28', '2026-12-29', '2026-12-30'].flatMap((day) => [9, 10, 11, 12, 13, 14, 15].map((hour) => `${day}T${String(hour).padStart(2, '0')}:30`));
    expect(labels(at(...bars), 40)).toEqual(['Dec 28', 'Dec 29', 'Dec 30']);
  });

  it('names Mondays for a few months of days, and every second one when they are close', () => {
    const days = Array.from({ length: 60 }, (_, index) => Date.parse('2026-10-01T00:00:00-04:00') + index * 24 * HOUR).filter((time) => ![0, 6].includes(new Date(time).getUTCDay()));
    expect(labels(days, 20)[0]).toBe('Oct 5');
    expect(labels(days, 20)).toHaveLength(8);
    expect(labels(days, 12, 100)).toEqual(['Oct 5', 'Oct 19', 'Nov 2', 'Nov 16']);
  });

  it('names months over a year and gives January the year', () => {
    const weeks = Array.from({ length: 30 }, (_, index) => Date.parse('2026-10-05T00:00:00-04:00') + index * 7 * 24 * HOUR);
    expect(labels(weeks, 25)).toEqual(['Nov', 'Dec', '2027', 'Feb', 'Mar', 'Apr']);
  });

  it('uses only the time inside one session', () => {
    const minutes = Array.from({ length: 61 }, (_, index) => Date.parse('2026-03-09T13:30:00Z') + index * 60_000);
    expect(labels(minutes, 10)).toEqual(['9:30 AM', '9:45 AM', '10:00 AM', '10:15 AM', '10:30 AM']);
  });

  it('keeps New York time on both sides of a clock change', () => {
    expect(labels([Date.parse('2026-03-06T14:30:00Z'), Date.parse('2026-03-09T13:30:00Z')], 300)).toEqual(['Mar 6', 'Mar 9']);
  });

  it('never lets two labels touch, however little room there is', () => {
    const days = Array.from({ length: 250 }, (_, index) => Date.parse('2026-01-02T00:00:00-05:00') + index * 24 * HOUR);
    for (const spacing of [0.5, 1, 2, 4]) {
      const places = timeTicks(days, (index) => index * spacing, 70).map((tick) => tick.index * spacing);
      places.slice(1).forEach((place, index) => expect(place - places[index]).toBeGreaterThanOrEqual(70));
    }
  });

  it('has nothing to say about no bars', () => { expect(timeTicks([], () => 0, 80)).toEqual([]); });
});

describe('room for a label', () => {
  const box = { left: 40, right: 60, top: 10, bottom: 20 };

  it.each([
    ['passes under it', [[0, 30], [100, 30]], false],
    ['passes over it', [[0, 5], [100, 5]], false],
    ['runs through it', [[0, 15], [100, 15]], true],
    ['cuts it between two far points', [[0, 0], [100, 30]], true],
    ['stops before it', [[0, 15], [39, 15]], false],
    ['drops straight through it', [[50, 0], [50, 40]], true],
    ['drops straight down beside it', [[70, 0], [70, 40]], false],
  ] as const)('knows when a line %s', (_, points, expected) => { expect(crosses(points, box)).toBe(expected); });

  it('takes the first spot the line leaves alone, and the first of all when there is none', () => {
    const low = { ...box, top: 40, bottom: 50 };
    expect(clearSpot([[0, 15], [100, 15]], [box, low])).toBe(low);
    expect(clearSpot([[0, 5], [100, 5]], [box, low])).toBe(box);
    expect(clearSpot([[0, 15], [50, 45], [100, 15]], [low, box])).toBe(box);
    expect(clearSpot([[45, 0], [55, 60]], [box, low])).toBe(box);
  });
});
