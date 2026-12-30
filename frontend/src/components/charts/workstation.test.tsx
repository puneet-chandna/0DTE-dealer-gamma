import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Area, Line, LineChart, ReferenceLine, Scatter, XAxis, YAxis } from 'recharts';
import { IVSurfaceChart } from './IVSurfaceChart';
import { IVSkewChart } from './IVSkewChart';
import { EquityCurveChart } from './EquityCurveChart';
import { GammaDecayClock } from './GammaDecayClock';
import { HiddenFlowsPanel } from '../dashboard/HiddenFlowsPanel';
import { MomentumGauge } from './MomentumGauge';
import { GammaMagnetField } from '../dashboard/GammaMagnetField';
import type { GEXSnapshot } from '@/types';

vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: React.PropsWithChildren) => <div>{children}</div>,
  AreaChart: vi.fn(({ children }: React.PropsWithChildren) => <svg>{children}</svg>),
  LineChart: vi.fn(({ children }: React.PropsWithChildren) => <div>{children}</div>),
  ScatterChart: ({ children }: React.PropsWithChildren) => <div>{children}</div>,
  ComposedChart: ({ children }: React.PropsWithChildren) => <div>{children}</div>,
  Area: vi.fn(() => null), Scatter: vi.fn(() => null),
  Line: vi.fn(() => null), XAxis: vi.fn(() => null), YAxis: vi.fn(() => null),
  ReferenceLine: vi.fn(() => null), CartesianGrid: () => null, Tooltip: vi.fn(() => null),
}));

const snapshot: GEXSnapshot = {
  timestamp: '2026-03-30T19:30:00Z', spot_price: 100,
  net_gex: 1e9, total_call_gex: 2e9, total_put_gex: -1e9,
  zero_gamma_level: 100.5, dominant_strike: 100,
  gex_by_strike: { 98: 2e9, 102: -1e9 }, metrics: { zero_gamma_crossing_found: true },
};

beforeEach(() => vi.clearAllMocks());

describe('workstation chart coordinates', () => {
  it('puts spot at zero and draws only out-of-the-money options, puts below and calls above', () => {
    render(<IVSurfaceChart data={[
      { strike: 100, type: 'call', iv: 0.2, mid_price: 1, moneyness: 0 },
      { strike: 90, type: 'put', iv: 0.3, mid_price: 2, moneyness: -0.1 },
      { strike: 90, type: 'call', iv: 0.01, mid_price: 10, moneyness: -0.1 },
    ]} />);
    expect(vi.mocked(XAxis).mock.calls.at(-1)![0].label).toMatchObject({ value: 'Strike, distance from spot' });
    expect(vi.mocked(ReferenceLine).mock.calls.at(-1)![0].x).toBe(0);
    const series = Object.fromEntries(vi.mocked(Scatter).mock.calls.map(([props]) => [props.name, props.data]));
    expect(series.Calls).toEqual([{ strike: 100, iv: 20, moneyness: 0 }]);
    expect(series.Puts).toEqual([{ strike: 90, iv: 30, moneyness: -0.1 }]);
    expect(vi.mocked(Scatter).mock.calls.every(([props]) => props.isAnimationActive === false)).toBe(true);
  });

  it('anchors IV-smile ticks at ATM and keeps its label inside the plotting region', () => {
    render(<IVSurfaceChart data={[
      { strike: 81, type: 'put', iv: 0.2, mid_price: 1, moneyness: -0.19 },
      { strike: 119, type: 'call', iv: 0.3, mid_price: 2, moneyness: 0.19 },
    ]} />);
    const axis = vi.mocked(XAxis).mock.calls.at(-1)![0];
    expect(axis.ticks).toHaveLength(7);
    [-0.15, -0.1, -0.05, 0, 0.05, 0.1, 0.15].forEach((value, index) => expect(axis.ticks![index]).toBeCloseTo(value));
    expect(axis.tickFormatter!(0, 3)).toBe('0%');
    expect(vi.mocked(ReferenceLine).mock.calls.at(-1)![0]).toMatchObject({ x: 0, label: { position: 'insideTopLeft' } });
  });

  it('charts how much more a fall is priced than an equal rise, in points', () => {
    const at = (strike: number, type: string, iv: number) => ({ strike, type, iv, mid_price: 1, moneyness: strike / 100 - 1 });
    render(<IVSkewChart data={[at(98, 'put', 0.24), at(99, 'put', 0.22), at(101, 'call', 0.2), at(102, 'call', 0.19)]} />);
    const rows = vi.mocked(LineChart).mock.calls.at(-1)![0].data as { distance: number; skew: number }[];
    expect(rows.map((row) => row.skew.toFixed(1))).toEqual(['2.0', '5.0']);
    expect(vi.mocked(XAxis).mock.calls.at(-1)![0]).toMatchObject({ type: 'number', dataKey: 'distance' });
    expect(vi.mocked(Line).mock.calls.at(-1)![0].isAnimationActive).toBe(false);
  });

  it('says so when there is nothing to compare', () => {
    render(<IVSkewChart data={[]} />);
    expect(screen.getByText(/too few puts and calls/i)).toBeInTheDocument();
  });

  it('keeps nearby equity axis labels distinct and spaces actual timestamps numerically', () => {
    render(<EquityCurveChart equityCurve={[100000, 100250]} initialCash={100000} timestamps={['2026-03-30T14:00:00Z', '2026-03-30T15:00:00Z']} />);
    const axis = vi.mocked(YAxis).mock.calls.at(-1)![0];
    expect(axis.tickFormatter!(100000, 0)).not.toBe(axis.tickFormatter!(100250, 1));
    expect(vi.mocked(XAxis).mock.calls.at(-1)![0]).toMatchObject({ type: 'number', dataKey: 'time' });
    expect(vi.mocked(Area).mock.calls.at(-1)![0].isAnimationActive).toBe(false);
  });
});

describe('qualified static model panels', () => {
  it('uses the captured clock date and an uncapped fixed-volatility time factor', () => {
    const { container } = render(<GammaDecayClock data={snapshot} />);
    expect(screen.getByText(/volatility stays fixed and the option stays at the money/i)).toBeInTheDocument();
    expect(screen.getByText(/capture time, mar 30, 2026 3:30 pm et/i)).toBeInTheDocument();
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
    const { container } = render(<GammaMagnetField data={snapshot} />);
    expect(screen.getByText('Centre of positive gamma')).toBeInTheDocument();
    expect(screen.getByText('98.00')).toBeInTheDocument();
    expect(screen.getByText(/\+\$2.00B/)).toBeInTheDocument();
    expect(screen.getByText(/−\$1.00B/)).toBeInTheDocument();
    expect(screen.queryByText(/attractor|repeller|pull toward/i)).not.toBeInTheDocument();
    expect(container.querySelector('animate, filter')).toBeNull();
  });

  it('keeps an unavailable zero-gamma crossing explicit rather than showing a candidate price as a level', () => {
    render(<GammaMagnetField data={{ ...snapshot, metrics: { zero_gamma_crossing_found: false, zero_gamma_relation: 'above_range' } }} />);
    expect(screen.getByText('Above range')).toBeInTheDocument();
    expect(screen.queryByText('100.50')).not.toBeInTheDocument();
  });

  it('uses the preserved distance weights across positive levels and excludes negative GEX from the weighted level', () => {
    render(<GammaMagnetField data={{ ...snapshot, gex_by_strike: { 90: 1e9, 105: 2e9, 110: -3e9 } }} />);
    const weightA = 1e9 / Math.pow(15, 1.5);
    const weightB = 2e9 / Math.pow(10, 1.5);
    const weighted = (90 * weightA + 105 * weightB) / (weightA + weightB);
    expect(screen.getByText(weighted.toFixed(2))).toBeInTheDocument();
    expect(screen.getByText('50.0%')).toBeInTheDocument();
  });

  it('keeps signed hidden-flow dollars and score meaning visible without animated bars or a pulsing gauge', () => {
    const { container } = render(<>
      <HiddenFlowsPanel data={{ charm_flow: -1e6, vanna_flow: 2e6, net_hidden_flow: 1e6, charm_by_strike: {}, vanna_by_strike: {} }} />
      <MomentumGauge data={{ call_intensity: 1.2, put_intensity: 0.4, net_toxicity: 0.8, squeeze_score: 0.7 }} />
    </>);
    expect(screen.getByText('−$1.0M')).toBeInTheDocument();
    expect(screen.getByText('+$2.0M')).toBeInTheDocument();
    expect(screen.getByText(/the score is not a probability/i)).toBeInTheDocument();
    expect(container.querySelector('animate, [class*="duration-700"], [class*="animate-pulse"]')).toBeNull();
  });
});
