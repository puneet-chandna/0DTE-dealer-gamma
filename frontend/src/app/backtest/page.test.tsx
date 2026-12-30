import type { ReactNode } from 'react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';

import BacktestPage from './page';
import type { useVectorbtBacktest } from '@/hooks/useAnalyticsData';
import type { DataProviderInfo, VectorBTBacktestResult } from '@/types';

const sampleResult: VectorBTBacktestResult = {
  total_return: 0.1,
  sharpe_ratio: 1.5,
  sortino_ratio: 1.8,
  calmar_ratio: 1.2,
  max_drawdown: -0.05,
  total_trades: 8,
  winning_trades: 5,
  losing_trades: 3,
  win_rate: 0.625,
  profit_factor: 1.9,
  avg_trade_return: 0.012,
  best_trade: 0.04,
  worst_trade: -0.01,
  avg_trade_duration_minutes: 36,
  start_date: '2025-01-01T09:30:00-05:00',
  end_date: '2025-03-01T15:55:00-05:00',
  equity_curve: [100000, 102500, 110000],
};

const { mockUseUIStore, mockUseVectorbtBacktest } = vi.hoisted(() => ({
  mockUseUIStore: vi.fn(() => ({
    demoModeEnabled: false,
    selectedProvider: 'yfinance',
    availableProviders: [] as DataProviderInfo[],
  })),
  mockUseVectorbtBacktest: vi.fn<
    (params: Parameters<typeof useVectorbtBacktest>[0], enabled: boolean) =>
      Pick<ReturnType<typeof useVectorbtBacktest>, 'data' | 'isLoading' | 'error' | 'isFetching'>
  >(() => ({
    data: undefined,
    isLoading: false,
    error: null,
    isFetching: false,
  })),
}));

vi.mock('@/components/charts', () => ({
  ChartErrorBoundary: ({ children }: { children: ReactNode }) => <>{children}</>,
  EquityCurveChart: () => <div>Equity Curve Chart</div>,
}));

vi.mock('@/hooks/useAnalyticsData', () => ({
  useVectorbtBacktest: (params: Parameters<typeof useVectorbtBacktest>[0], enabled: boolean) =>
    mockUseVectorbtBacktest(params, enabled),
}));

vi.mock('@/stores/uiStore', () => ({
  useUIStore: mockUseUIStore,
}));

describe('BacktestPage reviewer demo validation', () => {
  it('defaults to today and blocks invalid allocation before submitting', () => {
    render(<BacktestPage />);
    expect(screen.getByLabelText('From')).toHaveValue('2026-03-30');
    expect(screen.getByLabelText('To')).toHaveValue('2026-03-30');
    fireEvent.change(screen.getByLabelText(/cash per trade/i), { target: { value: '101' } });
    fireEvent.click(screen.getByRole('button', { name: /run backtest/i }));
    expect(mockUseVectorbtBacktest).toHaveBeenLastCalledWith(null, false);
  });
  it('shows captured instrument, coverage, assumptions and undefined risk ratios', () => {
    mockUseVectorbtBacktest.mockReturnValue({ data: {
      ...sampleResult, sharpe_ratio: null, profit_factor: null,
      closed_trades: 7, open_trades: 1, initial_cash: 100000,
      fees: 0.0025, slippage: 0.001, position_size: 0.5, execution_delay_bars: 2,
      provenance: { provider: 'yfinance', requested_symbol: 'SPX', actual_instrument: 'SPY',
        is_proxy: true, data_kind: 'captured', sample_count: 120,
        actual_start: '2025-01-06T09:31:00-05:00', actual_end: '2025-01-06T11:30:00-05:00',
        quality_limitations: ['Source quote freshness is unknown.'], calculation_versions: ['v2'],
      },
    }, isLoading: false, isFetching: false, error: null });
    render(<BacktestPage />);
    fireEvent.click(screen.getByRole('button', { name: /run backtest/i }));
    expect(screen.getByText(/SPY.*SPX proxy/)).toBeInTheDocument();
    expect(screen.getByText(/120 captured observations/)).toBeInTheDocument();
    expect(screen.getByText(/source quote freshness is unknown/i)).toBeInTheDocument();
    expect(screen.getAllByText('—')).toHaveLength(2);
    expect(screen.getByText('Trades closed, open').closest('dt')!.nextSibling).toHaveTextContent('7, 1');
  });

  it('marks edited controls as a draft while keeping results tied to the submitted run', () => {
    render(<BacktestPage />);
    fireEvent.click(screen.getByRole('button', { name: /run backtest/i }));
    fireEvent.change(screen.getByLabelText(/starting cash/i), { target: { value: '200000' } });
    expect(screen.getByText(/settings changed since this run/i)).toBeInTheDocument();
    expect(mockUseVectorbtBacktest).toHaveBeenLastCalledWith(expect.objectContaining({ initial_cash: 100000 }), true);
    expect(screen.getByText('Equity Curve Chart')).toBeInTheDocument();
  });

  it('does not present zero closed-trade statistics as measured returns', () => {
    mockUseVectorbtBacktest.mockReturnValue({ data: { ...sampleResult, closed_trades: 0, open_trades: 1 }, isLoading: false, isFetching: false, error: null });
    render(<BacktestPage />);
    fireEvent.click(screen.getByRole('button', { name: /run backtest/i }));
    expect(screen.getByText(/no trade closed, so there are no trade statistics/i)).toBeInTheDocument();
    for (const label of ['Win rate', 'Best trade', 'Worst trade', 'Average hold']) {
      expect(screen.getByText(label).closest('dt')!.nextSibling).toHaveTextContent('—');
    }
  });

  it('always shows the deepest fall as a loss, whichever sign it arrives with', () => {
    for (const max_drawdown of [0.05, -0.05]) {
      mockUseVectorbtBacktest.mockReturnValue({ data: { ...sampleResult, max_drawdown }, isLoading: false, isFetching: false, error: null });
      const { unmount } = render(<BacktestPage />);
      fireEvent.click(screen.getByRole('button', { name: /run backtest/i }));
      expect(screen.getByText('−5.00%')).toHaveClass('minus');
      expect(screen.getByText('−5.00%').parentElement).toHaveClass('money');
      unmount();
    }
  });

  it('says what the settings would do before the first run, and runs them from there', () => {
    render(<BacktestPage />);
    fireEvent.change(screen.getByLabelText('Buy below ($B)'), { target: { value: '-2' } });
    expect(screen.getByText(/nothing has been run yet/i).parentElement).toHaveTextContent('buys when net GEX falls below −$2.00B, sells when it rises above $0, and starts with $100,000');
    fireEvent.click(screen.getByRole('button', { name: 'Run with these settings' }));
    expect(mockUseVectorbtBacktest).toHaveBeenLastCalledWith(expect.objectContaining({ entry_threshold: -2e9 }), true);
  });

  it('checks the settings from either button', () => {
    render(<BacktestPage />);
    fireEvent.change(screen.getByLabelText('Starting cash ($)'), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Run with these settings' }));
    expect(mockUseVectorbtBacktest).not.toHaveBeenCalledWith(expect.objectContaining({ initial_cash: 0 }), true);
    expect(screen.getByText(/nothing has been run yet/i)).toBeInTheDocument();
  });

  it('keeps the results in place while a run is on its way, without old numbers', () => {
    mockUseVectorbtBacktest.mockImplementation((params) => ({ data: undefined, isLoading: params !== null, isFetching: params !== null, error: null }));
    render(<BacktestPage />);
    fireEvent.click(screen.getByRole('button', { name: /run backtest/i }));
    expect(screen.getByRole('region', { name: 'Run statistics' })).toHaveTextContent('Waiting for the run');
    expect(screen.getByText('Running the backtest')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Run statistics' })).queryByText(/\d/)).not.toBeInTheDocument();
  });

  it('shows the return in money and the trades won against lost', () => {
    render(<BacktestPage />);
    fireEvent.click(screen.getByRole('button', { name: /run backtest/i }));
    expect(screen.getByText('+10.00%')).toHaveClass('plus');
    expect(screen.getByText('Made $10,000.00')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '5 won, 3 lost' })).toBeInTheDocument();
  });

  it('shows no results beside a run that failed', () => {
    mockUseVectorbtBacktest.mockReturnValue({ data: sampleResult, isLoading: false, isFetching: false, error: new Error('No captures for those dates.') });
    render(<BacktestPage />);
    fireEvent.click(screen.getByRole('button', { name: /run backtest/i }));
    expect(screen.getByRole('alert')).toHaveTextContent('No captures for those dates.');
    expect(screen.queryByRole('region', { name: 'Run statistics' })).not.toBeInTheDocument();
  });

  it('says why nothing was bought and reruns with levels that net GEX did reach', () => {
    mockUseVectorbtBacktest.mockReturnValue({ data: { ...sampleResult, total_trades: 0, closed_trades: 0, open_trades: 0, net_gex_low: 0, net_gex_high: 4e9 }, isLoading: false, isFetching: false, error: null });
    render(<BacktestPage />);
    fireEvent.click(screen.getByRole('button', { name: /run backtest/i }));
    expect(screen.getByText(/stayed between \$0 and \+\$4\.00B, so it never fell below −\$1\.00B/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Run again with +$1.00B and +$3.00B' }));
    expect(mockUseVectorbtBacktest).toHaveBeenLastCalledWith(expect.objectContaining({ entry_threshold: 1e9, exit_threshold: 3e9 }), true);
    expect(screen.getByLabelText('Buy below ($B)')).toHaveValue(1);
  });

  it('submits fees and execution delay with the frozen run parameters', () => {
    render(<BacktestPage />);
    fireEvent.change(screen.getByLabelText('Fee (%)'), { target: { value: '0.25' } });
    fireEvent.change(screen.getByLabelText(/bars before a fill/i), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: /run backtest/i }));
    expect(mockUseVectorbtBacktest).toHaveBeenLastCalledWith(expect.objectContaining({
      fees: 0.0025, execution_delay_bars: 3,
    }), true);
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-30T16:00:00Z'));
    mockUseUIStore.mockReturnValue({
      demoModeEnabled: false,
      selectedProvider: 'yfinance',
      availableProviders: [] as DataProviderInfo[],
    });
    mockUseVectorbtBacktest.mockImplementation(
      (params: { start_date: string; end_date: string } | null, enabled: boolean) => ({
        data:
          enabled &&
          params?.start_date === '2026-03-30' &&
          params?.end_date === '2026-03-30'
            ? sampleResult
            : undefined,
        isLoading: false,
        error: null,
        isFetching: false,
      })
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows an inline warning for future dates and re-enables the run once the range is valid again', () => {
    render(<BacktestPage />);

    const endDateInput = screen.getByLabelText('To');
    const runButton = screen.getByRole('button', { name: /run backtest/i });

    fireEvent.change(endDateInput, { target: { value: '2026-03-31' } });

    expect(screen.getByText(/that date is in the future/i)).toBeInTheDocument();
    expect(runButton).toBeDisabled();

    fireEvent.change(endDateInput, { target: { value: '2026-03-30' } });

    expect(screen.queryByText(/that date is in the future/i)).not.toBeInTheDocument();
    expect(runButton).not.toBeDisabled();
  });

  it('clears stale results and the chart when the user enters a future date after a successful run', () => {
    render(<BacktestPage />);

    fireEvent.click(screen.getByRole('button', { name: /run backtest/i }));

    expect(screen.getByText('Equity Curve Chart')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('To'), {
      target: { value: '2026-03-31' },
    });

    expect(screen.getByText(/that date is in the future/i)).toBeInTheDocument();
    expect(
      screen.getByText(/nothing has been run yet/i)
    ).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Run statistics' })).not.toBeInTheDocument();
    expect(screen.queryByText('Equity Curve Chart')).not.toBeInTheDocument();
  });

  it('defaults weekend demo runs to the backend’s latest eligible weekday', () => {
    vi.setSystemTime(new Date('2026-10-18T16:00:00Z'));
    mockUseUIStore.mockReturnValue({ demoModeEnabled: true, selectedProvider: 'yfinance', availableProviders: [] });
    render(<BacktestPage />);
    expect(mockUseVectorbtBacktest).toHaveBeenLastCalledWith(expect.objectContaining({ start_date: '2026-10-16', end_date: '2026-10-16' }), true);
  });

  it('uses the current New York date for demo auto-submit', () => {
    vi.setSystemTime(new Date('2024-12-30T16:00:00Z'));
    mockUseUIStore.mockReturnValue({
      demoModeEnabled: true,
      selectedProvider: 'yfinance',
      availableProviders: [] as DataProviderInfo[],
    });

    render(<BacktestPage />);

    expect(screen.queryByText(/that date is in the future/i)).not.toBeInTheDocument();
    expect(mockUseVectorbtBacktest).toHaveBeenLastCalledWith(expect.objectContaining({start_date: '2024-12-30', end_date: '2024-12-30'}), true);
  });
});
