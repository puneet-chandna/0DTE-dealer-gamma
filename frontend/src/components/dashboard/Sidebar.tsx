'use client';

import Link from 'next/link';
import { memo, useId } from 'react';
import { ActivityChart } from '@/components/flow';
import { Figure } from '@/components/ui/Figure';
import { Hint, HintOver } from '@/components/ui/Hint';
import { useRiskFreeRate } from '@/hooks/useAnalyticsData';
import { useActivity } from '@/hooks/useFlow';
import { GLOSSARY } from '@/lib/glossary';
import { formatGEX, formatLevel, formatZeroGammaStatus, formatZeroGammaValue, hasZeroGammaCrossing, zeroGammaLevel } from '@/lib/utils';
import { useOverlayStore } from '@/stores/overlayStore';
import { useUIStore } from '@/stores/uiStore';
import type { GEXSnapshot } from '@/types';

function Readings({ data }: { data: GEXSnapshot | null }) {
  const { data: rate } = useRiskFreeRate();
  const side = data && (data.net_gex < 0 ? 'Right now dealers trade with moves and make them bigger.' : data.net_gex > 0 ? 'Right now dealers trade against moves and calm them.' : null);
  const zero = data && zeroGammaLevel(data);
  return <dl className="readings">
    <dt className="lead"><Hint about={GLOSSARY.netGex} now={side}>Net GEX</Hint></dt><dd className="lead"><Figure>{data ? formatGEX(data.net_gex) : '—'}</Figure></dd>
    <dt><Hint about={GLOSSARY.callGex}>Calls</Hint></dt><dd><Figure>{data ? formatGEX(data.total_call_gex) : '—'}</Figure></dd>
    <dt><Hint about={GLOSSARY.putGex}>Puts</Hint></dt><dd><Figure>{data ? formatGEX(data.total_put_gex) : '—'}</Figure></dd>
    <dt><Hint about={GLOSSARY.zeroGamma} now={data && zero !== null ? `It is ${formatLevel(Math.abs(zero - data.spot_price), 0)} points ${zero < data.spot_price ? 'below' : 'above'} the price.` : null}>Zero gamma</Hint></dt><dd><Figure>{data ? (hasZeroGammaCrossing(data) ? formatZeroGammaValue(data) : formatZeroGammaStatus(data)) : '—'}</Figure></dd>
    <dt><Hint about={GLOSSARY.largestStrike}>Largest strike</Hint></dt><dd><Figure>{data?.dominant_strike ? formatLevel(data.dominant_strike, 0) : '—'}</Figure></dd>
    <dt><Hint about={GLOSSARY.riskFreeRate}>Risk-free rate</Hint></dt><dd><Figure>{rate ? `${rate.rate_pct.toFixed(2)}%${rate.is_fallback ? ' (default)' : ''}` : '—'}</Figure></dd>
  </dl>;
}

/** How fast options are trading, small. Dealer flows has it in full. */
function Activity() {
  const { data: activity } = useActivity();
  if (!activity) return null;
  const [top] = activity.hottest;
  return <section className="activity">
    <h2><Hint about={GLOSSARY.hawkes}>Hawkes activity</Hint></h2>
    <ActivityChart activity={activity} back={45} ahead={10} compact />
    {top && <dl className="readings"><dt><Hint about={GLOSSARY.busiest}>Busiest strike</Hint></dt><dd><Figure>{`${formatLevel(top.strike, 0)} ${top.type}`}</Figure></dd></dl>}
  </section>;
}

/** The flows that need no price move. */
function Still({ data }: { data: GEXSnapshot | null }) {
  const still = data?.advanced_analytics?.charm_vanna;
  return <section className="activity">
    {still && <>
      <h2><Hint about={GLOSSARY.standsStill}>If price stands still</Hint></h2>
      <dl className="readings">
        <dt><Hint about={GLOSSARY.timePasses}>30 minutes pass</Hint></dt><dd><Figure>{formatGEX(still.charm_flow)}</Figure></dd>
        <dt><Hint about={GLOSSARY.volatilityFalls}>Volatility falls 1 pt</Hint></dt><dd><Figure>{formatGEX(still.vanna_flow)}</Figure></dd>
      </dl>
      {Boolean(data.metrics.advanced_analytics_synthetic) && <p className="muted small">Made by the demo, not from this capture.</p>}
    </>}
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
      <HintOver about={GLOSSARY.alert}><label htmlFor={alertId}>Alert when net GEX passes ($B, either way)</label></HintOver>
      <input id={alertId} className="field" type="number" min="0" step="0.5" value={alertThreshold} onChange={(event) => setAlertThreshold(Math.max(0, Number(event.target.value)))} />
      {beyond && <p role="status" className="notice small">Net GEX is past your limit</p>}
    </section>
    <Activity />
    <Still data={gexData} />
    <section className="last">
      <h2>What this assumes</h2>
      <p className="prose">Dealers are long calls and short puts. Open interest does not show who holds what, so treat this as an estimate. <button type="button" className="textlink" onClick={() => show('help')}>Method and limits</button></p>
    </section>
  </aside>;
}

export const Sidebar = memo(SidebarComponent);
