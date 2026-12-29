'use client';

import { useDashboardData } from '@/hooks/useDashboardData';
import { useMarketStatus } from '@/hooks/useMarketStatus';
import { useOverlayStore } from '@/stores/overlayStore';
import { useUIStore } from '@/stores/uiStore';

/** Connection and session state, always in the same place on every page. */
export function StatusBar() {
  const { isRealtime, connectionState } = useDashboardData();
  const { data: market, isError: marketUnknown } = useMarketStatus();
  const { autoRefreshEnabled, refreshInterval, demoModeEnabled } = useUIStore();
  const show = useOverlayStore((state) => state.show);

  const updates = !autoRefreshEnabled ? 'Updates are off'
    : isRealtime ? 'Live stream connected'
    : connectionState === 'connecting' ? 'Connecting to the stream'
    : `Checking every ${refreshInterval}s`;
  const session = !market ? (marketUnknown ? 'Market hours unavailable' : 'Checking market hours')
    : market.is_open ? 'Market open until 4:00 PM ET'
    : `Market closed${market.next_open ? `, opens ${market.next_open}` : ''}`;

  return <footer className="statusbar">
    {demoModeEnabled && <span className="notice">Demo data, not live</span>}
    <span>{updates}</span>
    <span>{session}</span>
    <span className="optional">Open interest updates once a day</span>
    <button type="button" className="textlink" onClick={() => show('help')}>Research tool, not financial advice</button>
  </footer>;
}
