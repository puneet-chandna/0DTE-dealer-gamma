import type { ReactNode } from 'react';
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

import AnalyticsPage from './page';
import type { DataProviderInfo } from '@/types';

const { mockUseUIStore, mockIV } = vi.hoisted(() => ({
  mockIV: { data: { spot_price: 5000, count: 0, surface: [], skew: [], provenance: { provider: 'tradier', actual_instrument: 'SPY', requested_symbol: 'SPY', is_proxy: false, data_kind: 'captured', sample_count: 0, quality_limitations: [], calculation_versions: [] } }, error: null as Error | null, isLoading: false, refetch: vi.fn() },
  mockUseUIStore: vi.fn(() => ({
    selectedProvider: 'tradier',
    availableProviders: [] as DataProviderInfo[],
    toggleDemoMode: vi.fn(),
  })),
}));

vi.mock('@/components/charts', () => ({
  ChartErrorBoundary: ({ children }: { children: ReactNode }) => <>{children}</>,
  IVSurfaceChart: () => <div>IV Surface Chart</div>,
  IVSkewChart: () => <div>IV Skew Chart</div>,
  TechnicalOverlayChart: () => <div>Technical Overlay Chart</div>,
}));

vi.mock('@/hooks/useAnalyticsData', () => ({
  useIVSurface: () => mockIV,
  useTechnicalIndicators: vi.fn(() => ({
    data: { data: [], indicators: ['ATR', 'RSI', 'BBANDS'] },
    isLoading: false,
    error: null,
  })),
  useRiskFreeRate: () => ({
    data: { rate_pct: 4.5, is_fallback: false, source: 'FRED' },
  }),
}));

vi.mock('@/stores/uiStore', () => ({
  useUIStore: mockUseUIStore,
}));

describe('AnalyticsPage provider gating', () => {
  beforeEach(() => { mockIV.error = null; });
  it('exposes symbol, period and interval selection to assistive technology', () => {
    render(<AnalyticsPage />);
    for (const name of ['SPY', '3mo', '1d']) expect(screen.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'true');
  });
  it('hides the cached spot and successful source context after an IV refetch fails', () => {
    mockIV.data.count = 10;
    const { unmount } = render(<AnalyticsPage />);
    expect(screen.getByText(/at 5000/)).toBeInTheDocument();
    expect(screen.getByText('Source: Tradier')).toBeInTheDocument();
    unmount();
    mockIV.error = new Error('Provider refused refresh');
    render(<AnalyticsPage />);
    expect(screen.getAllByRole('alert')[0]).toHaveTextContent('Implied volatility is unavailable');
    expect(screen.queryByText(/at 5000/)).not.toBeInTheDocument();
    expect(screen.queryByText('Source: Tradier')).not.toBeInTheDocument();
    mockIV.data.count = 0;
  });
  it('renders the technical indicators chart for Tradier', () => {
    render(<AnalyticsPage />);

    expect(screen.getByText('Technical Overlay Chart')).toBeInTheDocument();
    expect(
      screen.queryByText(/technical indicators are currently unavailable for tradier/i)
    ).not.toBeInTheDocument();
  });

  it('falls back safely when the persisted provider is unknown', () => {
    mockUseUIStore.mockReturnValue({
      selectedProvider: 'legacy-provider',
      toggleDemoMode: vi.fn(),
      availableProviders: [
        {
          name: 'yfinance',
          display_name: 'Yahoo Finance',
          provides_greeks: false,
          supports_spx_directly: false,
          rate_limit: 10,
          requires_api_key: false,
          is_available: true,
          unavailable_reason: null,
          features: ['spot_price', 'options_chain'],
        },
      ],
    });

    render(<AnalyticsPage />);

    expect(screen.getByText('IV Surface Chart')).toBeInTheDocument();
  });
});
