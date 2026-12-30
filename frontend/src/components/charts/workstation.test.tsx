import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { GammaDecayClock } from './GammaDecayClock';
import { HiddenFlowsPanel } from '../dashboard/HiddenFlowsPanel';
import { MomentumGauge } from './MomentumGauge';
import { FlowFacts } from '../dashboard/FlowFacts';
import { GammaMagnetField } from '../dashboard/GammaMagnetField';
import type { GEXSnapshot } from '@/types';

const snapshot: GEXSnapshot = {
  timestamp: '2026-03-30T19:30:00Z', spot_price: 100,
  net_gex: 1e9, total_call_gex: 2e9, total_put_gex: -1e9,
  zero_gamma_level: 100.5, dominant_strike: 100,
  gex_by_strike: { 98: 2e9, 102: -1e9 }, metrics: { zero_gamma_crossing_found: true },
};

describe('qualified static model panels', () => {
  it('uses the captured clock date and an uncapped fixed-volatility time factor', () => {
    const { container } = render(<GammaDecayClock data={snapshot} />);
    expect(screen.getByText('Now, 3:30 PM')).toBeInTheDocument();
    expect(screen.getByText('3.61×')).toBeInTheDocument();
    expect(screen.queryByText(/danger|critical|stable|dies to zero/i)).not.toBeInTheDocument();
    expect(container.querySelector('animate')).toBeNull();
  });

  it('treats a zero hidden-flow scenario as no net adjustment', () => {
    render(<HiddenFlowsPanel data={{ charm_flow: 0, vanna_flow: 0, net_hidden_flow: 0, charm_by_strike: {}, vanna_by_strike: {} }} />);
    expect(screen.getByText(/no net adjustment/i)).toBeInTheDocument();
    expect(screen.queryByText(/dealers would (buy|sell)/i)).not.toBeInTheDocument();
  });

  it('keeps the final seconds distinguishable from expiry', () => {
    render(<GammaDecayClock data={{ ...snapshot, timestamp: '2026-10-16T19:59:59Z' }} />);
    expect(screen.getByText('<1m')).toBeInTheDocument();
    expect(screen.getByText('152.97×')).toBeInTheDocument();
    expect(screen.getByRole('slider')).toHaveAttribute('aria-valuetext', '4:00 PM, <1m left, gamma 152.97× that at 9:30');
  });

  it.each(['invalid', '2026-03-30T13:00:00Z', '2026-03-29T19:30:00Z'])('keeps the time factor unavailable outside a valid weekday illustration: %s', (timestamp) => {
    render(<GammaDecayClock data={{ ...snapshot, timestamp }} />);
    expect(screen.getByText(/outside regular hours/i)).toBeInTheDocument();
    expect(screen.queryByText(/NaN|Infinity/)).not.toBeInTheDocument();
  });

  it('counts down to the early close the server reports', () => {
    render(<GammaDecayClock data={{ ...snapshot, timestamp: '2026-11-27T17:00:00Z', metrics: { ...snapshot.metrics, minutes_to_close: 60 } }} />);
    expect(screen.getByText('1h 0m')).toBeInTheDocument();
    expect(screen.getByText('1.87×')).toBeInTheDocument();
  });

  it('does not report zero gamma at or after the assumed close', () => {
    render(<GammaDecayClock data={{ ...snapshot, timestamp: '2026-03-30T20:00:00Z' }} />);
    expect(screen.getByText(/outside regular hours/i)).toBeInTheDocument();
    expect(screen.queryByText('0.00×')).not.toBeInTheDocument();
  });

  it('renders signed concentration and preserves the original positive-GEX weighting without prediction or motion', () => {
    const { container } = render(<><FlowFacts data={snapshot} /><GammaMagnetField data={snapshot} /></>);
    expect(screen.getByText('Centre of positive gamma')).toBeInTheDocument();
    expect(screen.getByText('98.00')).toBeInTheDocument();
    expect(screen.getByText(/\+\$2.00B/)).toBeInTheDocument();
    expect(screen.getByText(/−\$1.00B/)).toBeInTheDocument();
    expect(screen.queryByText(/attractor|repeller|pull toward/i)).not.toBeInTheDocument();
    expect(container.querySelector('animate, filter')).toBeNull();
  });

  it('keeps an unavailable zero-gamma crossing explicit rather than showing a candidate price as a level', () => {
    render(<FlowFacts data={{ ...snapshot, metrics: { zero_gamma_crossing_found: false, zero_gamma_relation: 'above_range' } }} />);
    expect(screen.getByText('Above range')).toBeInTheDocument();
    expect(screen.queryByText('100.50')).not.toBeInTheDocument();
  });

  it('uses the preserved distance weights across positive levels and excludes negative GEX from the weighted level', () => {
    const data = { ...snapshot, gex_by_strike: { 90: 1e9, 105: 2e9, 110: -3e9 } };
    render(<><FlowFacts data={data} /><GammaMagnetField data={data} /></>);
    const weightA = 1e9 / Math.pow(15, 1.5);
    const weightB = 2e9 / Math.pow(10, 1.5);
    const weighted = (90 * weightA + 105 * weightB) / (weightA + weightB);
    expect(screen.getByText(weighted.toFixed(2))).toBeInTheDocument();
    expect(screen.getByText('50.0%')).toBeInTheDocument();
  });

  it('keeps signed hidden-flow dollars visible without animated bars or a pulsing gauge', () => {
    const { container } = render(<>
      <HiddenFlowsPanel data={{ charm_flow: -1e6, vanna_flow: 2e6, net_hidden_flow: 1e6, charm_by_strike: {}, vanna_by_strike: {} }} />
      <MomentumGauge data={{ call_intensity: 1.2, put_intensity: 0.4, net_toxicity: 0.8, squeeze_score: 0.7 }} />
    </>);
    expect(screen.getByText('−$1.0M')).toBeInTheDocument();
    expect(screen.getByText('+$2.0M')).toBeInTheDocument();
    expect(container.querySelector('animate, [class*="duration-700"], [class*="animate-pulse"]')).toBeNull();
  });
});
