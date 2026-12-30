import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { HedgingCascadeSimulator } from './HedgingCascadeSimulator';
import type { GEXSnapshot } from '@/types';

const snapshot = (gex: number, spot = 100): GEXSnapshot => ({
  timestamp: '2026-03-30T16:00:00Z',
  net_gex: gex,
  total_call_gex: Math.max(gex, 0),
  total_put_gex: Math.min(gex, 0),
  zero_gamma_level: 100,
  spot_price: spot,
  dominant_strike: 100,
  gex_by_strike: { 100: gex },
  metrics: {},
});

function moveSlider(move: number) {
  fireEvent.change(screen.getByRole('slider'), { target: { value: move } });
}

function summaryValue(label: string) {
  return screen.getByText(label).parentElement!;
}

describe('HedgingCascadeSimulator', () => {
  it.each([
    [1e6, 1, 'Dealers sell $1M'],
    [1e6, -1, 'Dealers buy $1M'],
    [-1e6, 1, 'Dealers buy $1M'],
    [-1e6, -1, 'Dealers sell $1M'],
  ])('shows the hedge sign and dollar units for GEX %s and move %s', (gex, move, action) => {
    render(<HedgingCascadeSimulator data={snapshot(gex)} />);
    moveSlider(move);

    // At S=100, GEX=$1M per 1% move: a one-point move needs a $1M opposite hedge.
    expect(screen.getByText(action)).toBeInTheDocument();
  });

  it.each([
    [1e9, 1, '0.67×', '+0.7 pts', 'Hedging takes from the move'],
    [1e9, -1, '0.67×', '−0.7 pts', 'Hedging takes from the move'],
    [-1e9, 1, '1.98×', '+2.0 pts', 'Hedging adds to the move'],
    [-1e9, -1, '1.98×', '−2.0 pts', 'Hedging adds to the move'],
  ])('sums signed impacts for GEX %s and move %s', (gex, move, ratio, total, status) => {
    render(<HedgingCascadeSimulator data={snapshot(gex)} />);
    moveSlider(move);

    // Feedback is ±0.5: 1 ± .5 + .25 ± .125 + .0625 ± .03125 + .015625.
    expect(within(summaryValue('Against the first move')).getByText(ratio)).toBeInTheDocument();
    expect(within(summaryValue('After hedging')).getByText(total)).toBeInTheDocument();
    expect(screen.getByText(status)).toBeInTheDocument();
  });

  it('opens on a half percent move so there is an answer to read', () => {
    render(<HedgingCascadeSimulator data={snapshot(1e9, 6000)} />);
    expect(screen.getByRole('slider')).toHaveValue('30');
    expect(screen.getByText('After hedging')).toBeInTheDocument();
  });

  it('leaves out rounds that would only print as zero', () => {
    render(<HedgingCascadeSimulator data={snapshot(1e9, 6000)} />);
    // The heading, the first move and one round of hedging.
    expect(screen.getAllByRole('row')).toHaveLength(3);
    expect(screen.getByText(/later rounds move price by less than 0\.1 points/i)).toBeInTheDocument();
  });

  it('names the shock slider and announces its unit', () => {
    render(<HedgingCascadeSimulator data={snapshot(1e6)} />);
    const slider = screen.getByRole('slider', { name: 'If SPX moves by' });
    expect(slider).toHaveAttribute('aria-valuetext', '+1 points');
    fireEvent.change(slider, { target: { value: -1 } });
    expect(slider).toHaveAttribute('aria-valuetext', '-1 points');
  });

  it('sums snapshot GEX without reweighting it by strike distance', () => {
    const data = snapshot(1e6, 200);
    data.gex_by_strike = { 100: 2e6, 300: -1e6 };
    render(<HedgingCascadeSimulator data={data} />);
    moveSlider(2);
    // Two points is 1% of S=200: the net $1M/1% exposure requires a $1M sell hedge.
    expect(screen.getByText('Dealers sell $1M')).toBeInTheDocument();
  });

  it('shows no trade for zero GEX and an unchanged shock', () => {
    render(<HedgingCascadeSimulator data={snapshot(0)} />);
    moveSlider(1);
    expect(screen.getByText('No hedge needed')).toBeInTheDocument();
    expect(within(summaryValue('After hedging')).getByText('+1.0 pts')).toBeInTheDocument();
  });

  it('jumps to a common move and says where price would be', () => {
    render(<HedgingCascadeSimulator data={{ ...snapshot(-1e9, 6000), zero_gamma_level: 6040, metrics: { zero_gamma_crossing_found: true } }} />);
    expect(screen.getByText('to 6,030')).toBeInTheDocument();
    moveSlider(40);
    expect(screen.getByText('to 6,040')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '+1%' }));
    expect(screen.getByRole('slider')).toHaveValue('60');
    expect(screen.getByRole('button', { name: '+1%' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('to 6,060, past zero gamma')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '−1%' }));
    expect(screen.getByText('to 5,940')).toBeInTheDocument();
  });

  it('does not classify nonconvergent feedback as ordinary damping', () => {
    render(<HedgingCascadeSimulator data={snapshot(4e9)} />);
    moveSlider(1);
    expect(screen.getByText(/^unstable/i)).toBeInTheDocument();
    expect(screen.queryByText('Hedging takes from the move')).not.toBeInTheDocument();
  });

  it('keeps zero shocks idle', () => {
    render(<HedgingCascadeSimulator data={snapshot(1e9)} />);
    moveSlider(0);
    expect(screen.queryByText('After hedging')).not.toBeInTheDocument();
    expect(screen.getByText(/drag the slider/i)).toBeInTheDocument();
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_VALUE])('does not display unsafe model results for GEX %s', (gex) => {
    render(<HedgingCascadeSimulator data={snapshot(gex)} />);
    moveSlider(1);
    expect(screen.getByText(/cannot be simulated|drag the slider/i)).toBeInTheDocument();
    expect(screen.queryByText('After hedging')).not.toBeInTheDocument();
  });

  it.each([0, -100, Number.NaN, Number.POSITIVE_INFINITY])('rejects unusable spot %s', (spot) => {
    render(<HedgingCascadeSimulator data={snapshot(1e6, spot)} />);
    moveSlider(1);
    expect(screen.getByText(/cannot be simulated|drag the slider/i)).toBeInTheDocument();
    expect(screen.queryByText('After hedging')).not.toBeInTheDocument();
  });
});
