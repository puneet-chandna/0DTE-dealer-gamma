import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import DealerFlowsPage from './page';
import { useHawkesHistory } from '@/stores/hawkesHistoryStore';
import type { AdvancedAnalytics, GEXSnapshot, HawkesState } from '@/types';

const feed = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('@/hooks/useDashboardData', () => ({ useDashboardData: () => feed.value }));
vi.mock('@/hooks/useRefresh', () => ({ useRefresh: () => vi.fn() }));
vi.mock('@/hooks/useElementSize', () => ({ useElementSize: () => [vi.fn(), { width: 1000, height: 400, rem: 14 }] }));

// 12:30 PM in New York, half way through the day but for 15 minutes.
const snapshot: GEXSnapshot = {
  timestamp: '2026-12-30T17:30:00.000Z', provider: 'tradier', spot_price: 7305,
  total_call_gex: 1e9, total_put_gex: -3e9, net_gex: -2e9, zero_gamma_level: 7318, dominant_strike: 7300,
  gex_by_strike: { 7290: -4e8, 7300: -1.6e9, 7310: 3e8, 7320: 1e8, 7340: -1e8 }, metrics: { zero_gamma_crossing_found: true }, advanced_analytics: null,
};
const hawkes: HawkesState = { call_intensity: 0.2, put_intensity: 0.6, net_toxicity: -0.4, squeeze_score: 0.8, baseline_ready: true, event_count: 8, provider_mode: 'tradier_rich', confidence_score: 0.9 };
const analytics: AdvancedAnalytics = {
  smoothed_net_gex: null, hawkes,
  charm_vanna: { charm_flow: 1.2e7, vanna_flow: -4e6, net_hidden_flow: 8e6, charm_by_strike: { 7290: 2e6, 7300: 1e7, 7310: 0 }, vanna_by_strike: { 7290: 0, 7300: -5e6, 7310: 1e6 } },
};
const show = (over: Partial<GEXSnapshot> = {}, rest: Record<string, unknown> = {}) => {
  feed.value = { gexData: { ...snapshot, ...over }, isLoading: false, isStale: false, error: null, ...rest };
  return render(<DealerFlowsPage />);
};
const tool = (name: string) => screen.getByRole('region', { name });

describe('Dealer flows', () => {
  beforeEach(() => useHawkesHistory.setState({ bySource: {} }));

  it.each([
    [{}, /^capture: dec 30, 2026 12:30 pm et/i],
    [{ is_replay_data: 'true' }, /^replay capture: dec 30, 2026 12:30 pm et/i],
    [{ is_persisted_fallback: true }, /^stored capture: dec 30, 2026 12:30 pm et/i],
  ])('says where the capture came from and when, for %j', (metrics, label) => {
    show({ metrics: metrics as GEXSnapshot['metrics'] });
    expect(screen.getByText(/source: tradier/i)).toBeInTheDocument();
    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it('shows every tool at once, with the numbers they start from', () => {
    show({ advanced_analytics: analytics });
    for (const name of ['Gamma field', 'Hawkes activity', 'What if price moves', 'Gamma through the day', 'If price stands still']) expect(tool(name)).toBeInTheDocument();
    const facts = document.querySelector('.key')!;
    expect(facts).toHaveTextContent('Net GEX−$2.00Bhedging adds to moves');
    expect(facts).toHaveTextContent('Zero gamma7,318.0013 points above price');
    expect(facts).toHaveTextContent('Largest strike7,30064.0% of all gamma');
    expect(facts).toHaveTextContent('Time to the close3h 30m');
    expect(facts).toHaveTextContent('Gamma against 9:301.36×');
  });

  it('says so when a capture has no activity or time and volatility figures', () => {
    show();
    expect(within(tool('Hawkes activity')).getByText(/saved without these figures/i)).toBeInTheDocument();
    expect(within(tool('If price stands still')).getByText(/saved without these figures/i)).toBeInTheDocument();
  });

  it('discloses figures the demo made up, and only those', () => {
    const { unmount } = show({ advanced_analytics: analytics, metrics: { advanced_analytics_synthetic: true } });
    expect(screen.getByText(/made by the demo here/i)).toBeInTheDocument();
    unmount();
    show({ advanced_analytics: analytics });
    expect(screen.queryByText(/made by the demo/i)).not.toBeInTheDocument();
  });

  it('keeps the last capture on screen when a refresh fails, and says so', () => {
    show({}, { error: 'Timed out.' });
    expect(screen.getByRole('alert')).toHaveTextContent('The last refresh failed, so this is the capture before it. Timed out.');
    expect(tool('Gamma field')).toBeInTheDocument();
  });

  it('offers the demo when there is no data', () => {
    feed.value = { gexData: null, isLoading: false, isStale: false, error: 'No session.' };
    render(<DealerFlowsPage />);
    expect(screen.getByText('No market data right now')).toBeInTheDocument();
    expect(screen.getByText('No session.')).toBeInTheDocument();
  });

  it('fills the Hawkes chart as captures arrive', () => {
    show({ advanced_analytics: analytics });
    const pane = tool('Hawkes activity');
    expect(within(pane).getByText(/each new capture adds a bar/i)).toBeInTheDocument();
    act(() => { for (let index = 0; index < 3; index += 1) useHawkesHistory.getState().record('live:yfinance', { ...snapshot, timestamp: new Date(Date.parse(snapshot.timestamp) + index * 30_000).toISOString(), advanced_analytics: { ...analytics, hawkes: { ...hawkes, call_intensity: 0.1 * (index + 1) } } }); });
    const chart = within(pane).getByRole('slider', { name: 'Hawkes activity, 3 captures' });
    expect(chart).toHaveAttribute('aria-valuetext', '12:31:00 PM ET, Calls 0.30, Puts 0.60, Squeeze 80');
    expect(chart.querySelectorAll('g > rect')).toHaveLength(6);
    fireEvent.keyDown(chart, { key: 'Home' });
    expect(pane.querySelector('.readout')).toHaveTextContent('12:30:00 PMCalls 0.10Puts 0.60Squeeze 80');
  });

  it('draws strikes by size and reads whichever one is pointed at', () => {
    show();
    const pane = tool('Gamma field');
    const chart = within(pane).getByRole('slider', { name: 'Gamma by strike near the price' });
    expect(chart.querySelectorAll('.body')).toHaveLength(5);
    expect(within(pane).getByText('7,305.00')).toHaveClass('tag');
    expect(within(pane).getByText('Zero gamma 7,318.00')).toBeInTheDocument();
    // The price is below zero gamma and the total is negative, so that side is the one that adds to moves.
    expect(within(pane).getByText('Hedging adds to moves')).toHaveAttribute('text-anchor', 'start');
    expect(within(pane).getByText('Hedging absorbs moves')).toHaveAttribute('text-anchor', 'end');
    fireEvent.keyDown(chart, { key: 'Home' });
    expect(pane.querySelector('.readout')).toHaveTextContent('7,290 strikeGEX −$400MShare of all 16.0%15 points below price');
    fireEvent.keyDown(chart, { key: 'ArrowRight' });
    expect(chart).toHaveAttribute('aria-valuetext', '7,300, −$1.60B, 64.0%, 5 points below price');
  });

  it('keeps the crosshair on its strike when a new capture adds one below it', () => {
    const { rerender } = show();
    const chart = () => within(tool('Gamma field')).getByRole('slider');
    fireEvent.keyDown(chart(), { key: 'Home' });
    feed.value = { ...feed.value, gexData: { ...snapshot, gex_by_strike: { ...snapshot.gex_by_strike, 7280: 2e8 } } };
    rerender(<DealerFlowsPage />);
    expect(chart()).toHaveAttribute('aria-valuetext', expect.stringMatching(/^7,290/));
  });

  it('reads gamma at any time of day, against the open', () => {
    show();
    const chart = within(tool('Gamma through the day')).getByRole('slider');
    fireEvent.keyDown(chart, { key: 'Home' });
    expect(chart).toHaveAttribute('aria-valuetext', '9:30 AM, 6h 30m left, gamma 1.00× that at 9:30');
    fireEvent.keyDown(chart, { key: 'End' });
    expect(chart).toHaveAttribute('aria-valuetext', '3:55 PM, 0h 5m left, gamma 8.83× that at 9:30');
  });

  it('splits what stands still by strike, and adds up the one pointed at', () => {
    show({ advanced_analytics: analytics });
    const pane = tool('If price stands still');
    expect(pane.querySelector('.trio')).toHaveTextContent('30 minutes pass+$12MVolatility falls 1 pt−$4.0MTogether+$8.0M');
    const chart = within(pane).getByRole('slider');
    fireEvent.keyDown(chart, { key: 'Home' });
    fireEvent.keyDown(chart, { key: 'ArrowRight' });
    expect(pane.querySelector('.trio')).toHaveTextContent('30 minutes pass+$10MVolatility falls 1 pt−$5.0MTogether+$5.0M');
    expect(within(pane).getByText('At the 7,300 strike')).toBeInTheDocument();
  });

  it('never prints NaN for a capture with broken numbers', () => {
    show({ advanced_analytics: { ...analytics, hawkes: { ...hawkes, squeeze_score: Number.NaN } }, zero_gamma_level: Number.NaN, gex_by_strike: { 7300: Number.NaN, 7310: 1e8 } });
    expect(document.body.textContent).not.toMatch(/NaN|Infinity/);
    expect(document.body.innerHTML).not.toMatch(/="[^"]*NaN/);
  });
});
