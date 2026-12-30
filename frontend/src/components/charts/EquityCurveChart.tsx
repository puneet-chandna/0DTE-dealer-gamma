'use client';

import { memo, useMemo } from 'react';
import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useRem } from '@/hooks/useRem';
import { formatMarketTimestamp } from '@/lib/utils';
import { grid, tick, tooltip } from './theme';

const easternStamp = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' });
const easternTime = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' });
const easternDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' });
const dollars = (value: number) => `$${value.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

interface EquityCurveChartProps { equityCurve: number[]; initialCash: number; timestamps?: string[] }

/** Account value through the run, green above the starting cash and red below it. */
function EquityCurveChartComponent({ equityCurve, initialCash, timestamps }: EquityCurveChartProps) {
  const rem = useRem();
  const hasTimestamps = timestamps?.length === equityCurve.length && timestamps.every((timestamp) => Number.isFinite(Date.parse(timestamp)));
  const rows = useMemo(() => equityCurve.map((equity, index) => ({ time: hasTimestamps ? Date.parse(timestamps![index]) : index, equity })), [equityCurve, hasTimestamps, timestamps]);
  if (!rows.length) return <div className="empty">This run has no equity to plot.</div>;
  // One session needs only the time. The heading above already gives the date.
  const oneDay = hasTimestamps && easternDay.format(rows[0].time) === easternDay.format(rows[rows.length - 1].time);
  const color = rows[rows.length - 1].equity >= initialCash ? 'var(--gain)' : 'var(--loss)';
  return <ResponsiveContainer width="100%" height="100%">
    <AreaChart data={rows} margin={{ top: rem, right: rem * 1.5, bottom: 0, left: 0 }}>
      <CartesianGrid {...grid} />
      <XAxis dataKey="time" type="number" scale={hasTimestamps ? 'time' : 'linear'} domain={['dataMin', 'dataMax']} tick={tick} tickMargin={rem * 0.4} height={rem * 2.4} tickLine={false} axisLine={{ stroke: 'var(--line)' }} minTickGap={rem * 3} interval="preserveStartEnd"
        tickFormatter={(value: number | string) => hasTimestamps ? (oneDay ? easternTime : easternStamp).format(new Date(value)) : String(value)} />
      <YAxis domain={['auto', 'auto']} width={rem * 7} tick={tick} tickLine={false} axisLine={false} tickFormatter={dollars} />
      <Tooltip {...tooltip} formatter={(value) => [dollars(Number(value)), 'Equity']} labelFormatter={(label) => hasTimestamps ? formatMarketTimestamp(new Date(Number(label)).toISOString()) ?? String(label) : `Bar ${label}`} />
      <ReferenceLine y={initialCash} stroke="var(--text-3)" label={{ value: 'Starting cash', fill: 'var(--text-2)', fontSize: '0.93rem', position: 'insideBottomRight' }} />
      <Area isAnimationActive={false} type="linear" dataKey="equity" baseValue={initialCash} stroke={color} strokeWidth={1.75} fill={color} fillOpacity={0.1} dot={false} activeDot={{ r: 4, fill: color }} />
    </AreaChart>
  </ResponsiveContainer>;
}

export const EquityCurveChart = memo(EquityCurveChartComponent);
