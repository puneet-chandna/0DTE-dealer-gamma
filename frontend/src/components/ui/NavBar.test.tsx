import { fireEvent, render, screen } from '@testing-library/react';
import type { AnchorHTMLAttributes, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useOverlayStore } from '@/stores/overlayStore';
import { NavBar } from './NavBar';
const { state, refresh } = vi.hoisted(() => ({
  state: { demoModeEnabled: false, toggleDemoMode: vi.fn(), autoRefreshEnabled: true, refreshInterval: 30, setAutoRefresh: vi.fn() },
  refresh: vi.fn(),
}));
vi.mock('next/link', () => ({ default: ({ children, href, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { children: ReactNode; href: string }) => <a href={href} {...props}>{children}</a> }));
vi.mock('next/navigation', () => ({ usePathname: () => '/analytics' }));
vi.mock('@/hooks/useRefresh', () => ({ useRefresh: () => refresh }));
vi.mock('@/stores/uiStore', () => ({ useUIStore: () => state }));
vi.mock('./ProviderSelector', () => ({ ProviderSelector: () => <label>Data provider<select aria-label="Data provider"><option>Yahoo Finance</option></select></label> }));
describe('shared desktop research navigation', () => {
  beforeEach(() => { vi.clearAllMocks(); useOverlayStore.setState({ open: null }); });

  it('identifies the current page and the demo state', () => {
    render(<NavBar />);
    expect(screen.getByRole('link', { name: 'Analytics' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Dashboard' })).not.toHaveAttribute('aria-current');
    const demo = screen.getByRole('button', { name: 'Demo data' });
    expect(demo).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(demo);
    expect(state.toggleDemoMode).toHaveBeenCalledOnce();
  });

  it('turns updates off without forgetting the chosen speed', () => {
    render(<NavBar />);
    const updates = screen.getByRole('combobox', { name: 'Updates' });
    expect(updates).toHaveValue('30');
    fireEvent.change(updates, { target: { value: '0' } });
    expect(state.setAutoRefresh).toHaveBeenLastCalledWith(false, 30);
    fireEvent.change(updates, { target: { value: '5' } });
    expect(state.setAutoRefresh).toHaveBeenLastCalledWith(true, 5);
  });

  it('refreshes data and opens the command menu', () => {
    render(<NavBar />);
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(refresh).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: /commands/i }));
    expect(useOverlayStore.getState().open).toBe('menu');
  });

  it('names the menu keys as the keyboard does', () => {
    const platform = vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    const { unmount } = render(<NavBar />);
    expect(screen.getByText('⌘ K')).toBeVisible();
    unmount();
    platform.mockReturnValue('Linux x86_64');
    render(<NavBar />);
    expect(screen.getByText('Ctrl K')).toBeVisible();
    platform.mockRestore();
  });
});
