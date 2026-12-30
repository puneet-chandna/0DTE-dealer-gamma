'use client';

import { useEffect, useState } from 'react';
import { SnapshotContext, isProxySnapshot } from '@/components/ui/DataContext';
import { useMarketStatus } from '@/hooks/useMarketStatus';
import { SESSION_CLOSE, easternMinutes } from '@/lib/ladder';
import { readSnapshot } from '@/lib/reading';
import { formatLevel } from '@/lib/utils';
import { useUIStore } from '@/stores/uiStore';
import type { GEXSnapshot } from '@/types';

/** How long today's options have left, which sets how fast everything here can change. */
function ExpiryClock() {
  const { data: market } = useMarketStatus();
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const timer = setInterval(tick, 10_000);
    return () => clearInterval(timer);
  }, []);
  if (!market || now === null) return null;
  const left = SESSION_CLOSE - (easternMinutes(now) ?? SESSION_CLOSE);
  if (!market.is_open || left <= 0) return <div className="clock"><strong>Closed</strong>{market.next_open && `Opens ${market.next_open}`}</div>;
  return <div className="clock"><strong>{Math.floor(left / 60)}h {Math.floor(left % 60)}m</strong>until today’s options expire</div>;
}

export function Headline({ snapshot, isStale = false, error }: { snapshot: GEXSnapshot | null; isStale?: boolean; error?: string | null }) {
  const { isSidebarOpen, toggleSidebar } = useUIStore();
  const reading = readSnapshot(snapshot);
  return <div className="headline">
    <h1 className="symbol">SPX{isProxySnapshot(snapshot) && <small>from SPY × 10</small>}</h1>
    <span className="price">{snapshot ? formatLevel(snapshot.spot_price) : '—'}</span>
    <div className="reading">
      {reading && <p><strong>{reading.lead}</strong> {reading.detail}</p>}
      <SnapshotContext snapshot={snapshot} isStale={isStale} />
      {snapshot && error && <p role="alert" className="notice small">The last refresh failed, so this is the capture before it. {error}</p>}
    </div>
    <div className="end"><ExpiryClock />
    <button type="button" className="btn quiet" aria-pressed={isSidebarOpen} onClick={toggleSidebar}>Readings</button></div>
  </div>;
}
