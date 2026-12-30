/** Shared Recharts styling, so every chart reads the same way. */
export const tick = { fill: 'var(--text-2)', fontSize: '0.93rem' };
export const axisTitle = (value: string) => ({ value, fill: 'var(--text-2)', fontSize: '0.93rem' });
export const grid = { stroke: 'var(--line)', vertical: false } as const;
export const tooltip = {
  isAnimationActive: false,
  contentStyle: { background: 'var(--raise)', border: 0, borderRadius: 4, color: 'var(--text)', fontSize: '1rem' },
  itemStyle: { color: 'var(--text)' },
  cursor: { stroke: 'var(--text-3)' },
} as const;

const eastern = (options: Intl.DateTimeFormatOptions) => {
  const format = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', ...options });
  return (value: number | string) => format.format(new Date(value));
};
const dayTick = eastern({ month: 'short', day: 'numeric' });
const timeTick = eastern({ month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

/** Daily bars need only a date. Bars inside the day need the time too. */
export function timeTicks(times: number[]): (value: number | string) => string {
  let closest = Infinity;
  for (let index = 1; index < times.length; index += 1) closest = Math.min(closest, times[index] - times[index - 1]);
  return closest >= 20 * 3_600_000 && Number.isFinite(closest) ? dayTick : timeTick;
}
