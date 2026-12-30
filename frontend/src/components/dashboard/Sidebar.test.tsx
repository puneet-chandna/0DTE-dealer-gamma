import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { Sidebar } from './Sidebar';
import { useOverlayStore } from '@/stores/overlayStore';
import { activity, fit } from '@/test/flow';
import type { ActivityResponse, GEXSnapshot } from '@/types';

const sampleGex: GEXSnapshot = {
  timestamp: '2026-03-30T16:00:00Z',
  net_gex: 1500000000,
  total_call_gex: 2000000000,
  total_put_gex: -500000000,
  zero_gamma_level: 5600,
  spot_price: 5550,
  dominant_strike: 5575,
  gex_by_strike: {},
  metrics: {},
};

const storeState = vi.hoisted(() => ({
  state: {
    isSidebarOpen: true,
    toggleSidebar: vi.fn(),
    alertThreshold: 1.5,
    setAlertThreshold: vi.fn(),
    refreshInterval: 10,
    setAutoRefresh: vi.fn(),
    autoRefreshEnabled: true,
  },
}));

const flow = vi.hoisted(() => ({ activity: undefined as ActivityResponse | undefined }));
vi.mock('@/hooks/useFlow', () => ({ useActivity: () => ({ data: flow.activity }) }));

vi.mock('@/stores/uiStore', () => ({
  useUIStore: () => storeState.state,
}));

vi.mock('@/hooks/useAnalyticsData', () => ({
  useRiskFreeRate: () => ({
    data: {
      rate_pct: 4.75,
      is_fallback: false,
    },
  }),
}));

describe('Sidebar layout variants', () => {
  beforeEach(() => {
    flow.activity = undefined;
    storeState.state = {
      isSidebarOpen: true,
      toggleSidebar: vi.fn(),
      alertThreshold: 1.5,
      setAlertThreshold: vi.fn(),
      refreshInterval: 10,
      setAutoRefresh: vi.fn(),
      autoRefreshEnabled: true,
    };
  });

  it('shows the readings, the alert and what the numbers assume', () => {
    render(<Sidebar gexData={sampleGex} />);
    const readings = screen.getByRole('region', { name: 'Current readings' });
    expect(readings).toHaveTextContent('Net GEX+$1.50B');
    expect(readings).toHaveTextContent('Puts−$500M');
    expect(readings).toHaveTextContent('Risk-free rate4.75%');
    expect(screen.getByText(/dealers are long calls and short puts/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Method and limits' }));
    expect(useOverlayStore.getState().open).toBe('help');
  });

  it('shows dashes rather than zeros before a capture arrives', () => {
    render(<Sidebar />);
    expect(screen.getByRole('region', { name: 'Current readings' })).toHaveTextContent('Net GEX—Calls—Puts—');
  });

  it('shows the trading pace, and leaves it out until it is known', () => {
    const { rerender } = render(<Sidebar gexData={sampleGex} />);
    expect(screen.queryByRole('heading', { name: 'Hawkes activity' })).not.toBeInTheDocument();
    flow.activity = activity({}, { put: fit({ now: 3200 }) });
    rerender(<Sidebar gexData={{ ...sampleGex }} />);
    expect(screen.getByRole('heading', { name: 'Hawkes activity' })).toBeInTheDocument();
    expect(screen.getByText(/^Puts are trading at 3\.2× their usual pace/)).toBeInTheDocument();
    expect(screen.getByText('7,300 put')).toBeInTheDocument();
  });

  it('shows the flows that need no price move, and leaves them out when a capture has none', () => {
    const { rerender } = render(<Sidebar gexData={{ ...sampleGex, advanced_analytics: {
      smoothed_net_gex: null, hawkes: null, charm_vanna: { charm_flow: 2.4e6, vanna_flow: -6.41e5, net_hidden_flow: 1.759e6 },
    } as unknown as GEXSnapshot['advanced_analytics'] }} />);
    expect(screen.getByText('+$2.4M')).toHaveClass('plus');
    expect(screen.getByText('−$641K')).toHaveClass('minus');
    rerender(<Sidebar gexData={sampleGex} />);
    expect(screen.queryByRole('heading', { name: 'If price stands still' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See all dealer flows' })).toHaveAttribute('href', '/dealer-flows');
  });

  it('explains a reading in plain words, with what it says right now', () => {
    render(<Sidebar gexData={{ ...sampleGex, metrics: { zero_gamma_crossing_found: true } }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Zero gamma' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent('The price where dealers change sides.');
    expect(screen.getByRole('tooltip')).toHaveTextContent('It is 50 points above the price.');
  });

  it('labels zero gamma as below range when no in-range crossing exists', () => {
    render(<Sidebar gexData={{
      ...sampleGex, zero_gamma_level: 5200, spot_price: 6420, dominant_strike: 6400,
      metrics: { zero_gamma_crossing_found: false, zero_gamma_relation: 'below_range' },
    }} />);
    expect(screen.getByText(/below sampled range/i)).toBeInTheDocument();
    expect(screen.queryByText('5,200.00')).not.toBeInTheDocument();
  });

  it('takes the alert in billions and says when net GEX is past it on either side', () => {
    const { rerender } = render(<Sidebar gexData={sampleGex} />);
    fireEvent.change(screen.getByRole('spinbutton', { name: /alert when net gex passes/i }), { target: { value: '2' } });
    expect(storeState.state.setAlertThreshold).toHaveBeenCalledWith(2);
    expect(screen.getByRole('status')).toHaveTextContent('Net GEX is past your limit');
    rerender(<Sidebar gexData={{ ...sampleGex, net_gex: -1.6e9 }} />);
    expect(screen.getByRole('status')).toBeInTheDocument();
    rerender(<Sidebar gexData={{ ...sampleGex, net_gex: 1.4e9 }} />);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});
