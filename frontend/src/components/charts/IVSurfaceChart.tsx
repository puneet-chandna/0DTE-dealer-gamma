'use client';

import { memo, useId, useMemo } from 'react';
import { useElementSize, type ElementSize } from '@/hooks/useElementSize';
import { usePlotCursor } from '@/hooks/usePlotCursor';
import { area, line, nearest, roundTicks, scale, type Point, type Scale } from '@/lib/plot';
import { atMoneyVolatility, samePlace, smile, volatilityAt, type ImpliedMove, type SmilePoint } from '@/lib/smile';
import type { IVSurfacePoint } from '@/types';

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

export const moneyness = (value: number, decimals: number) => {
  const text = `${Math.abs(value * 100).toFixed(decimals)}%`;
  return Math.abs(value) < 1e-9 ? '0%' : `${value < 0 ? '−' : '+'}${text}`;
};

interface Side { points: SmilePoint[]; colour: string; fill: string }
interface Layout { size: ElementSize; left: number; right: number; top: number; bottom: number; x: Scale; y: Scale; ticks: ReturnType<typeof moneynessTicks>; volatility: number[] }

function buildLayout(all: SmilePoint[], size: ElementSize): Layout | null {
  const { width, height, rem } = size;
  if (width < 120 || height < 120 || !all.length) return null;
  const [low, high] = [Math.min(0, ...all.map((point) => point.moneyness)), Math.max(0, ...all.map((point) => point.moneyness))];
  const [left, right, top, bottom] = [rem * 3.2, width - rem * 0.6, rem * 1.6, height - rem * 3.1];
  const peak = Math.max(...all.map((point) => point.iv));
  return {
    size, left, right, top, bottom,
    x: scale([low, high > low ? high : low + 1], [left + rem * 0.4, right - rem * 0.4]),
    y: scale([0, peak * 1.04], [bottom, top]),
    ticks: moneynessTicks(low, high),
    volatility: roundTicks(0, peak * 1.04, Math.max(2, (bottom - top) / (rem * 2.8))).ticks,
  };
}

interface IVSurfaceChartProps {
  data: IVSurfacePoint[];
  /** Price now. With it, the axis names strikes as well as distances. */
  spot?: number;
  move?: ImpliedMove | null;
  /** Distance from spot under the pointer, shared with the skew chart. */
  at?: number | null;
  onAt?: (at: number | null) => void;
}

const nothing = () => {};

const Picture = memo(function Picture({ sides, middle, layout, spot, move }: { sides: Side[]; middle: number | null; layout: Layout; spot?: number; move?: ImpliedMove | null }) {
  const ink = useId();
  const { x, y, left, right, top, bottom, ticks, volatility, size: { rem } } = layout;
  const place = (point: SmilePoint) => [x(point.moneyness), y(point.iv)] as const;
  const size = rem * 0.2;
  return <>
    {volatility.map((value) => <g key={value}>
      <line x1={left} x2={right} y1={y(value)} y2={y(value)} stroke="var(--line)" />
      <text x={left - rem * 0.5} y={y(value) + rem * 0.34} textAnchor="end">{value}%</text>
    </g>)}
    {move && <rect x={x(-move.percent / 100)} width={x(move.percent / 100) - x(-move.percent / 100)} y={top} height={bottom - top} fill="var(--text)" opacity={0.07} />}
    {move && <text x={x(move.percent / 100) + rem * 0.5} y={top + rem}>Implied move ±{move.percent.toFixed(2)}%</text>}
    {ticks.ticks.map((value) => <text key={value} x={x(value)} y={bottom + rem * 1.35} textAnchor="middle">
      <tspan>{moneyness(value, ticks.decimals)}</tspan>
      {spot && <tspan className="quiet" x={x(value)} dy={rem * 1.2}>{(spot * (1 + value)).toFixed(spot < 1000 ? 1 : 0)}</tspan>}
    </text>)}
    {sides.map(({ points, colour, fill }) => {
      if (!points.length) return null;
      const real = points.map(place);
      const spotPoint: Point[] = middle === null ? [] : [[x(0), y(middle)]];
      const joined = fill === 'put' ? [...real, ...spotPoint] : [...spotPoint, ...real];
      return <g key={fill}>
        <defs><linearGradient id={`${ink}-${fill}`} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={top} y2={bottom}><stop offset="0" stopColor={colour} stopOpacity={0.5} /><stop offset="1" stopColor={colour} stopOpacity={0.04} /></linearGradient></defs>
        <path d={area(joined, bottom)} fill={`url(#${ink}-${fill})`} />
        <path d={line(joined)} fill="none" stroke={colour} strokeWidth={1.75} strokeLinejoin="round" />
        {real.map(([cx, cy], index) => fill === 'put'
          ? <path key={index} d={`M${cx},${cy - size * 1.3}l${size * 1.3},${size * 1.3}l${-size * 1.3},${size * 1.3}l${-size * 1.3},${-size * 1.3}Z`} fill={colour} />
          : <circle key={index} cx={cx} cy={cy} r={size} fill={colour} />)}
      </g>;
    })}
    <line x1={x(0)} x2={x(0)} y1={top - rem * 0.2} y2={bottom} stroke="var(--spot)" strokeWidth={1.5} />
    <text x={x(0)} y={top - rem * 0.6} textAnchor="middle" style={{ fill: 'var(--spot)', fontWeight: 500 }}>{spot ? spot.toFixed(2) : 'Spot'}</text>
    <line x1={left} x2={right} y1={bottom} y2={bottom} stroke="var(--text-3)" strokeOpacity={0.6} />
  </>;
});

/** Implied volatility against distance from spot: puts below it, calls above it. */
function IVSurfaceChartComponent({ data, spot, move, at = null, onAt = nothing }: IVSurfaceChartProps) {
  const { puts, calls } = useMemo(() => smile(data), [data]);
  const all = useMemo(() => [...puts, ...calls], [puts, calls]);
  const middle = useMemo(() => atMoneyVolatility(data), [data]);
  const sides = useMemo<Side[]>(() => [{ points: puts, colour: 'var(--neg)', fill: 'put' }, { points: calls, colour: 'var(--pos)', fill: 'call' }], [puts, calls]);
  const [plotRef, size] = useElementSize<HTMLDivElement>();
  const layout = useMemo(() => buildLayout(all, size), [all, size]);
  // A put and a call exactly at the price share one stop, or the arrow keys would never get past it.
  const stops = useMemo(() => all.filter((point, order) => !order || !samePlace(point.moneyness, all[order - 1].moneyness)), [all]);
  const distances = useMemo(() => stops.map((point) => point.moneyness), [stops]);
  const index = at === null || !all.length ? null : nearest(distances, at);
  const cursor = usePlotCursor({
    count: stops.length, index, label: `Volatility smile, ${all.length} strikes`,
    onIndex: (next) => onAt(next === null ? null : stops[next].moneyness),
    indexAt: (x) => (layout ? nearest(distances.map(layout.x), x) : 0),
    describe: (where) => sides.flatMap(({ points, fill }) => points.filter((point) => stops[where] && samePlace(point.moneyness, stops[where].moneyness))
      .map((point) => `${point.strike} ${fill}, ${moneyness(point.moneyness, 2)} from the price, ${point.iv.toFixed(1)}% volatility, priced ${point.price.toFixed(2)}`)).join('. '),
  });
  if (!all.length) return <div className="empty">No option prices were usable for implied volatility.</div>;

  const marks = layout && at !== null ? [-Math.abs(at), Math.abs(at)].flatMap((where) => {
    const iv = volatilityAt(where <= 0 && at !== 0 ? puts : calls, where);
    return iv === null ? [] : [{ where, iv, colour: where < 0 ? 'var(--neg)' : 'var(--pos)' }];
  }) : [];
  return <div className="plot" ref={plotRef} {...cursor}>
    {layout && <svg aria-hidden="true">
      <Picture sides={sides} middle={middle} layout={layout} spot={spot} move={move} />
      {marks.map(({ where, iv, colour }) => <g key={where}>
        <line x1={layout.x(where)} x2={layout.x(where)} y1={layout.y(iv)} y2={layout.bottom} stroke="var(--text)" strokeOpacity={where === at ? 0.6 : 0.3} strokeDasharray={where === at ? undefined : '2 3'} />
        <circle cx={layout.x(where)} cy={layout.y(iv)} r={5} fill={colour} stroke="var(--text)" strokeWidth={1.5} />
      </g>)}
    </svg>}
  </div>;
}

export const IVSurfaceChart = memo(IVSurfaceChartComponent);
