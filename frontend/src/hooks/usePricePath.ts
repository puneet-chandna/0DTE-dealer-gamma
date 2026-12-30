'use client';

import { useMemo } from 'react';
import { isProxySnapshot, isSyntheticSnapshot } from '@/components/ui/DataContext';
import { easternMinutes, joinPricePath, type TimedValue } from '@/lib/ladder';
import { getCurrentMarketDateString } from '@/lib/utils';
import type { GEXSnapshot, TechnicalIndicatorPoint } from '@/types';
import { useTechnicalIndicators } from './useAnalyticsData';
import { useIntradayTimeSeries, type TimeSeriesPoint } from './useDashboardData';

const BAR_MINUTES = 5;
const PROXY_RATIO = 10; // SPX is shown as SPY × 10

/** SPY bars only belong on this chart when the capture is SPY, real, and from today. */
function barsApply(snapshot: GEXSnapshot | null): boolean {
  return snapshot !== null && isProxySnapshot(snapshot) && !isSyntheticSnapshot(snapshot)
    && getCurrentMarketDateString(new Date(snapshot.timestamp)) === getCurrentMarketDateString();
}

/** Bars as closing prices at the minute they closed, up to the capture on screen. */
function barCloses(bars: TechnicalIndicatorPoint[] | undefined, snapshot: GEXSnapshot | null): TimedValue[] {
  if (!bars || !snapshot) return [];
  const capture = Date.parse(snapshot.timestamp);
  return bars.flatMap((bar) => {
    const closed = Date.parse(bar.timestamp) + BAR_MINUTES * 60_000;
    const minutes = closed <= capture ? easternMinutes(closed) : null;
    return minutes === null ? [] : [{ minutes, value: bar.close }];
  });
}

/** History ends at the capture on screen, so a line's last value is the one in the headline. */
function endAtCapture(points: TimedValue[], snapshot: GEXSnapshot | null, value: number | undefined): TimedValue[] {
  const minutes = snapshot && easternMinutes(Date.parse(snapshot.timestamp));
  if (minutes === null || value === undefined) return points;
  return [...points.filter((point) => point.minutes < minutes), { minutes, value }].sort((a, b) => a.minutes - b.minutes);
}

/** The day of the history, when it is an earlier session than the capture. Demo data has one while the market is closed. */
function earlierSession(points: TimeSeriesPoint[], snapshot: GEXSnapshot | null): string | null {
  const last = points.at(-1);
  if (!last || !snapshot) return null;
  const day = getCurrentMarketDateString(new Date(last.timestamp));
  return day < getCurrentMarketDateString(new Date(snapshot.timestamp)) ? day : null;
}

/** Price and net GEX through the session, on the clock in New York, ending at the capture on screen. */
export function usePricePath(snapshot: GEXSnapshot | null, lastUpdateTime: number | null) {
  const { timeSeries } = useIntradayTimeSeries(snapshot, lastUpdateTime);
  const wantsBars = barsApply(snapshot);
  const { data: bars } = useTechnicalIndicators('SPY', '1d', `${BAR_MINUTES}m`, 'RSI', wantsBars);
  const earlier = earlierSession(timeSeries, snapshot);
  const { path, netGex } = useMemo(() => {
    const finish = (points: TimedValue[], value: number | undefined) => earlier ? points : endAtCapture(points, snapshot, value);
    const timed = (pick: (point: (typeof timeSeries)[number]) => number) => timeSeries.flatMap((point) => {
      const minutes = easternMinutes(point.timestamp);
      return minutes === null ? [] : [{ minutes, value: pick(point) }];
    });
    return {
      path: joinPricePath(wantsBars ? barCloses(bars?.data, snapshot) : [], finish(timed((point) => point.spotPrice), snapshot?.spot_price), snapshot?.spot_price ?? 0, PROXY_RATIO),
      netGex: finish(timed((point) => point.netGex), snapshot?.net_gex),
    };
  }, [bars, earlier, snapshot, timeSeries, wantsBars]);
  return { path, netGex, earlier };
}
