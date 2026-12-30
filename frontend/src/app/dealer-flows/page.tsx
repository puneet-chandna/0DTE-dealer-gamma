'use client';

import type { ReactNode } from 'react';
import { ChartErrorBoundary, GammaDecayClock, MomentumGauge } from '@/components/charts';
import { FlowFacts, GammaMagnetField, HedgingCascadeSimulator, HiddenFlowsPanel } from '@/components/dashboard';
import { SnapshotContext } from '@/components/ui/DataContext';
import { EmptyState } from '@/components/ui/EmptyState';
import { useDashboardData } from '@/hooks/useDashboardData';
import { useRefresh } from '@/hooks/useRefresh';
import { noteFor, type ToolId } from '@/lib/flowNotes';
import { useHawkesHistory, useHawkesSource } from '@/stores/hawkesHistoryStore';
import type { GEXSnapshot } from '@/types';
import './dealer-flows.css';

/** One tool: its name, what it says right now, the picture, and how it works for whoever asks. */
function Tool({ id, title, data, children }: { id: ToolId; title: string; data: GEXSnapshot; children: ReactNode }) {
  const note = noteFor(id, data);
  return <section className={`pane ${id}-pane`} aria-label={title}>
    <div className="pane-head"><h2>{title}</h2></div>
    {note && <p className="note">{note.finding}</p>}
    <div className="tool"><ChartErrorBoundary chartName={title}>{note ? children : <p className="empty">This capture was saved without these figures.</p>}</ChartErrorBoundary></div>
    {note && <details className="more small"><summary>How this works</summary><div className="prose">{note.limits.map((limit) => <p key={limit}>{limit}</p>)}</div></details>}
  </section>;
}

export default function DealerFlowsPage() {
  const { gexData, isLoading, isStale, error } = useDashboardData();
  const refresh = useRefresh();
  const source = useHawkesSource();
  const history = useHawkesHistory((state) => state.bySource[source]);
  const analytics = gexData?.advanced_analytics;

  return <div className="flows-page">
    <div className="page-bar">
      <h1>Dealer flows</h1>
      <div className="end"><SnapshotContext snapshot={gexData} isStale={isStale} /></div>
    </div>
    {gexData && error && <p role="alert" className="notice strip-note">The last refresh failed, so this is the capture before it. {error}</p>}
    {gexData && Boolean(gexData.metrics?.advanced_analytics_synthetic) && <p className="notice strip-note">Hawkes activity and “If price stands still” are made by the demo here, because this old capture was saved without them.</p>}
    {!gexData ? <EmptyState title={isLoading ? 'Loading the latest capture' : 'No market data right now'} reason={isLoading ? undefined : error ?? undefined} onRetry={isLoading ? undefined : refresh} offerDemo={!isLoading} /> : <>
      {/* Another source is not a change in the market, so the row starts again without a beat. */}
      <FlowFacts key={source} data={gexData} />
      <div className="panes board">
        <Tool id="field" title="Gamma field" data={gexData}><GammaMagnetField data={gexData} /></Tool>
        <Tool id="activity" title="Hawkes activity" data={gexData}><MomentumGauge key={source} data={analytics?.hawkes} history={history} /></Tool>
        <Tool id="cascade" title="What if price moves" data={gexData}><HedgingCascadeSimulator data={gexData} /></Tool>
        <Tool id="clock" title="Gamma through the day" data={gexData}><GammaDecayClock data={gexData} /></Tool>
        <Tool id="still" title="If price stands still" data={gexData}><HiddenFlowsPanel key={source} data={analytics?.charm_vanna} spot={gexData.spot_price} /></Tool>
      </div>
    </>}
  </div>;
}
