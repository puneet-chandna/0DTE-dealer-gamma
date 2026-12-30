import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useShortcuts } from '@/hooks/useShortcuts';
import { useOverlayStore } from '@/stores/overlayStore';
import { useUIStore } from '@/stores/uiStore';
import { CommandMenu } from './CommandMenu';
import { HelpDialog } from './HelpDialog';

const { push, refresh } = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('@/lib/api', () => ({ healthAPI: { check: async () => ({ version: '1.2.3' }) } }));
vi.mock('@/hooks/useRefresh', () => ({ useRefresh: () => refresh }));

function App() {
  useShortcuts();
  return <QueryClientProvider client={new QueryClient()}><input aria-label="Some field" /><CommandMenu /><HelpDialog /></QueryClientProvider>;
}
const search = () => screen.getByRole('combobox', { name: 'Search commands' });

beforeAll(() => {
  // jsdom has the dialog element but not its modal methods.
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new Event('close')); };
});
beforeEach(() => {
  vi.clearAllMocks();
  useOverlayStore.setState({ open: null });
  useUIStore.setState({ demoModeEnabled: false, isSidebarOpen: true });
});

describe('command menu', () => {
  it('opens with Ctrl K, finds a command by any words in it, and runs it with Enter', () => {
    render(<App />);
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    fireEvent.change(search(), { target: { value: 'flows go' } });
    expect(screen.getAllByRole('option')).toHaveLength(1);
    fireEvent.keyDown(search(), { key: 'Enter' });
    expect(push).toHaveBeenCalledWith('/dealer-flows');
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('moves with the arrow keys and wraps around', () => {
    render(<App />);
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    fireEvent.keyDown(search(), { key: 'ArrowUp' });
    expect(screen.getByRole('option', { selected: true })).toHaveTextContent('Help, method and limits');
    fireEvent.keyDown(search(), { key: 'ArrowDown' });
    expect(screen.getByRole('option', { selected: true })).toHaveTextContent('Go to Dashboard');
  });

  it('says when nothing matches and does nothing on Enter', () => {
    render(<App />);
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    fireEvent.change(search(), { target: { value: 'zzz' } });
    expect(screen.getByText('No command matches “zzz”')).toBeInTheDocument();
    fireEvent.keyDown(search(), { key: 'Enter' });
    expect(search()).toBeInTheDocument();
  });
});

describe('single key shortcuts', () => {
  it('switches page, refreshes, and toggles demo data and readings', () => {
    render(<App />);
    fireEvent.keyDown(window, { key: '2' });
    expect(push).toHaveBeenCalledWith('/analytics');
    fireEvent.keyDown(window, { key: 'r' });
    expect(refresh).toHaveBeenCalledOnce();
    act(() => { fireEvent.keyDown(window, { key: 'd' }); fireEvent.keyDown(window, { key: 's' }); });
    expect(useUIStore.getState()).toMatchObject({ demoModeEnabled: true, isSidebarOpen: false });
  });

  it('stays quiet while typing, with browser shortcuts, and behind an open dialog', async () => {
    render(<App />);
    fireEvent.keyDown(screen.getByLabelText('Some field'), { key: 'r' });
    fireEvent.keyDown(window, { key: 'r', ctrlKey: true });
    fireEvent.keyDown(window, { key: '?' });
    expect(useOverlayStore.getState().open).toBe('help');
    expect(await screen.findByText(/Rehedge 1\.2\.3/)).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'r' });
    expect(refresh).not.toHaveBeenCalled();
  });
});
