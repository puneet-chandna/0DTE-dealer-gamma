'use client';

import { useEffect, useState } from 'react';
import { SnapshotContext, isProxySnapshot, isReplaySnapshot } from '@/components/ui/DataContext';
import { Figure } from '@/components/ui/Figure';
import { Hint } from '@/components/ui/Hint';
import { useMarketStatus } from '@/hooks/useMarketStatus';
import { GLOSSARY } from '@/lib/glossary';
import { readSnapshot } from '@/lib/reading';
import { sessionClock, timeLeft } from '@/lib/sessionClock';
import { formatLevel } from '@/lib/utils';
import { useUIStore } from '@/stores/uiStore';
import type { GEXSnapshot } from '@/types';

/** How long today's options have left, which sets how fast everything here can change. */
function ExpiryClock() {
  const { data: market, dataUpdatedAt } = useMarketStatus();
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const timer = setInterval(tick, 10_000);
    return () => clearInterval(timer);
  }, []);
  if (!market || now === null) return null;
  const left = market.minutes_to_close - Math.max(0, now - dataUpdatedAt) / 60_000;
  if (!market.is_open || left <= 0) return <div className="clock"><strong>Closed</strong>{market.next_open && `Opens ${market.next_open}`}</div>;
  return <div className="clock"><strong>{timeLeft(left)}</strong><Hint about={GLOSSARY.expiry}>until today’s options expire</Hint></div>;
}

/** A replay is about its own time of day, not the time now. */
function ReplayClock({ snapshot }: { snapshot: GEXSnapshot }) {
  const session = sessionClock(snapshot);
  return session && <div className="clock"><strong>{timeLeft(session.remaining)}</strong>left when this was captured</div>;
}

export function Headline({ snapshot, isStale = false, error }: { snapshot: GEXSnapshot | null; isStale?: boolean; error?: string | null }) {
  const { isSidebarOpen, toggleSidebar } = useUIStore();
  const reading = readSnapshot(snapshot);
  return <div className="headline">
    <h1 className="symbol"><Hint about={GLOSSARY.index} now={isProxySnapshot(snapshot) ? 'Here it is estimated from SPY, a fund that follows the index at a tenth of its price.' : null}>SPX</Hint>{isProxySnapshot(snapshot) && <small>from SPY × 10</small>}</h1>
    <span className="price"><Figure>{snapshot ? formatLevel(snapshot.spot_price) : '—'}</Figure></span>
    <div className="reading">
      {reading && <p><strong>{reading.lead}</strong> {reading.detail}</p>}
      <SnapshotContext snapshot={snapshot} isStale={isStale} />
      {snapshot && error && <p role="alert" className="notice small">The last refresh failed, so this is the capture before it. {error}</p>}
    </div>
    <div className="end">{snapshot && isReplaySnapshot(snapshot) ? <ReplayClock snapshot={snapshot} /> : <ExpiryClock />}
    <button type="button" className="btn quiet" aria-pressed={isSidebarOpen} onClick={toggleSidebar}>Readings</button></div>
  </div>;
}
