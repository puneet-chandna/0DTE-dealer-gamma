import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PriceLadder, namedStrikes, strikesWithGamma, type PriceLadderProps } from './PriceLadder';

vi.mock('@/hooks/useElementSize', () => ({ useElementSize: () => [{ current: null }, { width: 1400, height: 800, rem: 14 }] }));

const chain = Array.from({ length: 81 }, (_, index) => ({ strike: 7000 + index * 10, gex: Math.abs(index - 40) > 20 ? 0 : (index % 2 ? -1e9 : 2e9) }));
const props: PriceLadderProps = {
  strikes: chain, spot: 7403.5, zeroGamma: 7391.25, range: 'near', onRangeChange: vi.fn(),
  path: [{ minutes: 575, value: 7400 }, { minutes: 580, value: 7402 }, { minutes: 640, value: 7403.5 }],
  netGex: [{ minutes: 640, value: 1.5e9 }],
};
const shownStrikes = () => within(screen.getByRole('table')).getAllByRole('row').slice(1).map((row) => Number(row.firstChild!.textContent));

describe('PriceLadder', () => {
  it('describes the chart in words and marks the exact price and level', () => {
    render(<PriceLadder {...props} />);
    expect(screen.getByRole('img', { name: /price 7403\.50, zero gamma 7391\.25/i })).toBeInTheDocument();
    expect(screen.getByText('7,403.50')).toBeInTheDocument();
    expect(screen.getByText('Zero gamma 7,391.25')).toBeInTheDocument();
  });

  it('names the day when the lines are from an earlier session', () => {
    const { rerender } = render(<PriceLadder {...props} />);
    expect(screen.getByText('Price today')).toBeInTheDocument();
    rerender(<PriceLadder {...props} day="2026-12-29" />);
    expect(screen.getByText('Price on Dec 29')).toBeInTheDocument();
    expect(screen.getByText('Net GEX on Dec 29')).toBeInTheDocument();
  });

  it('leaves the level out when there is none', () => {
    render(<PriceLadder {...props} zeroGamma={null} />);
    expect(screen.queryByText(/^Zero gamma/)).not.toBeInTheDocument();
  });

  it('centres on spot, and the wide range stops where gamma does', () => {
    const { rerender } = render(<PriceLadder {...props} />);
    const near = shownStrikes();
    expect(near.length).toBeLessThan(25);
    expect(near).toContain(7400);
    fireEvent.click(screen.getByRole('button', { name: 'All with gamma' }));
    expect(props.onRangeChange).toHaveBeenCalledWith('all');
    rerender(<PriceLadder {...props} range="all" />);
    expect([Math.min(...shownStrikes()), Math.max(...shownStrikes())]).toEqual([7200, 7600]);
  });

  it.each(['near', 'all'] as const)('keeps a high between two strikes inside the plot (%s)', (range) => {
    const onlyAtSpot = chain.map((point) => ({ ...point, gex: Math.abs(point.strike - 7400) <= 40 ? point.gex : 0 }));
    const { container } = render(<PriceLadder {...props} strikes={onlyAtSpot} range={range} path={[{ minutes: 575, value: 7400 }, { minutes: 576, value: 7568 }, { minutes: 577, value: 7403.5 }]} />);
    const tops = container.querySelector('polyline')!.getAttribute('points')!.split(' ').map((point) => Number(point.split(',')[1]));
    expect(Math.min(...tops)).toBeGreaterThan(Number(container.querySelector('#ladder-clip rect')!.getAttribute('y')));
  });

  it('still holds the day when only the extra margin does not fit', () => {
    const { container } = render(<PriceLadder {...props} path={[{ minutes: 575, value: 7400 }, { minutes: 576, value: 7635 }, { minutes: 577, value: 7403.5 }]} />);
    const tops = container.querySelector('polyline')!.getAttribute('points')!.split(' ').map((point) => Number(point.split(',')[1]));
    expect(Math.min(...tops)).toBeGreaterThan(Number(container.querySelector('#ladder-clip rect')!.getAttribute('y')));
  });

  it('shows as much of a wide day as fits, not only the rows the bars need', () => {
    const { rerender } = render(<PriceLadder {...props} />);
    const quiet = shownStrikes();
    rerender(<PriceLadder {...props} path={[{ minutes: 575, value: 7010 }, { minutes: 580, value: 7780 }, { minutes: 640, value: 7403.5 }]} />);
    expect(shownStrikes().length).toBeGreaterThan(quiet.length * 1.5);
    expect(shownStrikes()).toEqual(expect.arrayContaining(quiet));
  });

  it('follows a new capture', () => {
    const { rerender } = render(<PriceLadder {...props} />);
    rerender(<PriceLadder {...props} strikes={chain.map((point) => ({ ...point, gex: -point.gex }))} />);
    expect(within(screen.getByRole('table')).getByRole('row', { name: '7400 −$2.00B' })).toBeInTheDocument();
  });

  it('breaks the price line where nothing was recorded', () => {
    const { container } = render(<PriceLadder {...props} />);
    const lines = [...container.querySelectorAll('polyline')].map((line) => line.getAttribute('points')!.split(' ').length);
    expect(lines).toEqual([2]);
  });

  it('shows the reason instead of an empty plot', () => {
    render(<PriceLadder {...props} strikes={[]} empty={<p>No market data right now</p>} />);
    expect(screen.getByText('No market data right now')).toBeInTheDocument();
  });
});

describe('strike labels', () => {
  it('never lets two labels touch and always names the largest strike', () => {
    const strikes = [{ strike: 1, gex: 1 }, { strike: 2, gex: 9 }, { strike: 3, gex: -5 }, { strike: 9, gex: 0 }];
    expect([...namedStrikes(strikes, (price) => price * 10, 15)].sort()).toEqual([2, 9]);
  });

  it('keeps the whole chain when almost no strike has gamma', () => {
    const quiet = chain.map((point, index) => ({ ...point, gex: index === 40 ? 1e9 : 0 }));
    expect(strikesWithGamma(quiet)).toHaveLength(81);
  });
});
