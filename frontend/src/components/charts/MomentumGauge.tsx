'use client';

import { memo } from 'react';
import type { HawkesState } from '@/types';

const MODES: Record<string, string> = { tradier_rich: 'Tradier volume and open interest', yfinance_proxy: 'Yahoo volume and open interest' };

/** Call and put activity between captures, on one shared scale. */
function MomentumGaugeComponent({ data }: { data?: HawkesState | null }) {
  if (!data) return null;
  const largest = Math.max(data.call_intensity, data.put_intensity, 0.1);
  const squeeze = Number.isFinite(data.squeeze_score) ? Math.round(data.squeeze_score * 100) : 0;
  const confidence = typeof data.confidence_score === 'number' && Number.isFinite(data.confidence_score) ? `${Math.round(data.confidence_score * 100)} / 100` : 'unavailable';
  return <section className="stack">
    <h3>Activity between captures</h3>
    <dl className="bars">
      {([['Calls', data.call_intensity, 'var(--pos)'], ['Puts', data.put_intensity, 'var(--neg)']] as const).map(([label, value, color]) => <div key={label}>
        <dt>{label}</dt><dd>{value.toFixed(2)}</dd>
        <span aria-hidden="true" className="track"><i style={{ width: `${(value / largest) * 100}%`, background: color }} /></span>
      </div>)}
    </dl>
    <dl className="readings"><dt>Squeeze score</dt><dd>{squeeze} / 100</dd><dt>Heuristic confidence</dt><dd>{confidence}</dd></dl>
    <p className="prose">{data.baseline_ready
      ? `${data.event_count ?? 0} contracts changed since the last capture. Changes are not trades.`
      : 'Building a baseline from the first few captures. The score means little until then.'} From {MODES[data.provider_mode ?? ''] ?? 'snapshot changes'}. The score is not a probability.</p>
  </section>;
}

export const MomentumGauge = memo(MomentumGaugeComponent);
