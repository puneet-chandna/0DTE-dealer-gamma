import type { ReactNode } from 'react';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

import DealerFlowsPage from './page';
import type { DataProviderInfo, GEXSnapshot } from '@/types';

const { mockUseUIStore, mockUseDashboardData, getDefaultDashboardData } = vi.hoisted(() => {
  const getDefaultDashboardData = () => ({
    gexData: {
      timestamp: '2026-03-25T10:30:00.000Z',
      provider: 'tradier',
      spot_price: 6025,
      total_call_gex: -2.0e9,
      total_put_gex: 1.5e9,
      net_gex: -5.0e8,
      zero_gamma_level: 6015,
      gex_by_strike: { 6000: 2.0e8, 6025: -3.0e8 },
      dominant_strike: 6025,
      metrics: {},
      advanced_analytics: null,
    } as GEXSnapshot,
    regimeData: null,
    strikesData: null,
    isRealtime: false,
    connectionState: 'connected' as const,
    isLoading: false,
    isStale: false,
    error: null,
    lastUpdateTime: Date.parse('2026-03-25T10:30:00.000Z'),
    retryCount: 0,
    reconnect: vi.fn(),
    disconnect: vi.fn(),
  });

  return {
  mockUseUIStore: vi.fn(() => ({
    selectedProvider: 'tradier',
    availableProviders: [
      {
        name: 'tradier',
        display_name: 'Tradier',
        provides_greeks: true,
        supports_spx_directly: true,
        rate_limit: 120,
        requires_api_key: true,
        is_available: true,
        unavailable_reason: null,
        features: ['spot_price', 'options_chain', 'greeks'],
      },
    ] as DataProviderInfo[],
  })),
  mockUseDashboardData: vi.fn(getDefaultDashboardData),
  getDefaultDashboardData,
  };
});

vi.mock('@/stores/uiStore', () => ({
  useUIStore: mockUseUIStore,
}));

vi.mock('@/hooks/useDashboardData', () => ({
  useDashboardData: mockUseDashboardData,
}));

vi.mock('@/components/dashboard', () => ({
  HiddenFlowsPanel: ({ data }: { data?: { net_hidden_flow?: number } | null }) => (
    <div>
      Hidden Flows Panel
      {data ? ` ${data.net_hidden_flow}` : ' no-data'}
    </div>
  ),
  GammaMagnetField: () => <div>Gamma Magnet Field</div>,
  HedgingCascadeSimulator: () => <div>Hedging Cascade Simulator</div>,
}));

const wide = vi.hoisted(() => ({ matches: false }));
vi.mock('@/hooks/useMediaQuery', () => ({ ROOMY_SCREEN: '', useMediaQuery: () => wide.matches }));
vi.mock('@/hooks/useRefresh', () => ({ useRefresh: () => vi.fn() }));

vi.mock('@/components/charts', () => ({
  ChartErrorBoundary: ({ children }: { children: ReactNode }) => <>{children}</>,
  MomentumGauge: ({ data }: { data?: { call_intensity?: number } | null }) => (
    <div>
      Momentum Gauge
      {data ? ` ${data.call_intensity}` : ' no-data'}
    </div>
  ),
  GammaDecayClock: () => <div>Gamma Decay Clock</div>,
}));

describe('DealerFlowsPage source label', () => {
  afterEach(() => {
    wide.matches = false;
    mockUseDashboardData.mockReset();
    mockUseDashboardData.mockImplementation(getDefaultDashboardData);
  });

  it('shows the actual capture provider', () => {
    render(<DealerFlowsPage />);

    expect(screen.getByText(/source: tradier/i)).toBeInTheDocument();
  });

  it('shows the snapshot date and Eastern time', () => {
    render(<DealerFlowsPage />);
    expect(screen.getByText(/capture: mar 25, 2026 6:30 am et/i)).toBeInTheDocument();
  });

  it.each([
    ['is_replay_data', 'true', /replay capture: mar 25, 2026 6:30 am et/i],
    ['is_persisted_fallback', true, /stored capture: mar 25, 2026 6:30 am et/i],
  ])('preserves %s timestamp provenance', (metric, value, label) => {
    const baseData = getDefaultDashboardData();
    mockUseDashboardData.mockReturnValue({
      ...baseData,
      gexData: { ...baseData.gexData, metrics: { [metric]: value } },
    });
    render(<DealerFlowsPage />);
    expect(screen.getByText(label)).toBeInTheDocument();
    expect(screen.queryByText(/^updated /i)).not.toBeInTheDocument();
  });

  it('selects and focuses model tabs with arrow keys', () => {
    render(<DealerFlowsPage />);
    const first = screen.getByRole('tab', { name: 'Strikes' });
    expect(first).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(first, { key: 'ArrowRight' });
    const second = screen.getByRole('tab', { name: 'What if price moves' });
    expect(second).toHaveAttribute('aria-selected', 'true');
    expect(second).toHaveFocus();
    expect(first).toHaveAttribute('tabindex', '-1');
    expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', second.id);
  });

  it('shows every model at once, without tabs, when the window has room', () => {
    wide.matches = true;
    render(<DealerFlowsPage />);
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    for (const model of ['Gamma Magnet Field', 'Hedging Cascade Simulator', 'Gamma Decay Clock']) expect(screen.getByText(model)).toBeInTheDocument();
    expect(screen.getByText(/no time, volatility or activity estimates/i)).toBeInTheDocument();
  });

  it('treats a zero Hawkes state as valid neutral flow data', () => {
    const baseData = getDefaultDashboardData();
    mockUseDashboardData.mockReturnValue({
      ...baseData,
      gexData: {
        ...baseData.gexData,
        advanced_analytics: {
          charm_vanna: null,
          hawkes: {
            call_intensity: 0,
            put_intensity: 0,
            net_toxicity: 0,
            squeeze_score: 0,
            provider_mode: 'tradier_rich',
            confidence_score: 0,
            event_count: 0,
          },
          smoothed_net_gex: null,
        },
      } as GEXSnapshot,
    });

    render(<DealerFlowsPage />);
    fireEvent.click(screen.getByRole('tab', { name: 'Quiet flows' }));

    expect(screen.getByText('Calls and puts were balanced and quiet.')).toBeInTheDocument();
    expect(screen.getByText(/Momentum Gauge 0/)).toBeInTheDocument();
  });

  it('discloses when analytics were backfilled synthetically for a replay capture', () => {
    const baseData = getDefaultDashboardData();
    mockUseDashboardData.mockReturnValue({
      ...baseData,
      gexData: {
        ...baseData.gexData,
        metrics: { ...baseData.gexData.metrics, advanced_analytics_synthetic: true },
        advanced_analytics: { charm_vanna: { charm_flow: 1, vanna_flow: 1, net_hidden_flow: 2, charm_by_strike: {}, vanna_by_strike: {} }, hawkes: null, smoothed_net_gex: null },
      } as GEXSnapshot,
    });

    render(<DealerFlowsPage />);
    fireEvent.click(screen.getByRole('tab', { name: 'Quiet flows' }));

    expect(screen.getByText(/backfilled analytics:/i)).toBeInTheDocument();
  });

  it('does not show the backfilled analytics note for regular captures', () => {
    render(<DealerFlowsPage />);
    fireEvent.click(screen.getByRole('tab', { name: 'Quiet flows' }));

    expect(screen.queryByText(/backfilled analytics:/i)).not.toBeInTheDocument();
  });

  it('distinguishes balanced but elevated Hawkes intensity from quiet flow', () => {
    const baseData = getDefaultDashboardData();
    mockUseDashboardData.mockReturnValue({
      ...baseData,
      gexData: {
        ...baseData.gexData,
        advanced_analytics: {
          charm_vanna: null,
          hawkes: {
            call_intensity: 0.75,
            put_intensity: 0.75,
            net_toxicity: 0,
            squeeze_score: 0.5,
          },
          smoothed_net_gex: null,
        },
      } as GEXSnapshot,
    });

    render(<DealerFlowsPage />);
    fireEvent.click(screen.getByRole('tab', { name: 'Quiet flows' }));

    expect(screen.getByText('Calls and puts were balanced, but both busy.')).toBeInTheDocument();
  });

  it('passes demo fallback analytics through to the hidden-flow panels', () => {
    const baseData = getDefaultDashboardData();
    mockUseDashboardData.mockReturnValue({
      ...baseData,
      gexData: {
        ...baseData.gexData,
        advanced_analytics: {
          charm_vanna: {
            charm_flow: 1.2e7,
            vanna_flow: -4.0e6,
            net_hidden_flow: 8.0e6,
            charm_by_strike: {},
            vanna_by_strike: {},
          },
          hawkes: {
            call_intensity: 0.33,
            put_intensity: 0.12,
            net_toxicity: 0.21,
            squeeze_score: 0.27,
          },
          smoothed_net_gex: -4.8e8,
        },
      } as GEXSnapshot,
    });

    render(<DealerFlowsPage />);
    fireEvent.click(screen.getByRole('tab', { name: 'Quiet flows' }));

    expect(screen.getByText(/Hidden Flows Panel 8000000/)).toBeInTheDocument();
    expect(screen.getByText(/Momentum Gauge 0.33/)).toBeInTheDocument();
  });

  it.each([undefined, Number.NaN])('keeps legacy score %s out of the flow interpretation', (score) => {
    const baseData = getDefaultDashboardData();
    mockUseDashboardData.mockReturnValue({
      ...baseData,
      gexData: {
        ...baseData.gexData,
        advanced_analytics: {
          charm_vanna: null,
          hawkes: {
            call_intensity: 0.75,
            put_intensity: 0.25,
            net_toxicity: 0.5,
            squeeze_score: score,
          },
          smoothed_net_gex: null,
        },
      } as GEXSnapshot,
    });
    render(<DealerFlowsPage />);
    fireEvent.click(screen.getByRole('tab', { name: 'Quiet flows' }));
    expect(document.body.textContent).not.toContain('NaN');
    expect(screen.getByText('Calls were busier than puts.')).toBeInTheDocument();
  });
});
