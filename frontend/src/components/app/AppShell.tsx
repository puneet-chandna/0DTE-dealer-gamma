'use client';

import { useEffect, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { NavBar } from '@/components/ui/NavBar';
import { useDashboardData } from '@/hooks/useDashboardData';
import { useShortcuts } from '@/hooks/useShortcuts';
import { formatGEX } from '@/lib/utils';
import { useHawkesHistory, useHawkesSource } from '@/stores/hawkesHistoryStore';
import { AppShellEffects } from './AppShellEffects';
import { CommandMenu } from './CommandMenu';
import { HelpDialog } from './HelpDialog';
import { StatusBar } from './StatusBar';

/** Price and net gamma in the window title, so they show while another window is in front. */
function useLiveTitle() {
  const { gexData } = useDashboardData();
  const pathname = usePathname();
  useEffect(() => {
    document.title = gexData ? `${gexData.spot_price.toFixed(2)}  ${formatGEX(gexData.net_gex)}  Rehedge` : 'Rehedge';
  }, [gexData, pathname]);
}

/** Remembers every Hawkes score from here, so the chart keeps filling whichever page is open. */
function useHawkesRecorder() {
  const { gexData } = useDashboardData();
  const source = useHawkesSource();
  const record = useHawkesHistory((state) => state.record);
  useEffect(() => record(source, gexData), [gexData, record, source]);
}

export function AppShell({ children }: { children: ReactNode }) {
  useShortcuts();
  useLiveTitle();
  useHawkesRecorder();
  return <div className="app">
    <AppShellEffects />
    <NavBar />
    <main id="research-content" className="page" tabIndex={-1}>{children}</main>
    <StatusBar />
    <CommandMenu />
    <HelpDialog />
  </div>;
}
