'use client';

import { useMemo, useState } from 'react';
import { ChartErrorBoundary, PriceLadder } from '@/components/charts';
import { type StrikeRange } from '@/components/charts/PriceLadder';
import { HedgingCascadeSimulator, Headline, HiddenFlowsPanel, Sidebar } from '@/components/dashboard';
import { isProxySnapshot, isSyntheticSnapshot } from '@/components/ui/DataContext';
import { EmptyState } from '@/components/ui/EmptyState';
import { useTechnicalIndicators } from '@/hooks/useAnalyticsData';
import { useDashboardData, useIntradayTimeSeries, type TimeSeriesPoint } from '@/hooks/useDashboardData';
import { WIDE_SCREEN, useMediaQuery } from '@/hooks/useMediaQuery';
import { useRefresh } from '@/hooks/useRefresh';
import { easternMinutes, joinPricePath, type TimedValue } from '@/lib/ladder';
import { getCurrentMarketDateString, hasZeroGammaCrossing } from '@/lib/utils';
import { useUIStore } from '@/stores/uiStore';
import type { GEXSnapshot, TechnicalIndicatorPoint } from '@/types';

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

export default function DashboardPage() {
  const { gexData, isLoading, isStale, error, lastUpdateTime } = useDashboardData();
  const { timeSeries } = useIntradayTimeSeries(gexData, lastUpdateTime);
  const { isSidebarOpen } = useUIStore();
  const wantsBars = barsApply(gexData);
  const { data: bars } = useTechnicalIndicators('SPY', '1d', `${BAR_MINUTES}m`, 'RSI', wantsBars);
  const [range, setRange] = useState<StrikeRange>('near');
  const wide = useMediaQuery(WIDE_SCREEN);
  const refresh = useRefresh();

  const strikes = useMemo(() => Object.entries(gexData?.gex_by_strike ?? {}).map(([strike, gex]) => ({ strike: Number(strike), gex: Number(gex) })), [gexData]);
  const earlier = earlierSession(timeSeries, gexData);
  const { path, netGex } = useMemo(() => {
    const finish = (points: TimedValue[], value: number | undefined) => earlier ? points : endAtCapture(points, gexData, value);
    const timed = (pick: (point: (typeof timeSeries)[number]) => number) => timeSeries.flatMap((point) => {
      const minutes = easternMinutes(point.timestamp);
      return minutes === null ? [] : [{ minutes, value: pick(point) }];
    });
    return {
      path: joinPricePath(wantsBars ? barCloses(bars?.data, gexData) : [], finish(timed((point) => point.spotPrice), gexData?.spot_price), gexData?.spot_price ?? 0, PROXY_RATIO),
      netGex: finish(timed((point) => point.netGex), gexData?.net_gex),
    };
  }, [bars, earlier, gexData, timeSeries, wantsBars]);
  const zeroGamma = gexData && hasZeroGammaCrossing(gexData) ? gexData.zero_gamma_level : null;

  const empty = gexData ? undefined
    : isLoading ? <EmptyState title="Loading the latest capture" />
    : <EmptyState title="No market data right now" reason={error ?? undefined} onRetry={refresh} offerDemo />;

  return <>
    <Headline snapshot={gexData} isStale={isStale} error={error} />
    <div className="panes dash" data-readings={isSidebarOpen ? 'open' : 'closed'}>
      <ChartErrorBoundary chartName="The price chart">
        <PriceLadder strikes={strikes} spot={gexData?.spot_price ?? 0} zeroGamma={zeroGamma} path={path} netGex={netGex} day={earlier} range={range} onRangeChange={setRange} empty={empty} />
      </ChartErrorBoundary>
      {wide && gexData && <section className="pane stack beside" aria-label="Models">
        <h2>Would hedging add to a move or absorb it?</h2>
        <ChartErrorBoundary chartName="The price move model"><HedgingCascadeSimulator data={gexData} /></ChartErrorBoundary>
        <ChartErrorBoundary chartName="The quiet flows"><HiddenFlowsPanel title="If price stands still" data={gexData.advanced_analytics?.charm_vanna} /></ChartErrorBoundary>
      </section>}
      {isSidebarOpen && <Sidebar gexData={gexData} />}
    </div>
  </>;
}
