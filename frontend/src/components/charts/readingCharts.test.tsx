import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HiddenFlowsPanel } from '../dashboard/HiddenFlowsPanel';
import { EquityCurveChart } from './EquityCurveChart';
import { IVSkewChart } from './IVSkewChart';
import { IVSurfaceChart, moneynessTicks } from './IVSurfaceChart';
import { TechnicalOverlayChart } from './TechnicalOverlayChart';

vi.mock('@/hooks/useElementSize', () => ({ useElementSize: () => [vi.fn(), { width: 1000, height: 600, rem: 14 }] }));

const readout = (container: HTMLElement) => container.querySelector('.readout')!;

describe('price history', () => {
  const bars = Array.from({ length: 30 }, (_, index) => ({
    timestamp: `2026-11-${String(index + 1).padStart(2, '0')} 00:00:00-05:00`, close: 700 + index, atr: index < 14 ? null : 9.5, rsi: index < 14 ? null : 55,
    bb_upper: index < 19 ? null : 740, bb_mid: index < 19 ? null : 715, bb_lower: index < 19 ? null : 690,
  }));
  const all = ['ATR', 'RSI', 'BBANDS'];

  it('reads the latest bar until something is pointed at, then every value at that bar', () => {
    const { container } = render(<TechnicalOverlayChart data={bars} indicators={all} />);
    expect(readout(container)).toHaveTextContent('Latest, Nov 30, 2026');
    expect(readout(container)).toHaveTextContent('Close 729.00');
    expect(readout(container)).toHaveTextContent('Bands 690.00 to 740.00');
    fireEvent.pointerMove(screen.getByRole('slider'), { clientX: 1 });
    expect(readout(container)).toHaveTextContent('Nov 1, 2026Close 700.00Change —Bands —Average —RSI —ATR —');
    fireEvent.pointerLeave(screen.getByRole('slider'));
    expect(readout(container)).toHaveTextContent('Latest');
  });

  it('is read with the arrow keys, and says each bar aloud', () => {
    render(<TechnicalOverlayChart data={bars} indicators={all} label="SPY price history" />);
    const chart = screen.getByRole('slider', { name: 'SPY price history, 30 bars' });
    fireEvent.keyDown(chart, { key: 'ArrowLeft' });
    expect(chart).toHaveAttribute('aria-valuetext', expect.stringContaining('Nov 29, 2026, Close 728.00, Change +0.14%'));
    fireEvent.keyDown(chart, { key: 'ArrowLeft', shiftKey: true });
    expect(chart).toHaveAttribute('aria-valuenow', '19');
    fireEvent.keyDown(chart, { key: 'Home' });
    fireEvent.keyDown(chart, { key: 'ArrowLeft' });
    expect(chart).toHaveAttribute('aria-valuenow', '1');
    fireEvent.keyDown(chart, { key: 'Escape' });
    expect(chart).toHaveAttribute('aria-valuenow', '30');
  });

  it('marks the high, the low and the last close', () => {
    render(<TechnicalOverlayChart data={bars} indicators={all} />);
    expect(screen.getByText('729.00', { selector: 'text' })).toHaveClass('tag');
    expect(screen.getByText(/^High/)).toHaveTextContent('High 729.00, Nov 30');
    expect(screen.getByText(/^Low/)).toHaveTextContent('Low 700.00, Nov 1');
  });

  it('draws only what is switched on and was sent', () => {
    const { container, rerender } = render(<TechnicalOverlayChart data={bars} indicators={all} />);
    for (const title of ['RSI', 'ATR', 'Change from the bar before']) expect(screen.getByText(title, { selector: 'tspan' })).toBeInTheDocument();
    rerender(<TechnicalOverlayChart data={bars} indicators={['RSI']} layers={{ bands: true, moves: false, rsi: true, atr: true }} />);
    expect(screen.queryByText('ATR', { selector: 'tspan' })).not.toBeInTheDocument();
    expect(screen.queryByText('Change from the bar before', { selector: 'tspan' })).not.toBeInTheDocument();
    expect(readout(container)).not.toHaveTextContent('Bands');
    expect(readout(container)).toHaveTextContent('RSI 55.0');
  });

  it('keeps the bars in order and draws a single bar without breaking', () => {
    const { container } = render(<TechnicalOverlayChart data={[...bars].reverse()} indicators={all} />);
    expect(readout(container)).toHaveTextContent('Nov 30');
    const { container: single } = render(<TechnicalOverlayChart data={bars.slice(-1)} indicators={all} />);
    expect(single.innerHTML).not.toMatch(/NaN|Infinity/);
  });
});

describe('charm and vanna by strike', () => {
  it('keeps the price apart from a lone strike beside it', () => {
    const flows = { charm_flow: 1e6, vanna_flow: 0, net_hidden_flow: 1e6, charm_by_strike: { 5800: 1e6 }, vanna_by_strike: {} };
    const place = (spot: number) => {
      const { container, unmount } = render(<HiddenFlowsPanel data={flows} spot={spot} />);
      const found = [container.querySelector('line[stroke="var(--spot)"]')!, container.querySelector('text[text-anchor="middle"]')!].map((node) => Number(node.getAttribute('x1') ?? node.getAttribute('x')));
      unmount();
      return found;
    };
    const [price, strike] = place(5801);
    expect(price).toBeGreaterThan(strike + 100);
    const [same, middle] = place(5800);
    expect(same).toBe(middle);
  });
});

describe('volatility smile', () => {
  const chain = [
    { strike: 100, type: 'call', iv: 0.2, mid_price: 1.1, moneyness: 0 },
    { strike: 110, type: 'call', iv: 0.24, mid_price: 0.4, moneyness: 0.1 },
    { strike: 90, type: 'put', iv: 0.3, mid_price: 2, moneyness: -0.1 },
    { strike: 90, type: 'call', iv: 0.01, mid_price: 10, moneyness: -0.1 },
  ];

  it('walks the out-of-the-money strikes, puts below spot and calls above', () => {
    const onAt = vi.fn();
    render(<IVSurfaceChart data={chain} spot={100} at={-0.1} onAt={onAt} />);
    const chart = screen.getByRole('slider', { name: 'Volatility smile, 3 strikes' });
    expect(chart).toHaveAttribute('aria-valuetext', '90 put, −10.00% from the price, 30.0% volatility, priced 2.00');
    fireEvent.keyDown(chart, { key: 'ArrowRight' });
    expect(onAt).toHaveBeenLastCalledWith(0);
    fireEvent.blur(chart);
    expect(onAt).toHaveBeenLastCalledWith(null);
  });

  it('gives a put and a call at the price one stop, so the arrow keys get past them', () => {
    const onAt = vi.fn();
    const both = [...chain, { strike: 100, type: 'put', iv: 0.22, mid_price: 1.3, moneyness: 0 }];
    render(<IVSurfaceChart data={both} spot={100} at={0} onAt={onAt} />);
    const chart = screen.getByRole('slider');
    expect(chart).toHaveAttribute('aria-valuetext', '100 put, 0% from the price, 22.0% volatility, priced 1.30. 100 call, 0% from the price, 20.0% volatility, priced 1.10');
    fireEvent.keyDown(chart, { key: 'ArrowRight' });
    expect(onAt).toHaveBeenLastCalledWith(0.1);
  });

  it('uses the whole width when there are only puts', () => {
    const { container } = render(<IVSurfaceChart data={chain.slice(2, 3)} spot={100} />);
    expect(Number(container.querySelector('line[stroke="var(--spot)"]')!.getAttribute('x1'))).toBeGreaterThan(900);
  });

  it('marks the price, the implied move, and the strike under each distance', () => {
    render(<IVSurfaceChart data={chain} spot={100} move={{ strike: 100, cost: 3, percent: 3 }} />);
    expect(screen.getByText('100.00')).toBeInTheDocument();
    expect(screen.getByText('Implied move ±3.00%')).toBeInTheDocument();
    expect(screen.getByText('−10%').parentElement).toHaveTextContent('−10%90.0');
  });

  it('draws one side alone, and says so when there is nothing', () => {
    const { container } = render(<IVSurfaceChart data={chain.slice(1, 2)} spot={100} at={0.1} />);
    expect(container.innerHTML).not.toMatch(/NaN|Infinity/);
    render(<IVSurfaceChart data={[]} />);
    expect(screen.getByText(/no option prices were usable/i)).toBeInTheDocument();
  });

  it('anchors the ticks at spot with enough decimals to tell them apart', () => {
    const { ticks, decimals } = moneynessTicks(-0.19, 0.19);
    [-0.15, -0.1, -0.05, 0, 0.05, 0.1, 0.15].forEach((value, index) => expect(ticks[index]).toBeCloseTo(value));
    expect(decimals).toBe(0);
    expect(moneynessTicks(-0.004, 0.004).decimals).toBe(1);
  });
});

describe('put minus call', () => {
  const at = (strike: number, type: string, iv: number) => ({ strike, type, iv, mid_price: 1, moneyness: strike / 100 - 1 });
  const chain = [at(98, 'put', 0.24), at(99, 'put', 0.22), at(101, 'call', 0.2), at(102, 'call', 0.25)];

  it('says which way costs more at each distance', () => {
    const onAt = vi.fn();
    const { rerender } = render(<IVSkewChart data={chain} at={0.01} onAt={onAt} />);
    const chart = screen.getByRole('slider');
    expect(chart).toHaveAttribute('aria-valuetext', '1.00% from the price, falls cost 2.0 points more');
    fireEvent.keyDown(chart, { key: 'End' });
    rerender(<IVSkewChart data={chain} at={onAt.mock.lastCall![0]} onAt={onAt} />);
    expect(chart).toHaveAttribute('aria-valuetext', '2.00% from the price, rises cost 1.0 points more');
    expect(screen.getByText('Falls cost more')).toBeInTheDocument();
    expect(screen.getByText('Rises cost more')).toBeInTheDocument();
  });

  it('says so when there is nothing to compare', () => {
    render(<IVSkewChart data={chain.slice(0, 2)} />);
    expect(screen.getByText(/too few puts and calls/i)).toBeInTheDocument();
  });
});

describe('account value', () => {
  beforeEach(() => vi.clearAllMocks());
  const drawn = (curve: number[], timestamps?: string[]) => render(<EquityCurveChart equityCurve={curve} initialCash={100000} timestamps={timestamps} />).container;

  it('tells the same Eastern time apart on dates across a clock change', () => {
    const container = drawn([100000, 110000], ['2026-03-06T14:30:00Z', '2026-03-09T13:30:00Z']);
    expect(screen.getByText('Mar 6')).toBeInTheDocument();
    expect(screen.getByText('Mar 9')).toBeInTheDocument();
    expect(readout(container)).toHaveTextContent('At the end, Mar 9, 9:30 AM ET');
  });

  it('spaces bars by time, not by order', () => {
    const container = drawn([100000, 100100, 100200], ['2026-03-09T13:30:00Z', '2026-03-09T13:40:00Z', '2026-03-09T19:30:00Z']);
    fireEvent.pointerMove(screen.getByRole('slider'), { clientX: 300 });
    expect(readout(container)).toHaveTextContent('9:40 AM ET');
  });

  it('reads the value, the change since the start and the distance below the high', () => {
    const container = drawn([100000, 110000, 99000]);
    expect(readout(container)).toHaveTextContent('At the end, Bar 2Account $99,000.00Since the start −1.00%Below its high −10.00%');
    expect(container.innerHTML).not.toMatch(/NaN|Infinity/);
  });

  it('counts bars when there are no times, and says when there is nothing', () => {
    drawn([100000, 110000]);
    expect(screen.getByText('0')).toBeInTheDocument();
    expect(screen.getByText('1')).toBeInTheDocument();
    drawn([]);
    expect(screen.getByText('This run has no equity to plot.')).toBeInTheDocument();
  });
});
