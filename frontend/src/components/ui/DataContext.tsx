import { formatMarketTimestamp } from '@/lib/utils';
import type { DataProvenance, GEXSnapshot, SnapshotMetricValue } from '@/types';

const providerName = (provider?: string) => provider === 'yfinance' ? 'Yahoo Finance' : provider === 'tradier' ? 'Tradier' : provider ?? 'Unknown source';
const flag = (value?: SnapshotMetricValue) => value === true || value === 1 || (typeof value === 'string' && ['true', '1', 'yes', 'on'].includes(value.toLowerCase()));

export const isSyntheticSnapshot = (snapshot: GEXSnapshot | null) => flag(snapshot?.metrics?.is_synthetic_data) || flag(snapshot?.metrics?.is_mock);
export const isProxySnapshot = (snapshot: GEXSnapshot | null) => flag(snapshot?.metrics?.is_proxy);
export const isReplaySnapshot = (snapshot: GEXSnapshot | null) => flag(snapshot?.metrics?.is_replay_data);

/** Where a set of numbers came from. Every panel that shows data shows this. */
export function DataContext({ provenance }: { provenance?: DataProvenance | null }) {
  if (!provenance) return null;
  const synthetic = provenance.data_kind === 'synthetic';
  return <div className="source" aria-label="Data source">
    {synthetic && <span className="kind synthetic">Synthetic scenario</span>}
    {provenance.is_replay && !synthetic && <span className="kind">Captured replay</span>}
    <span>{provenance.actual_instrument}{provenance.is_proxy ? `, ${provenance.requested_symbol} proxy` : ''}</span>
    <span>Source: {synthetic ? 'Demo generator' : providerName(provenance.provider)}</span>
    <span>{provenance.sample_count.toLocaleString('en-US')} {provenance.data_kind} observations</span>
    {provenance.actual_end && <time dateTime={provenance.actual_end}>{formatMarketTimestamp(provenance.actual_end)}</time>}
    {provenance.quality_limitations.length > 0 && <details className="more"><summary>Limits</summary>{provenance.quality_limitations.map((limit) => <p key={limit}>{limit}</p>)}</details>}
  </div>;
}

export function SnapshotContext({ snapshot, isStale = false }: { snapshot: GEXSnapshot | null; isStale?: boolean }) {
  if (!snapshot) return null;
  const replay = isReplaySnapshot(snapshot);
  const synthetic = isSyntheticSnapshot(snapshot);
  const stored = flag(snapshot.metrics?.is_persisted_fallback);
  const label = synthetic ? 'Generated:' : replay ? 'Replay capture:' : stored ? 'Stored capture:' : 'Capture:';
  return <div className="source" aria-label="Snapshot source">
    {synthetic && <span className="kind synthetic">Synthetic scenario</span>}
    {!synthetic && <span>{String(snapshot.metrics?.actual_instrument ?? 'Instrument identity unavailable')}{isProxySnapshot(snapshot) ? ', SPX proxy' : ''}</span>}
    <span>Source: {synthetic ? 'Demo generator' : providerName(snapshot.provider)}</span>
    <time dateTime={snapshot.timestamp}>{label} {formatMarketTimestamp(snapshot.timestamp)}</time>
    {isStale && !replay && !synthetic && <span className="stale">Capture is stale</span>}
  </div>;
}
