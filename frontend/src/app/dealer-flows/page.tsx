'use client';

import { ChartErrorBoundary } from '@/components/charts';
import { onMap } from '@/components/dashboard/FlowPane';
import { ActivityPanel, GammaMap, StandsStill } from '@/components/flow';
import { SnapshotContext } from '@/components/ui/DataContext';
import { EmptyState } from '@/components/ui/EmptyState';
import { Hint } from '@/components/ui/Hint';
import { useDashboardData } from '@/hooks/useDashboardData';
import { useActivity, useDealerMap } from '@/hooks/useFlow';
import { usePricePath } from '@/hooks/usePricePath';
import { useRefresh } from '@/hooks/useRefresh';
import { clockAt } from '@/lib/dealerMap';
import { GLOSSARY } from '@/lib/glossary';
import './dealer-flows.css';

export default function DealerFlowsPage() {
  const { gexData, isLoading, isStale, error, lastUpdateTime } = useDashboardData();
  const { path } = usePricePath(gexData, lastUpdateTime);
  const { field, ended, isPending, error: mapError } = useDealerMap();
  const { data: activity, error: activityError } = useActivity();
  const refresh = useRefresh();
  const loading = isLoading || isPending;

  return <div className="flows-page">
    <div className="page-bar">
      <h1>Dealer flows</h1>
      <div className="end"><SnapshotContext snapshot={gexData} isStale={isStale} /></div>
    </div>
    {gexData && error && <p role="alert" className="notice strip-note">The last refresh failed, so this is the capture before it. {error}</p>}
    {field && mapError && !error && <p role="alert" className="notice strip-note">The last refresh of the gamma map failed, so this is the one from {clockAt(field.now)}. {mapError.message}</p>}
    {!field ? <EmptyState title={loading ? 'Pricing the rest of the session' : 'No market data right now'} reason={loading ? undefined : mapError?.message ?? error ?? undefined} onRetry={loading ? undefined : refresh} offerDemo={!loading} /> : <div className="panes board">
      <div className="map-pane"><ChartErrorBoundary chartName="The gamma map"><GammaMap field={field} path={onMap(path, field)} ended={ended} /></ChartErrorBoundary></div>
      <section className="pane activity-pane" aria-label="Hawkes activity">
        <h2><Hint about={GLOSSARY.hawkes}>Hawkes activity</Hint></h2>
        {activity && <ChartErrorBoundary chartName="Hawkes activity"><ActivityPanel activity={activity} /></ChartErrorBoundary>}
        {!activity && <p className="empty" role="status">{activityError ? <>The trades could not be read. {activityError.message} <button type="button" className="textlink" onClick={refresh}>Try again</button></> : 'Counting today’s trades'}</p>}
        {Boolean(activity?.delay_minutes) && <p className="muted small">Yahoo reports trades about {activity!.delay_minutes} minutes late.</p>}
      </section>
      <section className="pane still-pane" aria-label="If price stands still">
        <h2><Hint about={GLOSSARY.standsStill}>If price stands still</Hint></h2>
        <ChartErrorBoundary chartName="If price stands still"><StandsStill field={field} /></ChartErrorBoundary>
      </section>
    </div>}
  </div>;
}
