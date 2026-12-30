/** Single figures worked out from closing prices and the indicators that come with them. */
import type { TechnicalIndicatorPoint } from '@/types';

/** Last close against the first, in percent. */
export function changeOver(closes: number[]): { percent: number; from: number } | null {
  const [from, to] = [closes[0], closes[closes.length - 1]];
  return closes.length > 1 && from > 0 && to > 0 ? { percent: (to / from - 1) * 100, from } : null;
}

const TRADING_DAYS = 252;

/**
 * How much daily closes have moved over the last sessions, scaled to a year so it can be set beside
 * implied volatility: the sample standard deviation of log returns times the square root of 252.
 */
export function realisedVolatility(dailyCloses: number[], days = 20): number | null {
  const recent = dailyCloses.slice(-(days + 1));
  if (recent.length < days + 1 || recent.some((close) => !(close > 0))) return null;
  const returns = recent.slice(1).map((close, index) => Math.log(close / recent[index]));
  const mean = returns.reduce((sum, value) => sum + value, 0) / days;
  const variance = returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (days - 1);
  return Math.sqrt(variance * TRADING_DAYS) * 100;
}

type Bands = Pick<TechnicalIndicatorPoint, 'close' | 'bb_upper' | 'bb_lower'>;

/** Where the close sits between the bands: 0 on the lower one, 100 on the upper, outside that beyond them. */
export function bandPosition({ close, bb_upper: upper, bb_lower: lower }: Bands): number | null {
  return upper === null || lower === null || !(upper > lower) ? null : ((close - lower) / (upper - lower)) * 100;
}

/** ATR as a share of the price, so that symbols and years can be compared. */
export function atrShare({ close, atr }: Pick<TechnicalIndicatorPoint, 'close' | 'atr'>): number | null {
  return atr === null || !(close > 0) ? null : (atr / close) * 100;
}

/** How far each value sits under the highest one before it, in percent. Never above zero. */
export function belowPeak(values: number[]): number[] {
  let peak = -Infinity;
  return values.map((value) => {
    peak = Math.max(peak, value);
    return peak > 0 ? (value / peak - 1) * 100 : 0;
  });
}

/** A number written with its sign, or without one when it rounds to nothing. */
export const signed = (value: number, decimals: number) => {
  const size = Math.abs(value).toFixed(decimals);
  return Number(size) === 0 ? size : `${value < 0 ? '−' : '+'}${size}`;
};

export interface Moved { index: number; percent: number }

/** The biggest rise and fall from one close to the next. */
export function largestMoves(closes: number[]): { rise: Moved | null; fall: Moved | null } {
  let rise: Moved | null = null;
  let fall: Moved | null = null;
  for (let index = 1; index < closes.length; index += 1) {
    const percent = (closes[index] / closes[index - 1] - 1) * 100;
    if (percent > (rise?.percent ?? 0)) rise = { index, percent };
    if (percent < (fall?.percent ?? 0)) fall = { index, percent };
  }
  return { rise, fall };
}
