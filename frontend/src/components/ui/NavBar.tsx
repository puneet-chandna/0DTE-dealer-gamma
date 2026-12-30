'use client';

import { memo } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useMenuKey } from '@/hooks/useMenuKey';
import { useRefresh } from '@/hooks/useRefresh';
import { GLOSSARY } from '@/lib/glossary';
import { PAGES, UPDATE_CHOICES, updateLabel } from '@/lib/navigation';
import { useOverlayStore } from '@/stores/overlayStore';
import { useUIStore } from '@/stores/uiStore';
import { HintOver } from './Hint';
import { ProviderSelector } from './ProviderSelector';

function NavBarComponent() {
  const pathname = usePathname().replace(/(.)\/$/, '$1'); // The installable app's addresses end in a slash.
  const refresh = useRefresh();
  const menuKey = useMenuKey();
  const show = useOverlayStore((state) => state.show);
  const { demoModeEnabled, toggleDemoMode, autoRefreshEnabled, refreshInterval, setAutoRefresh } = useUIStore();

  return <header className="topbar">
    <a className="btn primary sr-only focus:not-sr-only" href="#research-content">Skip to content</a>
    <Link href="/dashboard" className="brand">Rehedge</Link>
    <nav className="tabs" aria-label="Pages">
      {PAGES.map(({ href, label, about }) => <HintOver key={href} about={about}><Link href={href} className="tab" aria-current={pathname === href ? 'page' : undefined}>{label}</Link></HintOver>)}
    </nav>
    <div className="topbar-tools">
      <button type="button" className="btn quiet" onClick={() => show('menu')}>Commands <kbd>{menuKey}</kbd></button>
      <HintOver about={GLOSSARY.demoData}><button type="button" className="btn quiet demo" aria-pressed={demoModeEnabled} onClick={toggleDemoMode}>Demo data</button></HintOver>
      <HintOver about={GLOSSARY.provider}><ProviderSelector /></HintOver>
      <HintOver about={GLOSSARY.updates}><select className="field" aria-label="Updates" value={autoRefreshEnabled ? refreshInterval : 0} onChange={(event) => {
        const seconds = Number(event.target.value);
        setAutoRefresh(seconds > 0, seconds || refreshInterval);
      }}>
        {UPDATE_CHOICES.map((seconds) => <option key={seconds} value={seconds}>{updateLabel(seconds)}</option>)}
      </select></HintOver>
      <button type="button" className="btn" onClick={refresh}>Refresh</button>
    </div>
  </header>;
}

export const NavBar = memo(NavBarComponent);
