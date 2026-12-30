const MINUTE = 60_000;
const STEPS = [1, 2, 5, 10, 15, 30, 60, 120];

/** Round times inside a stretch, as close together as their labels allow. */
export function clockTicks([from, to]: readonly [number, number], width: number, gap: number): number[] {
  const perTick = ((to - from) / Math.max(width, 1)) * gap;
  const step = (STEPS.find((minutes) => minutes * MINUTE >= perTick) ?? STEPS[STEPS.length - 1]) * MINUTE;
  const first = Math.ceil(from / step) * step;
  return Array.from({ length: Math.max(0, Math.floor((to - first) / step) + 1) }, (_, index) => first + index * step);
}
