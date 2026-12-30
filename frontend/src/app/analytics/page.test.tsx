import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';

import AnalyticsPage from './page';
import type { DataProviderInfo } from '@/types';

const { mockUseUIStore, mockIV, mockHistory } = vi.hoisted(() => ({
  mockHistory: vi.fn(),
  mockIV: { data: { spot_price: 5000, count: 0, surface: [], skew: [], provenance: { provider: 'tradier', actual_instrument: 'SPY', requested_symbol: 'SPY', is_proxy: false, data_kind: 'captured', sample_count: 0, quality_limitations: [], calculation_versions: [] } }, error: null as Error | null, isLoading: false, refetch: vi.fn() },
  mockUseUIStore: vi.fn(() => ({
    selectedProvider: 'tradier',
    availableProviders: [] as DataProviderInfo[],
    toggleDemoMode: vi.fn(),
  })),
}));

vi.mock('@/components/charts', () => ({
  ChartErrorBoundary: ({ children }: { children: ReactNode }) => <>{children}</>,
  IVSurfaceChart: ({ onAt }: { onAt: (at: number) => void }) => <div>IV Surface Chart<button onClick={() => onAt(0)}>Point at the price</button><button onClick={() => onAt(0.01)}>Point above</button></div>,
  IVSkewChart: () => <div>IV Skew Chart</div>,
  TechnicalOverlayChart: ({ layers }: { layers: Record<string, boolean> }) => <div>Technical Overlay Chart<span data-testid="layers">{Object.keys(layers).filter((name) => layers[name]).join(' ')}</span></div>,
}));

vi.mock('@/hooks/useAnalyticsData', () => ({
  useIVSurface: () => mockIV,
  useTechnicalIndicators: mockHistory,
  useRiskFreeRate: () => ({
    data: { rate_pct: 4.5, is_fallback: false, source: 'FRED' },
  }),
}));

vi.mock('@/stores/uiStore', () => ({
  useUIStore: mockUseUIStore,
}));

describe('AnalyticsPage provider gating', () => {
  beforeEach(() => { mockIV.error = null; mockHistory.mockReturnValue({ data: { data: [], indicators: ['ATR', 'RSI', 'BBANDS'] }, isLoading: false, error: null }); });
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

describe('AnalyticsPage key numbers and layers', () => {
  const day = (index: number, close: number) => ({ timestamp: `2026-12-${String(index + 1).padStart(2, '0')}T00:00:00-05:00`, close, atr: 7, rsi: 61.2, bb_upper: 720, bb_mid: 700, bb_lower: 680 });
  const bars = Array.from({ length: 22 }, (_, index) => day(index, 700));
  const option = (type: string, moneyness: number, iv: number) => ({ type, strike: 5000 * (1 + moneyness), moneyness, iv, mid_price: 10 });
  const number = (name: string) => screen.getByText(name, { selector: '.key dt *' }).closest('dt')!.nextSibling;

  beforeEach(() => {
    mockIV.error = null;
    mockHistory.mockReturnValue({ data: { data: [...bars.slice(0, -1), day(21, 710)], count: 22, indicators: ['ATR', 'RSI', 'BBANDS'] }, isLoading: false, error: null });
    mockIV.data.surface = [option('put', -0.01, 0.22), option('put', 0, 0.15), option('call', 0, 0.15), option('call', 0.01, 0.2)] as never[];
  });
  afterEach(() => { mockIV.data.surface = []; localStorage.clear(); });

  it('works each one out from the quotes and bars on screen', () => {
    render(<AnalyticsPage />);
    expect(number('Implied volatility')).toHaveTextContent('15.0%');
    expect(number('Implied move')).toHaveTextContent('±0.40%±20.00 by expiry');
    expect(number('Put minus call')).toHaveTextContent('+2.0');
    expect(number('3-month change')).toHaveTextContent('+1.43%from 700.00');
    expect(number('Place in the bands')).toHaveTextContent('75%');
    expect(number('RSI')).toHaveTextContent('61.2');
    expect(number('ATR')).toHaveTextContent('0.99%7.00 a bar');
  });

  it('shows a dash for whatever cannot be worked out, and no stale volatility after a failure', () => {
    mockIV.error = new Error('Provider refused refresh');
    mockHistory.mockReturnValue({ data: undefined, isLoading: true, error: null });
    render(<AnalyticsPage />);
    for (const name of ['Implied volatility', 'Implied move', 'Put minus call', 'Realised volatility', '3-month change', 'Place in the bands', 'RSI', 'ATR']) expect(number(name)).toHaveTextContent('—');
    expect(screen.getByText('Loading price history')).toBeInTheDocument();
  });

  it('counts realised volatility in days even when the chart shows hours', () => {
    render(<AnalyticsPage />);
    fireEvent.click(screen.getByRole('button', { name: '1h' }));
    expect(mockHistory).toHaveBeenCalledWith('SPY', '3mo', '1h', 'ATR,RSI,BBANDS');
    expect(mockHistory).toHaveBeenLastCalledWith('SPY', '3mo', '1d', 'ATR,RSI,BBANDS', true);
  });

  it('works realised volatility out from the daily bars, never from the hours on screen', () => {
    const answer = (closes: number[]) => ({ data: { data: closes.map((close, index) => day(index, close)), count: closes.length, indicators: ['ATR', 'RSI', 'BBANDS'] }, isLoading: false, error: null });
    const [still, moving] = [Array(22).fill(700), Array.from({ length: 22 }, (_, index) => 700 + (index % 2) * 10)];
    mockHistory.mockImplementation((_symbol, _period, interval) => answer(interval === '1d' ? moving : still));
    render(<AnalyticsPage />);
    const shown = number('Realised volatility')!.textContent;
    expect(shown).toMatch(/^[1-9]/);
    fireEvent.click(screen.getByRole('button', { name: '1h' }));
    expect(number('Realised volatility')).toHaveTextContent(shown!);
    mockHistory.mockImplementation((_symbol, _period, interval) => (interval === '1d' ? { data: undefined, isLoading: false, error: new Error('No days') } : answer(moving)));
    fireEvent.click(screen.getByRole('button', { name: '1wk' }));
    expect(number('Realised volatility')).toHaveTextContent('—');
  });

  it('reads the put and the call when both stand exactly at the price', () => {
    mockIV.data.surface = [option('put', 0, 0.22), option('call', 0, 0.2), option('call', 0.01, 0.2)] as never[];
    render(<AnalyticsPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Point at the price' }));
    expect(screen.getByRole('region', { name: 'Volatility smile' })).toHaveTextContent('5000, at the price: put 22.0% priced 10.00, call 20.0% priced 10.00.');
  });

  it('stays on the nearest strike when new quotes move it', () => {
    const { rerender } = render(<AnalyticsPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Point above' }));
    expect(screen.getByRole('region', { name: 'Volatility smile' })).toHaveTextContent('5050 call, 1.00% above: 20.0%');
    mockIV.data = { ...mockIV.data, surface: [option('put', -0.012, 0.22), option('call', 0.008, 0.19)] as never[] };
    rerender(<AnalyticsPage />);
    expect(screen.getByRole('region', { name: 'Volatility smile' })).toHaveTextContent('5040 call, 0.80% above: 19.0%');
  });

  it('explains every number in words', () => {
    render(<AnalyticsPage />);
    expect(screen.getByRole('button', { name: 'What these mean' })).toHaveAttribute('popovertarget', 'key-meanings');
    expect(document.getElementById('key-meanings')!.querySelectorAll('dt')).toHaveLength(8);
  });

  it('hides a layer, and remembers it', () => {
    const { unmount } = render(<AnalyticsPage />);
    expect(screen.getByTestId('layers')).toHaveTextContent('bands moves rsi atr');
    fireEvent.click(within(screen.getByRole('group', { name: 'Show on the chart' })).getByRole('button', { name: 'RSI' }));
    expect(screen.getByTestId('layers')).toHaveTextContent('bands moves atr');
    expect(within(screen.getByRole('group', { name: 'Show on the chart' })).getByRole('button', { name: 'RSI' })).toHaveAttribute('aria-pressed', 'false');
    unmount();
    expect(JSON.parse(localStorage.getItem('rehedge-analytics-view')!).state.layers).toEqual({ bands: true, moves: true, rsi: false, atr: true });
    render(<AnalyticsPage />);
    expect(screen.getByTestId('layers')).toHaveTextContent('bands moves atr');
    fireEvent.click(within(screen.getByRole('group', { name: 'Show on the chart' })).getByRole('button', { name: 'RSI' }));
  });
});
