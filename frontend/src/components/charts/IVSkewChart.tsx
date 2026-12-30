'use client';

import { memo, useId, useMemo } from 'react';
import { useElementSize, type ElementSize } from '@/hooks/useElementSize';
import { usePlotCursor } from '@/hooks/usePlotCursor';
import { area, line, nearest, scale, type Scale } from '@/lib/plot';
import { placeLabel } from './theme';
import { pointTicks, sidesAt, skewByDistance, type SkewPoint } from '@/lib/smile';
import type { IVSurfacePoint } from '@/types';
import { moneynessTicks } from './IVSurfaceChart';

interface Layout { size: ElementSize; left: number; right: number; top: number; bottom: number; x: Scale; y: Scale; levels: ReturnType<typeof pointTicks>; ticks: ReturnType<typeof moneynessTicks> }

function buildLayout(rows: SkewPoint[], size: ElementSize): Layout | null {
  const { width, height, rem } = size;
  if (width < 120 || height < 100 || rows.length < 2) return null;
  const [left, right, top, bottom] = [rem * 3.2, width - rem * 0.6, rem * 0.8, height - rem * 1.9];
  const levels = pointTicks(rows.map((row) => row.skew));
  const furthest = rows[rows.length - 1].distance;
  return {
    size, left, right, top, bottom, levels, ticks: moneynessTicks(0, furthest),
    x: scale([0, furthest], [left, right - rem * 0.4]),
    y: scale([levels.ticks[0], levels.ticks[levels.ticks.length - 1]], [bottom, top]),
  };
}

const Picture = memo(function Picture({ rows, layout }: { rows: SkewPoint[]; layout: Layout }) {
  const ink = useId();
  const { x, y, left, right, top, bottom, levels, ticks, size: { rem } } = layout;
  const zero = y(0);
  const share = (zero - top) / (bottom - top);
  const points = rows.map((row) => [x(row.distance), y(row.skew)] as const);
  // Skips every other label when the rows are too close together to read.
  const every = Math.abs(y(levels.ticks[1]) - y(levels.ticks[0])) < rem * 1.5 ? 2 : 1;
  const zeroAt = levels.ticks.indexOf(0);
  return <>
    {/* One colour where falls cost more and another where rises do, changing exactly on the line. */}
    <defs>{(['line', 'fill'] as const).map((part) => <linearGradient key={part} id={`${ink}-${part}`} gradientUnits="userSpaceOnUse" x1={0} x2={0} y1={top} y2={bottom}>
      {([[0, '--neg', 0.5], [share, '--neg', 0.08], [share, '--pos', 0.08], [1, '--pos', 0.5]] as const).map(([offset, colour, fade], index) => <stop key={index} offset={offset} stopColor={`var(${colour})`} stopOpacity={part === 'fill' ? fade : 1} />)}
    </linearGradient>)}</defs>
    {levels.ticks.map((value, index) => (index - zeroAt) % every === 0 && <g key={value}>
      <line x1={left} x2={right} y1={y(value)} y2={y(value)} stroke="var(--line)" />
      <text x={left - rem * 0.5} y={y(value) + rem * 0.34} textAnchor="end">{value.toFixed(levels.decimals).replace('-', '−')}</text>
    </g>)}
    {ticks.ticks.map((value) => <text key={value} x={x(value)} y={bottom + rem * 1.4} textAnchor="middle">{value ? `${(value * 100).toFixed(ticks.decimals)}% away` : '0%'}</text>)}
    <path d={area(points, zero)} fill={`url(#${ink}-fill)`} />
    <line x1={left} x2={right} y1={zero} y2={zero} stroke="var(--text-3)" />
    <path d={line(points)} fill="none" stroke={`url(#${ink}-line)`} strokeWidth={1.75} strokeLinejoin="round" />
    {points.map(([cx, cy], index) => <circle key={index} cx={cx} cy={cy} r={rem * 0.14} fill={rows[index].skew < 0 ? 'var(--pos)' : 'var(--neg)'} />)}
    {zero - top > rem * 2.4 && <text className="halo" {...placeLabel('Falls cost more', points, [left + rem * 0.5, right], [top + rem * 1.1], rem)} style={{ fill: 'var(--neg)' }}>Falls cost more</text>}
    {bottom - zero > rem * 1.5 && <text className="halo" {...placeLabel('Rises cost more', points, [left + rem * 0.5, right], [bottom - rem * 0.45], rem)} style={{ fill: 'var(--pos)' }}>Rises cost more</text>}
  </>;
});

const nothing = () => {};

/** How much more volatility a fall is priced with than an equal rise. */
function IVSkewChartComponent({ data, at = null, onAt = nothing }: { data: IVSurfacePoint[]; at?: number | null; onAt?: (at: number | null) => void }) {
  const rows = useMemo(() => skewByDistance(data), [data]);
  const [plotRef, size] = useElementSize<HTMLDivElement>();
  const layout = useMemo(() => buildLayout(rows, size), [rows, size]);
  const distances = useMemo(() => rows.map((row) => row.distance), [rows]);
  const index = at === null || !rows.length ? null : nearest(distances, Math.abs(at));
  const cursor = usePlotCursor({
    count: rows.length, index, label: `Put minus call volatility, ${rows.length} distances`,
    onIndex: (next) => onAt(next === null ? null : rows[next].moneyness),
    indexAt: (x) => (layout ? nearest(distances.map(layout.x), x) : 0),
    describe: (where) => (rows[where] ? `${(rows[where].distance * 100).toFixed(2)}% from the price, ${rows[where].skew < 0 ? 'rises' : 'falls'} cost ${Math.abs(rows[where].skew).toFixed(1)} points more` : ''),
  });
  if (rows.length < 2) return <div className="empty">Too few puts and calls at matching distances to compare.</div>;

  const skew = at === null ? null : sidesAt(data, Math.abs(at)).skew;
  return <div className="plot" ref={plotRef} {...cursor}>
    {layout && <svg aria-hidden="true">
      <Picture rows={rows} layout={layout} />
      {skew !== null && at !== null && Math.abs(at) <= rows[rows.length - 1].distance && <g>
        <line x1={layout.x(Math.abs(at))} x2={layout.x(Math.abs(at))} y1={layout.top} y2={layout.bottom} stroke="var(--text)" strokeOpacity={0.45} />
        <circle cx={layout.x(Math.abs(at))} cy={layout.y(skew)} r={5} fill={skew < 0 ? 'var(--pos)' : 'var(--neg)'} stroke="var(--text)" strokeWidth={1.5} />
      </g>}
    </svg>}
  </div>;
}

export const IVSkewChart = memo(IVSkewChartComponent);
