/** Reads one volatility per strike out of a chain, the way options desks quote it. */
import type { IVSurfacePoint } from '@/types';
import { nearest } from './plot';

export interface SmilePoint { moneyness: number; iv: number; strike: number; price: number }

const point = ({ moneyness, iv, strike, mid_price }: IVSurfacePoint): SmilePoint => ({ moneyness, iv: iv * 100, strike, price: mid_price });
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

/** Closer than this, two distances are the same strike seen from either side of rounding. */
const SAME = 1e-9;
export const samePlace = (a: number, b: number) => Math.abs(a - b) < SAME;

/** The strike nearest to a distance someone pointed at, because distances shift when the price moves. */
export function nearestStrike(surface: IVSurfacePoint[], moneyness: number): number | null {
  const { puts, calls } = smile(surface);
  const places = [...puts, ...calls].map((item) => item.moneyness);
  return places.length ? places[nearest(places, moneyness)] : null;
}

/** Volatility at a distance from spot, on the straight line between the two nearest strikes. */
export function volatilityAt(points: SmilePoint[], moneyness: number): number | null {
  const after = points.findIndex((item) => item.moneyness >= moneyness - SAME);
  if (after === -1) return null;
  if (samePlace(points[after].moneyness, moneyness)) return points[after].iv;
  if (after === 0) return null;
  const [low, high] = [points[after - 1], points[after]];
  return low.iv + ((moneyness - low.moneyness) / (high.moneyness - low.moneyness)) * (high.iv - low.iv);
}

export interface SkewPoint { distance: number; skew: number; /** The strike this distance came from. */ moneyness: number }

/**
 * Volatility of a put below spot minus a call equally far above it, in points. Read at every strike
 * on either side, because the gap can turn at any of them.
 */
export function skewByDistance(surface: IVSurfacePoint[]): SkewPoint[] {
  const { puts, calls } = smile(surface);
  const strikes = [...calls, ...puts].sort((a, b) => Math.abs(a.moneyness) - Math.abs(b.moneyness));
  return strikes.flatMap(({ moneyness }, index) => {
    const distance = Math.abs(moneyness);
    if (index && samePlace(Math.abs(strikes[index - 1].moneyness), distance)) return [];
    const put = volatilityAt(puts, -distance);
    const call = volatilityAt(calls, distance);
    return put === null || call === null ? [] : [{ distance, skew: put - call, moneyness }];
  });
}

/** What an equal fall and rise are priced at. Either side is null when no strike reaches that far. */
export function sidesAt(surface: IVSurfacePoint[], distance: number): { put: number | null; call: number | null; skew: number | null } {
  const { puts, calls } = smile(surface);
  const put = volatilityAt(puts, -distance);
  const call = volatilityAt(calls, distance);
  return { put, call, skew: put === null || call === null ? null : put - call };
}

/** A strike further from the price than this is not at the money. */
const AT_THE_MONEY = 0.01;

/** Volatility at the current price, between the nearest put below it and the nearest call above. */
export function atMoneyVolatility(surface: IVSurfacePoint[]): number | null {
  const { puts, calls } = smile(surface);
  const below = puts[puts.length - 1];
  const above = calls[0];
  if (!below || !above || -below.moneyness > AT_THE_MONEY || above.moneyness > AT_THE_MONEY) return null;
  return below.moneyness === 0 ? below.iv : volatilityAt([below, above], 0);
}

export interface ImpliedMove { strike: number; cost: number; percent: number }

/**
 * What a call and a put at the strike nearest the price cost together. Leaving interest out, that is
 * the average distance from the strike the options are priced for when they expire.
 */
export function impliedMove(surface: IVSurfacePoint[], spot: number): ImpliedMove | null {
  if (!(spot > 0)) return null;
  const priced = surface.filter((item) => Number.isFinite(item.mid_price) && item.mid_price > 0);
  const pairs = priced.filter((item) => item.type === 'call').flatMap((call) => {
    const put = priced.find((item) => item.type === 'put' && item.strike === call.strike);
    return put ? [{ strike: call.strike, cost: call.mid_price + put.mid_price, distance: Math.abs(call.strike / spot - 1) }] : [];
  });
  if (!pairs.length) return null;
  const { strike, cost, distance } = pairs.reduce((best, pair) => (pair.distance < best.distance ? pair : best));
  return distance > AT_THE_MONEY / 2 + SAME ? null : { strike, cost, percent: (cost / spot) * 100 };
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
