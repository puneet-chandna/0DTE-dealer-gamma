'use client';

import { memo, useMemo } from 'react';
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useRem } from '@/hooks/useRem';
import { pointTicks, skewByDistance } from '@/lib/smile';
import type { IVSurfacePoint } from '@/types';
import { moneynessTicks } from './IVSurfaceChart';
import { axisTitle, grid, tick, tooltip } from './theme';

/** How much more volatility a fall is priced with than an equal rise. */
function IVSkewChartComponent({ data }: { data: IVSurfacePoint[] }) {
  const rem = useRem();
  const rows = useMemo(() => skewByDistance(data), [data]);
  if (rows.length < 2) return <div className="empty">Too few puts and calls at matching distances to compare.</div>;
  const { ticks, decimals } = moneynessTicks(0, rows[rows.length - 1].distance);
  const points = pointTicks(rows.map((row) => row.skew));
  return <ResponsiveContainer width="100%" height="100%">
    <LineChart data={rows} margin={{ top: rem, right: rem * 1.5, bottom: rem * 1.4, left: 0 }}>
      <CartesianGrid {...grid} />
      <XAxis dataKey="distance" type="number" ticks={ticks} domain={[0, 'dataMax']} tick={tick} tickLine={false} axisLine={{ stroke: 'var(--line)' }} tickFormatter={(value: number) => `${(value * 100).toFixed(decimals)}%`} label={{ ...axisTitle('Size of the move, either way'), position: 'bottom', offset: 0 }} />
      <YAxis width={rem * 4} tick={tick} tickLine={false} axisLine={false} ticks={points.ticks} domain={[points.ticks[0], points.ticks[points.ticks.length - 1]]} tickFormatter={(value: number) => value.toFixed(points.decimals).replace('-', '−')} />
      <Tooltip {...tooltip} labelFormatter={(distance) => `${(Number(distance) * 100).toFixed(2)}% from spot`} formatter={(value) => [`${Number(value).toFixed(2)} points`, 'Put minus call']} />
      <ReferenceLine y={0} stroke="var(--text-3)" />
      <Line isAnimationActive={false} type="linear" dataKey="skew" stroke="var(--text)" strokeWidth={1.75} dot={false} activeDot={{ r: 4, fill: 'var(--text)' }} />
    </LineChart>
  </ResponsiveContainer>;
}

export const IVSkewChart = memo(IVSkewChartComponent);
