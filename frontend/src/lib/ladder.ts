/** Pure geometry and time helpers for the shared price scale on the dashboard. */

export interface StrikeExposure { strike: number; gex: number }
export interface TimedValue { minutes: number; value: number }

export const SESSION_OPEN = 9 * 60 + 30;
export const SESSION_CLOSE = 16 * 60;
/** A longer silence than this is a gap in the data, so the line must break. */
export const MAX_GAP_MINUTES = 5;

const easternClock = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23',
});

/** Minutes since midnight in New York, or null for an unusable timestamp. */
export function easternMinutes(time: number): number | null {
  if (!Number.isFinite(time)) return null;
  const parts = easternClock.formatToParts(time);
  const part = (type: string) => Number(parts.find((item) => item.type === type)?.value);
  return part('hour') * 60 + part('minute') + part('second') / 60;
}

export function formatClock(minutes: number): string {
  const total = Math.floor(minutes);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export function cleanStrikes(data: StrikeExposure[]): StrikeExposure[] {
  return data
    .filter((point) => Number.isFinite(point.strike) && Number.isFinite(point.gex))
    .sort((a, b) => a.strike - b.strike);
}

/** The strikes closest to spot. A taller window asks for more of them. */
export function strikesNearSpot<T extends { strike: number }>(sorted: T[], spot: number, count: number): T[] {
  if (sorted.length <= count) return sorted;
  let start = 0;
  let end = sorted.length;
  while (end - start > count) {
    if (Math.abs(sorted[start].strike - spot) > Math.abs(sorted[end - 1].strike - spot)) start += 1;
    else end -= 1;
  }
  return sorted.slice(start, end);
}

/** Smallest gap between neighbouring strikes, which sets how thick a bar may be. */
export function strikeStep(sorted: StrikeExposure[]): number {
  let step = Infinity;
  for (let index = 1; index < sorted.length; index += 1) {
    const gap = sorted[index].strike - sorted[index - 1].strike;
    if (gap > 0) step = Math.min(step, gap);
  }
  return Number.isFinite(step) ? step : 1;
}

/** Split a series wherever data is missing so no line is drawn across a gap. */
export function splitAtGaps(points: TimedValue[], maxGap = MAX_GAP_MINUTES): TimedValue[][] {
  const segments: TimedValue[][] = [];
  [...points].sort((a, b) => a.minutes - b.minutes).forEach((point) => {
    const segment = segments[segments.length - 1];
    if (segment && point.minutes - segment[segment.length - 1].minutes <= maxGap) segment.push(point);
    else segments.push([point]);
  });
  return segments;
}

/** The regular session, stretched a little when there is data just outside it. */
export function sessionDomain(points: TimedValue[]): [number, number] {
  const inRange = points.map((point) => point.minutes).filter((minutes) => minutes >= 7 * 60 && minutes <= 17 * 60);
  return [Math.min(SESSION_OPEN, ...inRange), Math.max(SESSION_CLOSE, ...inRange)];
}

/**
 * Join price bars from before the app was opened with the prices it captured.
 * Bars for another instrument scale (a demo price, say) are left out.
 */
export function joinPricePath(bars: TimedValue[], captures: TimedValue[], spot: number, ratio: number): TimedValue[] {
  const valid = (point: TimedValue) => Number.isFinite(point.minutes) && Number.isFinite(point.value) && point.value > 0;
  const own = captures.filter(valid);
  const scaled = bars.filter(valid).map((bar) => ({ minutes: bar.minutes, value: bar.value * ratio }));
  const latest = scaled[scaled.length - 1];
  const sameScale = latest !== undefined && spot > 0 && Math.abs(latest.value / spot - 1) < 0.03;
  if (!sameScale) return [...own].sort((a, b) => a.minutes - b.minutes);
  const firstOwn = Math.min(Infinity, ...own.map((point) => point.minutes));
  return [...scaled.filter((bar) => bar.minutes < firstOwn), ...own].sort((a, b) => a.minutes - b.minutes);
}
