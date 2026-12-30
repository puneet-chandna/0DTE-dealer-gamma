'use client';

import { useMemo, useState } from 'react';
import { ChartErrorBoundary, PriceLadder } from '@/components/charts';
import { type StrikeRange } from '@/components/charts/PriceLadder';
import { FlowPane, Headline, Sidebar } from '@/components/dashboard';
import { EmptyState } from '@/components/ui/EmptyState';
import { useDashboardData } from '@/hooks/useDashboardData';
import { WIDE_SCREEN, useMediaQuery } from '@/hooks/useMediaQuery';
import { usePricePath } from '@/hooks/usePricePath';
import { useRefresh } from '@/hooks/useRefresh';
import { hasZeroGammaCrossing } from '@/lib/utils';
import { useUIStore } from '@/stores/uiStore';

export default function DashboardPage() {
  const { gexData, isLoading, isStale, error, lastUpdateTime } = useDashboardData();
  const { isSidebarOpen } = useUIStore();
  const { path, netGex, earlier } = usePricePath(gexData, lastUpdateTime);
  const [range, setRange] = useState<StrikeRange>('near');
  const wide = useMediaQuery(WIDE_SCREEN);
  const refresh = useRefresh();

  const strikes = useMemo(() => Object.entries(gexData?.gex_by_strike ?? {}).map(([strike, gex]) => ({ strike: Number(strike), gex: Number(gex) })), [gexData]);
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
      {wide && gexData && <FlowPane path={path} />}
      {isSidebarOpen && <Sidebar gexData={gexData} />}
    </div>
  </>;
}
