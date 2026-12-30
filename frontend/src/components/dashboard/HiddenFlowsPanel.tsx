'use client';

import { memo } from 'react';
import { formatGEX } from '@/lib/utils';
import type { CharmVannaSnapshot } from '@/types';

/** Hedging that would come from time and volatility alone, with price standing still. */
function HiddenFlowsPanelComponent({ data, title = 'From time and volatility' }: { data?: CharmVannaSnapshot | null; title?: string }) {
  if (!data) return null;
  const net = data.net_hidden_flow;
  return <section className="stack">
    <h3>{title}</h3>
    <dl className="readings">
      <dt className="lead">Together</dt><dd className="lead">{formatGEX(net)}</dd>
      <dt>Next 30 minutes pass (charm)</dt><dd>{formatGEX(data.charm_flow)}</dd>
      <dt>Volatility falls 1 point (vanna)</dt><dd>{formatGEX(data.vanna_flow)}</dd>
    </dl>
    <p className="prose">{net === 0 ? 'No net adjustment.' : net > 0 ? 'Dealers would buy.' : 'Dealers would sell.'} A what-if under the assumed positions, not orders anyone has seen.</p>
  </section>;
}

export const HiddenFlowsPanel = memo(HiddenFlowsPanelComponent);
