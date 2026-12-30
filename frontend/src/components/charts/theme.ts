/** Drawing helpers shared by the analytics and backtest charts, so they all read the same way. */
import { clearSpot, type Point, type Scale } from '@/lib/plot';

/** Colours that only the charts use. Everything else comes from globals.css. */
export const BAND = 'var(--band)';

export interface Mark { value: number; text: string }

/** Drops axis labels that would sit under something else, such as the tag on the last price. */
export const clearOf = (marks: Mark[], y: Scale, taken: number[], gap: number) => marks.filter((mark) => taken.every((other) => Math.abs(y(mark.value) - other) >= gap));

/** Where to write a label so that the line does not run through it. Tries each baseline at the right end, the left end, then the middle. */
export function placeLabel(text: string, points: readonly Point[], [left, right]: readonly [number, number], baselines: readonly [number, ...number[]], rem: number): { x: number; y: number } {
  const width = text.length * rem * 0.42;
  const spots = [right - width, left, (left + right - width) / 2].flatMap((x) => baselines.map((y) => ({ x, y, left: x, right: x + width, top: y - rem * 0.85, bottom: y + rem * 0.25 })));
  const { x, y } = clearSpot(points, spots as [typeof spots[0], ...typeof spots]);
  return { x, y };
}

const inNewYork = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', ...options });
const day = inNewYork({});
const dayAndYear = inNewYork({ year: 'numeric' });
const dayAndTime = inNewYork({ hour: 'numeric', minute: '2-digit' });

/** Daily and longer bars are named by date, the year only where there is room. Shorter ones need the time. */
export function barNames(times: number[]): { full: (time: number) => string; short: (time: number) => string } {
  let closest = Infinity;
  for (let index = 1; index < times.length; index += 1) closest = Math.min(closest, times[index] - times[index - 1]);
  const timed = closest < 20 * 3_600_000;
  return { full: (timed ? dayAndTime : dayAndYear).format, short: (timed ? dayAndTime : day).format };
}

/** Which labels to write along an axis: every one, or every second, third and so on, and none under something else. */
export function roomFor(places: number[], gap: number, taken: number[] = []): number[] {
  let closest = Infinity;
  for (let index = 1; index < places.length; index += 1) closest = Math.min(closest, places[index] - places[index - 1]);
  const every = Number.isFinite(closest) ? Math.max(1, Math.ceil(gap / Math.max(closest, 0.1))) : 1;
  return places.flatMap((place, index) => (index % every === 0 && taken.every((other) => Math.abs(other - place) >= gap) ? [index] : []));
}
