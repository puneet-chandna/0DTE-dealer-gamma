'use client';

import { useEffect, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { NavBar } from '@/components/ui/NavBar';
import { useDashboardData } from '@/hooks/useDashboardData';
import { useShortcuts } from '@/hooks/useShortcuts';
import { formatGEX } from '@/lib/utils';
import { AppShellEffects } from './AppShellEffects';
import { CommandMenu } from './CommandMenu';
import { HelpDialog } from './HelpDialog';
import { StatusBar } from './StatusBar';

/** Price and net gamma in the window title, so they show while another window is in front. */
function useLiveTitle() {
  const { gexData } = useDashboardData();
  const pathname = usePathname();
  useEffect(() => {
    document.title = gexData ? `${gexData.spot_price.toFixed(2)}  ${formatGEX(gexData.net_gex)}  0DTE Research` : '0DTE Research';
  }, [gexData, pathname]);
}

export function AppShell({ children }: { children: ReactNode }) {
  useShortcuts();
  useLiveTitle();
  return <div className="app">
    <AppShellEffects />
    <NavBar />
    <main id="research-content" className="page" tabIndex={-1}>{children}</main>
    <StatusBar />
    <CommandMenu />
    <HelpDialog />
  </div>;
}
