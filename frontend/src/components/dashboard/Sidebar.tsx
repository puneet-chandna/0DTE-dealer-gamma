'use client';

import { memo, useId } from 'react';
import { Figure } from '@/components/ui/Figure';
import { useRiskFreeRate } from '@/hooks/useAnalyticsData';
import { formatGEX, formatLevel, formatZeroGammaStatus, formatZeroGammaValue, hasZeroGammaCrossing } from '@/lib/utils';
import { useOverlayStore } from '@/stores/overlayStore';
import { useUIStore } from '@/stores/uiStore';
import type { GEXSnapshot } from '@/types';

function Readings({ data }: { data: GEXSnapshot | null }) {
  const { data: rate } = useRiskFreeRate();
  return <dl className="readings">
    <dt className="lead">Net GEX</dt><dd className="lead"><Figure>{data ? formatGEX(data.net_gex) : '—'}</Figure></dd>
    <dt>Calls</dt><dd><Figure>{data ? formatGEX(data.total_call_gex) : '—'}</Figure></dd>
    <dt>Puts</dt><dd><Figure>{data ? formatGEX(data.total_put_gex) : '—'}</Figure></dd>
    <dt>Zero gamma</dt><dd title={data ? formatZeroGammaStatus(data) : undefined}><Figure>{data ? (hasZeroGammaCrossing(data) ? formatZeroGammaValue(data) : formatZeroGammaStatus(data)) : '—'}</Figure></dd>
    <dt>Largest strike</dt><dd><Figure>{data?.dominant_strike ? formatLevel(data.dominant_strike, 0) : '—'}</Figure></dd>
    <dt>Risk-free rate</dt><dd><Figure>{rate ? `${rate.rate_pct.toFixed(2)}%${rate.is_fallback ? ' (default)' : ''}` : '—'}</Figure></dd>
  </dl>;
}

function SidebarComponent({ gexData = null }: { gexData?: GEXSnapshot | null }) {
  const alertId = useId();
  const { alertThreshold, setAlertThreshold } = useUIStore();
  const show = useOverlayStore((state) => state.show);
  const beyond = gexData !== null && alertThreshold > 0 && Math.abs(gexData.net_gex) >= alertThreshold * 1e9;

  return <aside className="side" aria-label="Readings">
    <section aria-label="Current readings"><Readings data={gexData} /></section>
    <section>
      <label htmlFor={alertId}>Alert when net GEX passes ($B, either way)</label>
      <input id={alertId} className="field" type="number" min="0" step="0.5" value={alertThreshold} onChange={(event) => setAlertThreshold(Math.max(0, Number(event.target.value)))} />
      {beyond && <p role="status" className="notice small">Net GEX is past your limit</p>}
    </section>
    <section className="last">
      <h2>What this assumes</h2>
      <p className="prose">Dealers are long calls and short puts. Open interest does not show who holds what, so treat this as an estimate. <button type="button" className="textlink" onClick={() => show('help')}>Method and limits</button></p>
    </section>
  </aside>;
}

export const Sidebar = memo(SidebarComponent);
