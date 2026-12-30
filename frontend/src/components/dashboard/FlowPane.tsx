'use client';

import { ChartErrorBoundary } from '@/components/charts';
import { GammaMap, StandsStill, type PricePoint } from '@/components/flow';
import { Hint } from '@/components/ui/Hint';
import { useDealerMap } from '@/hooks/useFlow';
import { GLOSSARY } from '@/lib/glossary';
import type { TimedValue } from '@/lib/ladder';
import type { DealerField } from '@/lib/dealerMap';

const OPEN_MINUTES = 570;

/** The price path on the map's clock. */
export const onMap = (path: TimedValue[], field: DealerField): PricePoint[] =>
  path.map(({ minutes, value }) => ({ time: field.opens + (minutes - OPEN_MINUTES) * 60_000, price: value }));

/** The gamma map beside the price chart, where the window has room for both. */
export function FlowPane({ path }: { path: TimedValue[] }) {
  const { field, ended, isPending } = useDealerMap();
  return <section className="pane flow-beside" aria-label="Rest of the session">
    {!field ? <p className="empty" role="status">{isPending ? 'Pricing the rest of the session' : 'No gamma map for this capture'}</p> : <>
      <ChartErrorBoundary chartName="The gamma map"><GammaMap field={field} path={onMap(path, field)} ended={ended} compact /></ChartErrorBoundary>
      <div className="still-pane">
        <h2><Hint about={GLOSSARY.standsStill}>If price stands still</Hint></h2>
        <ChartErrorBoundary chartName="If price stands still"><StandsStill field={field} /></ChartErrorBoundary>
      </div>
    </>}
  </section>;
}
