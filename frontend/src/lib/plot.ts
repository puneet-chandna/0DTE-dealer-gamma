/** Arithmetic for charts drawn in real pixels. */

export type Point = readonly [x: number, y: number];
export type Scale = (value: number) => number;

export const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);

export function scale([from, to]: Point, [start, end]: Point): Scale {
  return (value) => start + ((value - from) / (to - from || 1)) * (end - start);
}

/** Round, evenly spaced values inside a range, and the decimals that keep them apart. */
export function roundTicks(low: number, high: number, about: number): { ticks: number[]; decimals: number } {
  const rough = (high - low) / Math.max(about, 1);
  if (!Number.isFinite(rough) || rough <= 0) return { ticks: [low], decimals: 2 };
  const size = 10 ** Math.floor(Math.log10(rough));
  const step = ([1, 2, 5].find((unit) => unit * size >= rough) ?? 10) * size;
  const first = Math.ceil(low / step - 1e-9);
  const last = Math.floor(high / step + 1e-9);
  const decimals = clamp(-Math.floor(Math.log10(step) + 1e-9), 0, 4);
  return { ticks: Array.from({ length: last - first + 1 }, (_, index) => Number(((first + index) * step).toFixed(6))), decimals };
}

const path = (points: Point[]) => points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join('L');
export const line = (points: Point[]) => (points.length ? `M${path(points)}` : '');

/** The shape between a line and a level, or between two lines. */
export function area(points: Point[], base: number | Point[]): string {
  if (!points.length) return '';
  const back = typeof base === 'number' ? [[points[points.length - 1][0], base], [points[0][0], base]] as Point[] : [...base].reverse();
  return `M${path(points)}L${path(back)}Z`;
}

/** Splits a row of values wherever one is missing, so a line never bridges a gap. */
export function runs<T>(items: T[], present: (item: T) => boolean): { start: number; items: T[] }[] {
  const found: { start: number; items: T[] }[] = [];
  items.forEach((item, index) => {
    if (!present(item)) return;
    const last = found[found.length - 1];
    if (last && last.start + last.items.length === index) last.items.push(item);
    else found.push({ start: index, items: [item] });
  });
  return found;
}

export function nearest(values: number[], target: number): number {
  let best = 0;
  for (let index = 1; index < values.length; index += 1) {
    if (Math.abs(values[index] - target) < Math.abs(values[best] - target)) best = index;
  }
  return best;
}

const newYork = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hourCycle: 'h23' });
const newYorkDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' });

interface Clock { year: string; month: string; day: string; days: number; minutes: number }

function clock(time: number): Clock {
  const parts = Object.fromEntries(newYork.formatToParts(time).map((part) => [part.type, part.value]));
  return {
    year: parts.year, month: parts.month, day: parts.day,
    days: Date.parse(`${newYorkDay.format(time)}T00:00:00Z`) / 86_400_000,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

/** Units an axis can be marked in, from the finest. Each gives the same key to bars in the same unit. */
const UNITS: ((at: Clock) => string | number)[] = [
  ...[1, 5, 15, 30, 60].map((size) => (at: Clock) => at.days * 10_000 + Math.floor(at.minutes / size)),
  (at) => at.days,
  (at) => Math.floor((at.days + 3) / 7), // 1 January 1970 was a Thursday, so this turns over on Mondays.
  (at) => at.month + at.year,
  (at) => at.year,
];
const [DAY, MONTH, YEAR] = [5, 7, 8];
const FEW = 4;

const clockTime = (minutes: number) => `${Math.floor(minutes / 60) % 12 || 12}:${String(minutes % 60).padStart(2, '0')} ${minutes < 720 ? 'AM' : 'PM'}`;

export interface TimeTick { index: number; text: string }

/** Marks where a day, week or month starts in New York, in the finest unit whose labels fit. */
export function timeTicks(times: number[], x: (index: number) => number, gap: number): TimeTick[] {
  if (!times.length) return [];
  const clocks = times.map(clock);
  const oneDay = clocks[0].days === clocks[clocks.length - 1].days;
  const startsOf = (unit: number) => clocks.flatMap((at, index) => (index > 0 && UNITS[unit](at) !== UNITS[unit](clocks[index - 1]) ? [index] : []));
  const fits = (marks: number[]) => marks.every((mark, order) => order === 0 || x(mark) - x(marks[order - 1]) >= gap);
  const thin = (marks: number[]) => {
    let kept = marks;
    for (let every = 2; !fits(kept); every += 1) kept = marks.filter((_, order) => order % every === 0);
    return kept;
  };
  let unit = UNITS.findIndex((_, candidate) => fits(startsOf(candidate)));
  if (unit === -1) unit = YEAR;
  let marks = startsOf(unit);
  // Three month names say less than every second week does. Hours are never thinned, or a day could be named partway in.
  if (marks.length < FEW && unit > DAY) {
    const finer = thin(startsOf(unit - 1));
    if (finer.length > marks.length) { unit -= 1; marks = finer; }
  }
  // The first bar is the start of its own day, but rarely the start of a week or a month.
  if (unit <= DAY && (!marks.length || x(marks[0]) - x(0) >= gap)) marks = [0, ...marks];
  return marks.map((index, order) => {
    const at = clocks[index];
    const before = order ? clocks[marks[order - 1]] : undefined;
    const text = unit === YEAR ? at.year
      : unit === MONTH ? (at.month === 'Jan' ? at.year : at.month)
      : unit >= DAY || (!oneDay && before?.days !== at.days) ? `${at.month} ${at.day}`
      : clockTime(at.minutes);
    return { index, text };
  });
}

export interface Box { left: number; right: number; top: number; bottom: number }

/** Whether a line passes through a box. Points are in order from left to right. */
export function crosses(points: readonly Point[], box: Box): boolean {
  for (let index = 1; index < points.length; index += 1) {
    const [x0, y0] = points[index - 1];
    const [x1, y1] = points[index];
    if (x1 < box.left || x0 > box.right) continue;
    const at = (x: number) => (x1 === x0 ? y1 : y0 + ((y1 - y0) * (x - x0)) / (x1 - x0));
    const from = x1 === x0 ? y0 : at(Math.max(x0, box.left));
    const to = at(Math.min(x1, box.right));
    if (Math.max(from, to) >= box.top && Math.min(from, to) <= box.bottom) return true;
  }
  return false;
}

/** The first place for a label that the line leaves alone, or the first one when it leaves none alone. */
export const clearSpot = <T extends Box>(points: readonly Point[], spots: readonly [T, ...T[]]): T => spots.find((spot) => !crosses(points, spot)) ?? spots[0];
