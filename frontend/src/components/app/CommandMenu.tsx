'use client';

import { useState, type KeyboardEvent } from 'react';
import { useRouter } from 'next/navigation';
import { useRefresh } from '@/hooks/useRefresh';
import { PAGES, UPDATE_CHOICES } from '@/lib/navigation';
import { useOverlayStore } from '@/stores/overlayStore';
import { useUIStore } from '@/stores/uiStore';
import { Dialog } from './Dialog';

interface Command { label: string; hint?: string; run: () => void }

function useCommands(): Command[] {
  const router = useRouter();
  const refresh = useRefresh();
  const show = useOverlayStore((state) => state.show);
  const { demoModeEnabled, toggleDemoMode, isSidebarOpen, toggleSidebar, availableProviders, selectedProvider, setSelectedProvider, setAutoRefresh, refreshInterval } = useUIStore();
  return [
    ...PAGES.map(({ href, label }, index) => ({ label: `Go to ${label}`, hint: String(index + 1), run: () => router.push(href) })),
    { label: 'Refresh data', hint: 'R', run: refresh },
    { label: demoModeEnabled ? 'Use live data' : 'Use demo data', hint: 'D', run: toggleDemoMode },
    { label: isSidebarOpen ? 'Hide readings' : 'Show readings', hint: 'S', run: toggleSidebar },
    ...availableProviders.filter((provider) => provider.is_available && provider.name !== selectedProvider)
      .map((provider) => ({ label: `Switch to ${provider.display_name}`, run: () => setSelectedProvider(provider.name) })),
    ...UPDATE_CHOICES.map((seconds) => ({ label: seconds ? `Update every ${seconds} seconds` : 'Turn updates off', run: () => setAutoRefresh(seconds > 0, seconds || refreshInterval) })),
    { label: 'Help, method and limits', hint: '?', run: () => show('help') },
  ];
}

function Menu() {
  const commands = useCommands();
  const show = useOverlayStore((state) => state.show);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = commands.filter(({ label }) => words.every((word) => label.toLowerCase().includes(word)));
  const current = Math.min(active, matches.length - 1);

  const choose = (command?: Command) => {
    if (!command) return;
    show(null);
    command.run();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const move = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (move && matches.length) {
      event.preventDefault();
      setActive((current + move + matches.length) % matches.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      choose(matches[current]);
    }
  };

  return <>
    <input autoFocus className="menu-input" role="combobox" aria-expanded="true" aria-controls="command-list" aria-activedescendant={matches.length ? `command-${current}` : undefined}
      aria-label="Search commands" placeholder="Search commands" value={query} onChange={(event) => { setQuery(event.target.value); setActive(0); }} onKeyDown={onKeyDown} />
    <div className="menu-list" role="listbox" id="command-list" aria-label="Commands">
      {matches.map((command, index) => <button type="button" role="option" tabIndex={-1} key={command.label} id={`command-${index}`} aria-selected={index === current} className="menu-item"
        ref={(node) => { if (index === current) node?.scrollIntoView?.({ block: 'nearest' }); }} onPointerMove={() => setActive(index)} onClick={() => choose(command)}>
        {command.label}{command.hint && <kbd className="hint">{command.hint}</kbd>}
      </button>)}
      {!matches.length && <p className="menu-item muted">No command matches “{query}”</p>}
    </div>
  </>;
}

export function CommandMenu() {
  return <Dialog name="menu" label="Commands"><Menu /></Dialog>;
}
