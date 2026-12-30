/** One plain sentence for each analytics chart, saying what it shows right now. */
import { atMoneyVolatility, sidesAt, skewByDistance, smile } from '@/lib/smile';
import { bandPosition, changeOver } from '@/lib/priceStats';
import type { IVSurfacePoint, TechnicalIndicatorPoint } from '@/types';

const points = (value: number) => Math.abs(value).toFixed(1);
/** A distance from spot as people say it: 0.4% close in, 2% further out. */
export const distance = (share: number) => `${Number((Math.abs(share) * 100).toFixed(1))}%`;

const WORTH_SAYING = 0.05; // Points. Less than this would be written as 0.0.

export function smileNote(surface: IVSurfacePoint[]): string | null {
  const { puts, calls } = smile(surface);
  if (!puts.length && !calls.length) return null;
  if (!puts.length) return 'Only calls above the price are quoted, so falls cannot be read here.';
  if (!calls.length) return 'Only puts below the price are quoted, so rises cannot be read here.';
  const middle = atMoneyVolatility(surface);
  const { put, call } = sidesAt(surface, 0.01);
  if (middle === null) return 'No strike is close enough to the price to read its volatility.';
  if (put === null || call === null) {
    const top = [...puts, ...calls].reduce((best, item) => (item.iv > best.iv ? item : best));
    return `${middle.toFixed(1)}% at the price, and highest at ${top.strike}, ${top.iv.toFixed(1)}%.`;
  }
  return `${middle.toFixed(1)}% at the price, ${put.toFixed(1)}% for a 1% fall, ${call.toFixed(1)}% for a 1% rise.`;
}

export function skewNote(surface: IVSurfacePoint[]): string | null {
  const rows = skewByDistance(surface);
  if (rows.length < 2) return null;
  const widest = rows.reduce((best, row) => (Math.abs(row.skew) > Math.abs(best.skew) ? row : best));
  if (Math.abs(widest.skew) < WORTH_SAYING) return 'Falls and rises cost the same at every distance.';
  const [dear, cheap] = widest.skew > 0 ? ['Falls', 'rises'] : ['Rises', 'falls'];
  return `${dear} cost ${points(widest.skew)} points more than ${cheap} at ${distance(widest.distance)}, the widest gap.`;
}

const PERIOD_WORDS: Record<string, string> = { '5d': '5 days', '1mo': 'a month', '3mo': '3 months', '6mo': '6 months', '1y': 'a year' };

export function priceNote(data: TechnicalIndicatorPoint[], period: string): string | null {
  const change = changeOver(data.map((point) => point.close));
  const last = data[data.length - 1];
  if (!change || !last) return null;
  const moved = Math.abs(change.percent) < 0.005 ? 'Unchanged' : `${change.percent > 0 ? 'Up' : 'Down'} ${Math.abs(change.percent).toFixed(2)}%`;
  const place = bandPosition(last);
  const where = place === null || last.bb_mid === null ? ''
    : place > 100 ? ' The last close is above the upper Bollinger band.'
    : place < 0 ? ' The last close is under the lower Bollinger band.'
    : ` The last close is ${last.close >= last.bb_mid ? 'above' : 'below'} its 20-bar average and inside the bands.`;
  return `${moved} over ${PERIOD_WORDS[period] ?? period}.${where}`;
}
