import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readMap } from '@/lib/dealerMap';
import { NOW, activity, dealerMap, fit } from '@/test/flow';
import type { GEXSnapshot } from '@/types';
import DealerFlowsPage from './page';

const feed = vi.hoisted(() => ({ dashboard: {} as Record<string, unknown>, map: {} as Record<string, unknown>, activity: {} as Record<string, unknown> }));
vi.mock('@/hooks/useDashboardData', () => ({ useDashboardData: () => feed.dashboard }));
vi.mock('@/hooks/useFlow', () => ({ useDealerMap: () => feed.map, useActivity: () => feed.activity }));
vi.mock('@/hooks/usePricePath', () => ({ usePricePath: () => ({ path: [{ minutes: 690, value: 7290 }, { minutes: 750, value: 7300 }], netGex: [], earlier: null }) }));
vi.mock('@/hooks/useRefresh', () => ({ useRefresh: () => vi.fn() }));
vi.mock('@/hooks/useElementSize', () => ({ useElementSize: () => [vi.fn(), { width: 1000, height: 400, rem: 14 }] }));

const snapshot = {
  timestamp: new Date(NOW).toISOString(), provider: 'tradier', spot_price: 7300, total_call_gex: 1e9, total_put_gex: -3e9, net_gex: -2e9,
  zero_gamma_level: 7320, dominant_strike: 7300, gex_by_strike: {}, metrics: {}, advanced_analytics: null,
} as GEXSnapshot;
const region = (name: string) => screen.getByRole('region', { name });
const map = () => screen.getByRole('group', { name: /^Gamma map\. Move/ });

describe('Dealer flows', () => {
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    feed.dashboard = { gexData: snapshot, isLoading: false, isStale: false, error: null, lastUpdateTime: NOW };
    feed.map = { field: readMap(dealerMap()), ended: false, isPending: false, error: null };
    feed.activity = { data: activity() };
  });

  it.each([
    [{}, /^capture: dec 30, 2026 12:30 pm et/i],
    [{ is_replay_data: 'true' }, /^replay capture: dec 30, 2026 12:30 pm et/i],
    [{ is_persisted_fallback: true }, /^stored capture: dec 30, 2026 12:30 pm et/i],
  ])('says where the capture came from and when, for %j', (metrics, label) => {
    feed.dashboard = { ...feed.dashboard, gexData: { ...snapshot, metrics } };
    render(<DealerFlowsPage />);
    expect(screen.getByText(/source: tradier/i)).toBeInTheDocument();
    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it('starts with what the map says about now', () => {
    render(<DealerFlowsPage />);
    expect(map()).toHaveAccessibleDescription('Dealers push moves along at this price. If SPX fell 20 points now, they would sell about $200M. If it rose 20, they would buy about $200M.');
    expect(within(region('Gamma map')).getByText('7,300', { selector: '.tag' })).toBeInTheDocument();
    expect(within(region('Gamma map')).getByText('Zero gamma')).toBeInTheDocument();
  });

  it('reads the map wherever it is pointed at, ahead and in the past', () => {
    render(<DealerFlowsPage />);
    const says = () => region('Gamma map').querySelector('.map-says')!;
    fireEvent.keyDown(map(), { key: 'ArrowRight', shiftKey: true });
    fireEvent.keyDown(map(), { key: 'ArrowRight', shiftKey: true });
    fireEvent.keyDown(map(), { key: 'ArrowUp' });
    expect(says()).toHaveTextContent(/^7,310 by 1:00 PM: dealers would have bought about \$80M\. That pushes the move along\.$/);
    fireEvent.keyDown(map(), { key: 'Escape' });
    expect(says()).toHaveTextContent(/^Dealers push moves along/);
    fireEvent.pointerMove(map(), { clientX: 5, clientY: 100 });
    expect(says()).toHaveTextContent('11:30 AM: SPX was at 7,290, where hedging pushed moves along.');
    fireEvent.pointerLeave(map());
    expect(says()).toHaveTextContent(/^Dealers push moves along/);
  });

  it('shows the whole day when asked', () => {
    const { hedge, still, times } = dealerMap();
    feed.map = { ...feed.map, field: readMap(dealerMap({ now: times[9], first_ahead: 9, hedge: hedge.slice(3), still: still.map((row) => row.slice(3)) })) };
    render(<DealerFlowsPage />);
    expect(region('Gamma map')).not.toHaveTextContent(/1[01]:\d\d AM/);
    fireEvent.click(screen.getByRole('button', { name: 'Whole day' }));
    expect(screen.getByRole('button', { name: 'Whole day' })).toHaveAttribute('aria-pressed', 'true');
    expect(region('Gamma map')).toHaveTextContent(/1[01]:\d\d AM/);
  });

  it('puts the trading pace in numbers and words', () => {
    render(<DealerFlowsPage />);
    const pane = region('Hawkes activity');
    expect(within(pane).getByRole('row', { name: /^Calls/ })).toHaveTextContent('Calls1,0001.0×60%');
    expect(within(pane).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['7,300 put48.4K', '7,310 call12.1K']);
    expect(within(pane).getByText('Yahoo reports trades about 15 minutes late.')).toBeInTheDocument();
    const chart = within(pane).getByRole('slider', { name: 'Contracts traded a minute' });
    expect(chart.querySelectorAll('rect')).toHaveLength(6);
    fireEvent.keyDown(chart, { key: 'End' });
    expect(pane.querySelector('.says')).toHaveTextContent('12:30 PM: 1,200 call and 14.0K put contracts a minute. The model expected 1,100 and 1,100.');
  });

  it('says what time alone would make dealers trade', () => {
    render(<DealerFlowsPage />);
    const pane = region('If price stands still');
    expect(pane.querySelector('.says')).toHaveTextContent('Even if the price does not move, dealers would have sold about $140M by the close, because options lose value as time passes.');
    fireEvent.keyDown(within(pane).getByRole('slider'), { key: 'Home' });
    fireEvent.keyDown(within(pane).getByRole('slider'), { key: 'ArrowRight' });
    expect(pane.querySelector('.says')).toHaveTextContent('By 1:00 PM dealers would have sold about $20M. With volatility a point higher, they would have sold about $15M, and a point lower, sold about $25M.');
  });

  it('counts before there is a model, and draws no line it does not have', () => {
    feed.activity = { data: activity({ known_minutes: 3, delay_minutes: 0 }, { call: null, put: null }) };
    render(<DealerFlowsPage />);
    const pane = region('Hawkes activity');
    expect(within(pane).getByText(/needs 30 minutes to learn the usual pace and has 3/)).toBeInTheDocument();
    expect(within(pane).getByRole('row', { name: /^Puts/ })).toHaveTextContent('Puts14.0K——');
    expect(pane.querySelectorAll('svg path')).toHaveLength(0);
    expect(within(pane).queryByText(/minutes late/)).not.toBeInTheDocument();
  });

  it('shows a finished session as one that is over', () => {
    feed.map = { ...feed.map, ended: true, field: readMap(dealerMap({ now: dealerMap().closes_at, first_ahead: 13, hedge: [dealerMap().prices.map(() => 0)], still: [[0], [0], [0]] })) };
    render(<DealerFlowsPage />);
    expect(screen.getByText('This session is over.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Whole day' })).not.toBeInTheDocument();
    expect(within(region('If price stands still')).getByText(/no time left to pass/)).toBeInTheDocument();
    expect(document.body.innerHTML).not.toMatch(/NaN|Infinity/);
  });

  it('keeps the last capture on screen when a refresh fails, and says so', () => {
    feed.dashboard = { ...feed.dashboard, error: 'Timed out.' };
    render(<DealerFlowsPage />);
    expect(screen.getByRole('alert')).toHaveTextContent('The last refresh failed, so this is the capture before it. Timed out.');
    expect(region('Gamma map')).toBeInTheDocument();
  });

  it('says so when only the gamma map could not be refreshed', () => {
    feed.map = { ...feed.map, error: new Error('Timed out.') };
    render(<DealerFlowsPage />);
    expect(screen.getByRole('alert')).toHaveTextContent('The last refresh of the gamma map failed, so this is the one from 12:30 PM. Timed out.');
    expect(region('Gamma map')).toBeInTheDocument();
  });

  it('keeps pointing at the same time when a refresh leaves fewer of them', () => {
    const { rerender } = render(<DealerFlowsPage />);
    const pane = region('If price stands still');
    fireEvent.keyDown(within(pane).getByRole('slider'), { key: 'End' });
    expect(pane.querySelector('.says')).toHaveTextContent(/^By 4:00 PM/);
    const { hedge, still, times } = dealerMap();
    feed.map = { ...feed.map, field: readMap(dealerMap({ now: times[9], first_ahead: 9, hedge: hedge.slice(3), still: still.map((row) => row.slice(3)) })) };
    rerender(<DealerFlowsPage />);
    expect(pane.querySelector('.says')).toHaveTextContent(/^By 4:00 PM dealers would have sold about/);
    expect(within(pane).getByRole('slider')).toHaveAttribute('aria-valuenow', '5');
    expect(pane.innerHTML).not.toMatch(/NaN|Infinity/);
  });

  it('keeps the expected pace in view when it is above every bar', () => {
    const busy = fit({ usual: 9000, expected: [30_000, 28_000, 26_000], ahead: Array.from({ length: 31 }, () => 25_000) });
    feed.activity = { data: activity({}, { call: busy }) };
    render(<DealerFlowsPage />);
    const line = region('Hawkes activity').querySelector('svg path')!.getAttribute('d')!;
    const heights = [...line.matchAll(/[ ,](-?[\d.]+)(?=[A-Z]|$)/g)].map(([, y]) => Number(y));
    expect(heights.length).toBeGreaterThan(3);
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(0);
  });

  it('says when trades are made up, still being counted or could not be read', () => {
    feed.activity = { data: activity({ is_synthetic: true }) };
    const { rerender } = render(<DealerFlowsPage />);
    const pane = region('Hawkes activity');
    expect(within(pane).getByText('The demo made these trades up.')).toBeInTheDocument();
    feed.activity = { data: undefined, error: null };
    rerender(<DealerFlowsPage />);
    expect(within(pane).getByRole('status')).toHaveTextContent('Counting today’s trades');
    feed.activity = { data: undefined, error: new Error('Timed out.') };
    rerender(<DealerFlowsPage />);
    expect(within(pane).getByRole('status')).toHaveTextContent('The trades could not be read. Timed out. Try again');
  });

  it('says why there is no map, and offers the demo', () => {
    feed.map = { field: null, ended: false, isPending: false, error: new Error('Yahoo returned no usable quotes.') };
    render(<DealerFlowsPage />);
    expect(screen.getByText('No market data right now')).toBeInTheDocument();
    expect(screen.getByText('Yahoo returned no usable quotes.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /demo/i })).toBeInTheDocument();
  });

  it('says it is working before the first map', () => {
    feed.map = { field: null, ended: false, isPending: true, error: null };
    render(<DealerFlowsPage />);
    expect(screen.getByText('Pricing the rest of the session')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /demo/i })).not.toBeInTheDocument();
  });
});
