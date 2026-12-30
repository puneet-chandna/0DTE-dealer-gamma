/** Reads one volatility per strike out of a chain, the way options desks quote it. */
import type { IVSurfacePoint } from '@/types';

export interface SmilePoint { moneyness: number; iv: number; strike: number }

const point = ({ moneyness, iv, strike }: IVSurfacePoint): SmilePoint => ({ moneyness, iv: iv * 100, strike });
const byDistance = (a: SmilePoint, b: SmilePoint) => a.moneyness - b.moneyness;

/**
 * Puts below spot and calls above it. These options are all time value, so their prices say the
 * most about volatility. The other side of each strike carries the same volatility or a worse guess.
 */
export function smile(surface: IVSurfacePoint[]): { puts: SmilePoint[]; calls: SmilePoint[] } {
  const usable = surface.filter((item) => Number.isFinite(item.moneyness) && Number.isFinite(item.iv) && item.iv > 0);
  return {
    puts: usable.filter((item) => item.type === 'put' && item.moneyness <= 0).map(point).sort(byDistance),
    calls: usable.filter((item) => item.type === 'call' && item.moneyness >= 0).map(point).sort(byDistance),
  };
}

function volatilityAt(points: SmilePoint[], moneyness: number): number | null {
  const after = points.findIndex((item) => item.moneyness >= moneyness);
  if (after === -1) return null;
  if (points[after].moneyness === moneyness) return points[after].iv;
  if (after === 0) return null;
  const [low, high] = [points[after - 1], points[after]];
  return low.iv + ((moneyness - low.moneyness) / (high.moneyness - low.moneyness)) * (high.iv - low.iv);
}

/** Volatility of a put below spot minus a call equally far above it, in points. */
export function skewByDistance(surface: IVSurfacePoint[]): { distance: number; skew: number }[] {
  const { puts, calls } = smile(surface);
  return calls.flatMap((call) => {
    const put = volatilityAt(puts, -call.moneyness);
    return put === null ? [] : [{ distance: call.moneyness, skew: put - call.iv }];
  });
}

/** Round axis steps that always include zero, so no two labels read the same. */
export function pointTicks(values: number[]): { ticks: number[]; decimals: number } {
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);
  const step = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50].find((size) => (high - low) / size <= 6) ?? 100;
  const first = Math.floor(low / step);
  const last = Math.max(Math.ceil(high / step), first + 1);
  const ticks = Array.from({ length: last - first + 1 }, (_, index) => Number(((first + index) * step).toFixed(1)));
  return { ticks, decimals: step < 1 ? 1 : 0 };
}
