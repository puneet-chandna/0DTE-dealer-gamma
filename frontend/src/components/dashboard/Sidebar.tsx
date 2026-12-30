'use client';

import Link from 'next/link';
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

/** The Hawkes-style score and the flows that need no price move, small. Dealer flows has them in full. */
function Activity({ data }: { data: GEXSnapshot | null }) {
  const { hawkes, charm_vanna: still } = data?.advanced_analytics ?? {};
  if (!hawkes && !still) return null;
  const largest = Math.max(hawkes?.call_intensity ?? 0, hawkes?.put_intensity ?? 0, 0.1);
  return <section className="activity">
    {hawkes && <>
      <h2>Hawkes activity</h2>
      <dl className="bars">
        {([['Calls', hawkes.call_intensity, 'var(--pos)'], ['Puts', hawkes.put_intensity, 'var(--neg)']] as const).map(([label, value, color]) => <div key={label}>
          <dt>{label}</dt><dd><Figure>{value.toFixed(2)}</Figure></dd>
          <span aria-hidden="true" className="track"><i style={{ transform: `scaleX(${value / largest})`, background: color }} /></span>
        </div>)}
      </dl>
      <dl className="readings"><dt>Squeeze score</dt><dd><Figure>{`${Number.isFinite(hawkes.squeeze_score) ? Math.round(hawkes.squeeze_score * 100) : 0} / 100`}</Figure></dd></dl>
      {!hawkes.baseline_ready ? <p className="muted small">Still learning what is normal. It needs a few captures.</p>
        : Math.max(hawkes.call_intensity, hawkes.put_intensity) < 0.005 && <p className="muted small">Quiet just now. It rises when volume jumps between captures.</p>}
    </>}
    {still && <>
      <h2>If price stands still</h2>
      <dl className="readings">
        <dt title="What time alone would make dealers hedge in the next 30 minutes">30 minutes pass</dt><dd><Figure>{formatGEX(still.charm_flow)}</Figure></dd>
        <dt title="What a one point fall in implied volatility would make dealers hedge">Volatility falls 1 pt</dt><dd><Figure>{formatGEX(still.vanna_flow)}</Figure></dd>
      </dl>
    </>}
    {Boolean(data?.metrics?.advanced_analytics_synthetic) && <p className="notice small">Made by the demo, not from this capture.</p>}
    <p><Link href="/dealer-flows" className="textlink">See all dealer flows</Link></p>
  </section>;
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
    <Activity data={gexData} />
    <section className="last">
      <h2>What this assumes</h2>
      <p className="prose">Dealers are long calls and short puts. Open interest does not show who holds what, so treat this as an estimate. <button type="button" className="textlink" onClick={() => show('help')}>Method and limits</button></p>
    </section>
  </aside>;
}

export const Sidebar = memo(SidebarComponent);
