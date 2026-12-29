'use client';

import { memo, useMemo } from 'react';
import { CartesianGrid, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis } from 'recharts';
import { useRem } from '@/hooks/useRem';
import { smile } from '@/lib/smile';
import type { IVSurfacePoint } from '@/types';
import { axisTitle, grid, tick, tooltip } from './theme';

/** Round, evenly spaced ticks that always include spot (zero), plus the decimals they need. */
export function moneynessTicks(low: number, high: number): { ticks: number[]; decimals: number } {
  const rough = Math.max(Math.abs(low), high, Number.EPSILON) / 4;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const unit = rough / magnitude;
  const step = (unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 5 ? 5 : 10) * magnitude;
  const first = Math.ceil(low / step);
  const last = Math.floor(high / step);
  return {
    ticks: Array.from({ length: last - first + 1 }, (_, index) => (first + index) * step),
    // Ticks 0.2% apart must not all be written as "0%".
    decimals: Math.min(3, Math.max(0, -Math.floor(Math.log10(step * 100) + 1e-9))),
  };
}

/** Implied volatility against distance from spot: puts below it, calls above it. */
function IVSurfaceChartComponent({ data }: { data: IVSurfacePoint[] }) {
  const rem = useRem();
  const { puts, calls } = useMemo(() => smile(data), [data]);
  if (!puts.length && !calls.length) return <div className="empty">No option prices were usable for implied volatility.</div>;
  const { ticks, decimals } = moneynessTicks(Math.min(0, ...puts.map((point) => point.moneyness)), Math.max(0, ...calls.map((point) => point.moneyness)));
  return <ResponsiveContainer width="100%" height="100%">
    <ScatterChart margin={{ top: rem, right: rem * 1.5, bottom: rem * 1.4, left: 0 }}>
      <CartesianGrid {...grid} />
      <XAxis dataKey="moneyness" type="number" name="Distance from spot" ticks={ticks} domain={[(low: number) => Math.min(0, low), (high: number) => Math.max(0, high)]}
        tick={tick} tickLine={false} axisLine={{ stroke: 'var(--line)' }} tickFormatter={(value: number) => `${(value * 100).toFixed(decimals)}%`} label={{ ...axisTitle('Strike, distance from spot'), position: 'bottom', offset: 0 }} />
      <YAxis dataKey="iv" type="number" name="IV" width={rem * 4} tick={tick} tickLine={false} axisLine={false} tickFormatter={(value: number) => `${value.toFixed(0)}%`} />
      <Tooltip {...tooltip} formatter={(value, name) => name === 'IV' ? [`${Number(value).toFixed(2)}%`, 'IV'] : [`${(Number(value) * 100).toFixed(2)}%`, 'From spot']} />
      <ReferenceLine x={0} stroke="var(--spot)" label={{ value: 'Spot', fill: 'var(--spot)', fontSize: '0.93rem', position: 'insideTopLeft' }} />
      <Scatter isAnimationActive={false} name="Calls" data={calls} line={{ stroke: 'var(--pos)' }} fill="var(--pos)" shape="circle" />
      <Scatter isAnimationActive={false} name="Puts" data={puts} line={{ stroke: 'var(--neg)' }} fill="var(--neg)" shape="diamond" />
    </ScatterChart>
  </ResponsiveContainer>;
}

export const IVSurfaceChart = memo(IVSurfaceChartComponent);
