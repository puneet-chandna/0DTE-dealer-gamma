'use client';

import { memo, useMemo, type ReactNode } from 'react';
import { Area, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useRem } from '@/hooks/useRem';
import { formatMarketTimestamp } from '@/lib/utils';
import type { TechnicalIndicatorPoint } from '@/types';
import { grid, tick, tooltip, timeTicks } from './theme';

const NAMES: Record<string, string> = { close: 'Close', bbUpper: 'Upper band', bbMid: '20-bar average', bbLower: 'Lower band', atr: 'ATR', rsi: 'RSI' };
const stamp = (value: unknown) => formatMarketTimestamp(new Date(Number(value)).toISOString()) ?? '';

interface Row { time: number; close: number; atr: number | null; rsi: number | null; bbUpper: number | null; bbMid: number | null; bbLower: number | null; bbRange?: [number, number] }

/** Price, RSI and ATR in their own strips on one time axis, so no scale is shared by accident. */
function TechnicalOverlayChartComponent({ data, indicators }: { data: TechnicalIndicatorPoint[]; indicators: string[] }) {
  const rem = useRem();
  const rows = useMemo<Row[]>(() => data
    .map((point) => ({
      time: Date.parse(point.timestamp), close: point.close, atr: point.atr, rsi: point.rsi,
      bbUpper: point.bb_upper, bbMid: point.bb_mid, bbLower: point.bb_lower,
      bbRange: point.bb_upper !== null && point.bb_lower !== null ? [point.bb_lower, point.bb_upper] as [number, number] : undefined,
    }))
    .filter((row) => Number.isFinite(row.time))
    .sort((a, b) => a.time - b.time), [data]);
  const formatTime = useMemo(() => timeTicks(rows.map((row) => row.time)), [rows]);

  if (!rows.length) return <div className="empty">No price history for this choice.</div>;
  const has = (name: string) => indicators.includes(name);
  if (indicators.length && rows.every((row) => row.atr === null && row.rsi === null && row.bbMid === null)) {
    return <div className="empty">
      <strong>More observations are needed before ATR, RSI, and Bollinger Bands can be plotted</strong>
      <p>Choose a longer period or a shorter bar.</p>
    </div>;
  }

  const strips = [has('RSI') && 'rsi', has('ATR') && 'atr'].filter(Boolean) as ('rsi' | 'atr')[];
  const strip = (children: ReactNode, last: boolean) => <ResponsiveContainer width="100%" height="100%">
    <ComposedChart data={rows} syncId="technical" margin={{ top: rem * 0.6, right: rem * 1.5, bottom: 0, left: 0 }}>
      <CartesianGrid {...grid} />
      <XAxis dataKey="time" type="number" scale="time" domain={['dataMin', 'dataMax']} hide={!last} tick={tick} tickLine={false} axisLine={{ stroke: 'var(--line)' }} tickFormatter={formatTime} interval="preserveStartEnd" minTickGap={rem * 3} />
      <Tooltip {...tooltip} labelFormatter={stamp} formatter={(value, name) => [typeof value === 'number' ? value.toFixed(2) : '—', NAMES[String(name)] ?? String(name)]} />
      {children}
    </ComposedChart>
  </ResponsiveContainer>;

  return <div className="strips">
    <div className="strip main">
      <h3>Close{has('BBANDS') && <span className="muted"> with Bollinger bands</span>}</h3>
      <div className="inner">{strip(<>
        <YAxis width={rem * 4.6} domain={['auto', 'auto']} tick={tick} tickLine={false} axisLine={false} />
        {has('BBANDS') && <>
          <Area isAnimationActive={false} type="linear" dataKey="bbRange" stroke="none" fill="var(--text)" fillOpacity={0.06} tooltipType="none" />
          <Line isAnimationActive={false} type="linear" dataKey="bbUpper" stroke="var(--text-3)" strokeWidth={1} dot={false} />
          <Line isAnimationActive={false} type="linear" dataKey="bbMid" stroke="var(--text-3)" strokeWidth={1} strokeOpacity={0.6} dot={false} />
          <Line isAnimationActive={false} type="linear" dataKey="bbLower" stroke="var(--text-3)" strokeWidth={1} dot={false} />
        </>}
        <Line isAnimationActive={false} type="linear" dataKey="close" stroke="var(--text)" strokeWidth={1.75} dot={false} activeDot={{ r: 4, fill: 'var(--text)' }} />
      </>, strips.length === 0)}</div>
    </div>
    {strips.map((name, index) => <div className="strip" key={name}>
      <h3>{name === 'rsi' ? 'RSI' : 'ATR'}</h3>
      <div className="inner">{strip(<>
        <YAxis width={rem * 4.6} tick={tick} tickLine={false} axisLine={false} {...(name === 'rsi' ? { domain: [0, 100], ticks: [30, 70] } : { domain: ['auto', 'auto'], tickCount: 3 })} />
        {name === 'rsi' && [30, 70].map((level) => <ReferenceLine key={level} y={level} stroke="var(--text-3)" strokeOpacity={0.6} />)}
        <Line isAnimationActive={false} type="linear" dataKey={name} stroke="var(--text)" strokeWidth={1.5} dot={false} activeDot={{ r: 3, fill: 'var(--text)' }} />
      </>, index === strips.length - 1)}</div>
    </div>)}
  </div>;
}

export const TechnicalOverlayChart = memo(TechnicalOverlayChartComponent);
