'use client';

import { memo, useId, useMemo, useState, type ReactNode } from 'react';
import { signClass } from '@/components/ui/Figure';
import { useElementSize, type ElementSize } from '@/hooks/useElementSize';
import { usePlotCursor } from '@/hooks/usePlotCursor';
import { area, clamp, line, roundTicks, runs, scale, timeTicks, type Point, type Scale, type TimeTick } from '@/lib/plot';
import { largestMoves, signed } from '@/lib/priceStats';
import type { Layers } from '@/stores/analyticsViewStore';
import type { TechnicalIndicatorPoint } from '@/types';
import { BAND, barNames, clearOf, type Mark } from './theme';

const ALL: Layers = { bands: true, moves: true, rsi: true, atr: true };

interface Row { time: number; close: number; move: number | null; atr: number | null; rsi: number | null; upper: number | null; mid: number | null; lower: number | null }
type Series = 'close' | 'move' | 'atr' | 'rsi' | 'upper' | 'mid' | 'lower';

function toRows(data: TechnicalIndicatorPoint[]): Row[] {
  const rows = data
    .map((point) => ({ time: Date.parse(point.timestamp.replace(' ', 'T')), close: point.close, atr: point.atr, rsi: point.rsi, upper: point.bb_upper, mid: point.bb_mid, lower: point.bb_lower }))
    .filter((row) => Number.isFinite(row.time) && Number.isFinite(row.close))
    .sort((a, b) => a.time - b.time);
  return rows.map((row, index) => ({ ...row, move: index ? (row.close / rows[index - 1].close - 1) * 100 : null }));
}

interface Strip { name: 'moves' | 'rsi' | 'atr'; title: string; note: string; titleY: number; top: number; bottom: number; y: Scale; marks: Mark[] }

interface Layout { size: ElementSize; left: number; right: number; step: number; x: (index: number) => number; price: { top: number; bottom: number; y: Scale; marks: Mark[] }; strips: Strip[]; ticks: TimeTick[]; bottom: number }

const values = (rows: Row[], names: Series[]) => rows.flatMap((row) => names.map((name) => row[name])).filter((value): value is number => value !== null && Number.isFinite(value));

function stripScale(name: Strip['name'], rows: Row[]): { from: number; to: number; marks: Mark[] } {
  if (name === 'rsi') {
    const found = values(rows, ['rsi']);
    return { from: Math.min(20, ...found) - 4, to: Math.max(80, ...found) + 4, marks: [70, 30].map((value) => ({ value, text: String(value) })) };
  }
  const found = values(rows, [name === 'atr' ? 'atr' : 'move']);
  const [from, to] = [Math.min(0, ...found), Math.max(0, ...found, 0.01)];
  const room = (to - from) * 0.08;
  if (name === 'atr') {
    const { ticks, decimals } = roundTicks(0, to, 2);
    return { from: 0, to: to + room, marks: ticks.filter((value) => value > 0).slice(-1).map((value) => ({ value, text: value.toFixed(decimals) })) };
  }
  // One mark each way, the furthest round sizes that fit.
  const { ticks, decimals } = roundTicks(from, to, 6);
  const [low, high] = [ticks[0], ticks[ticks.length - 1]];
  return { from: from - room, to: to + room, marks: [...new Set([high, low])].map((value) => ({ value, text: value === 0 ? '0' : `${signed(value, decimals)}%` })) };
}

function buildLayout(rows: Row[], layers: Layers, size: ElementSize, name: (time: number) => string): Layout | null {
  const { width, height, rem } = size;
  if (!rows.length || width < 120 || height < 120) return null;
  const left = 0;
  const right = width - rem * 4.6;
  const step = (right - left) / rows.length;
  const x = (index: number) => left + (index + 0.5) * step;
  const bottom = height - rem * 1.9;

  const names = (['moves', 'rsi', 'atr'] as const).filter((strip) => layers[strip]);
  const heading = rem * 1.75;
  const each = clamp(height * 0.115, rem * 2.7, rem * 7);
  const priceBottom = bottom - names.length * (each + heading);

  const { rise, fall } = largestMoves(rows.map((row) => row.close));
  const notes = {
    moves: [rise && `Largest rise ${signed(rise.percent, 2)}%, ${name(rows[rise.index].time)}`, fall && `largest fall ${signed(fall.percent, 2)}%, ${name(rows[fall.index].time)}`].filter(Boolean).join(', '),
    rsi: 'Shaded above 70 and below 30',
    atr: 'Average size of a bar, high to low',
  };
  const titles = { moves: 'Change from the bar before', rsi: 'RSI', atr: 'ATR' };

  const strips = names.map((strip, index): Strip => {
    const top = priceBottom + index * (each + heading) + heading;
    const { from, to, marks } = stripScale(strip, rows);
    return { name: strip, title: titles[strip], note: notes[strip], titleY: top - rem * 0.55, top, bottom: top + each, y: scale([from, to], [top + each, top]), marks };
  });

  const found = values(rows, layers.bands ? ['close', 'upper', 'lower'] : ['close']);
  const [low, high] = [Math.min(...found), Math.max(...found)];
  const spare = high > low ? 0 : Math.max(high * 0.001, 0.01);
  // Room above and below for the labels on the highest and lowest close.
  const y = scale([low - spare, high + spare], [priceBottom - rem * 1.5, rem * 1.5]);
  const { ticks, decimals } = roundTicks(low - spare, high + spare, clamp((priceBottom / rem) / 4.2, 2, 7));
  return {
    size, left, right, step, x, strips, bottom,
    price: { top: 0, bottom: priceBottom, y, marks: ticks.map((value) => ({ value, text: value.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) })) },
    ticks: timeTicks(rows.map((row) => row.time), x, rem * 5.6),
  };
}

function useSeries(rows: Row[], layout: Layout) {
  return (name: Series, y: Scale): Point[][] => runs(rows, (row) => row[name] !== null)
    .map(({ start, items }) => items.map((row, index) => [layout.x(start + index), y(row[name]!)] as const));
}

const Ends = ({ lines, stroke, width = 1.6 }: { lines: Point[][]; stroke: string; width?: number }) => <>
  {lines.map((points) => points.length > 1
    ? <path key={points[0][0]} d={line(points)} fill="none" stroke={stroke} strokeWidth={width} strokeLinejoin="round" strokeLinecap="round" />
    : <circle key={points[0][0]} cx={points[0][0]} cy={points[0][1]} r={2} fill={stroke} />)}
</>;

function Price({ rows, layout, bands, name }: { rows: Row[]; layout: Layout; bands: boolean; name: (time: number) => string }) {
  const { x, price, right, left, size: { rem } } = layout;
  const series = useSeries(rows, layout);
  const closes = rows.map((row) => row.close);
  const last = closes.length - 1;
  const lastY = price.y(closes[last]);
  const extremes = ([['High', Math.max(...closes), -rem * 0.75], ['Low', Math.min(...closes), rem * 1.4]] as const)
    .map(([word, value, offset]) => ({ word, value, offset, index: closes.indexOf(value) }));
  const uppers = bands ? series('upper', price.y) : [];
  const lowers = bands ? series('lower', price.y) : [];
  return <g>
    {price.marks.map(({ value }) => <line key={value} x1={left} x2={right} y1={price.y(value)} y2={price.y(value)} stroke="var(--line)" />)}
    {uppers.map((upper, index) => <path key={upper[0][0]} d={area(upper, lowers[index] ?? upper)} fill={BAND} opacity={0.15} />)}
    {[...uppers, ...lowers].map((points, index) => <path key={index} d={line(points)} fill="none" stroke={BAND} strokeOpacity={0.75} />)}
    {bands && series('mid', price.y).map((points) => <path key={points[0][0]} d={line(points)} fill="none" stroke={BAND} strokeOpacity={0.75} strokeDasharray="1 4" strokeLinecap="round" />)}
    <line x1={left} x2={right} y1={lastY} y2={lastY} stroke="var(--spot)" strokeOpacity={0.4} strokeDasharray="2 4" />
    <Ends lines={series('close', price.y)} stroke="var(--text)" width={1.75} />
    {extremes[0].value > extremes[1].value && extremes.map(({ word, value, offset, index }) => {
      const at = x(index);
      const anchor = at < left + rem * 6 ? 'start' : at > right - rem * 6 ? 'end' : 'middle';
      return <g key={word}>
        <circle cx={at} cy={price.y(value)} r={3} fill="var(--bg)" stroke="var(--text)" strokeWidth={1.5} />
        <text className="halo" x={at} y={price.y(value) + offset} textAnchor={anchor}>{word} <tspan className="strong">{value.toFixed(2)}</tspan>, {name(rows[index].time)}</text>
      </g>;
    })}
    <circle cx={x(last)} cy={lastY} r={3.5} fill="var(--spot)" />
    <Gutter marks={clearOf(price.marks, price.y, [lastY], rem * 1.5)} y={price.y} x={right + rem * 0.6} rem={rem} />
    <rect x={right + rem * 0.1} y={lastY - rem * 0.8} width={rem * 4.5} height={rem * 1.6} fill="var(--spot)" />
    <text className="tag" x={right + rem * 0.6} y={lastY + rem * 0.34}>{closes[last].toFixed(2)}</text>
  </g>;
}

const Gutter = ({ marks, y, x, rem }: { marks: Mark[]; y: Scale; x: number; rem: number }) => <>
  {marks.map(({ value, text }) => <text key={value} x={x} y={y(value) + rem * 0.34}>{text}</text>)}
</>;

function StripPicture({ strip, rows, layout }: { strip: Strip; rows: Row[]; layout: Layout }) {
  const ink = useId();
  const series = useSeries(rows, layout);
  const { x, step, left, right, size: { rem } } = layout;
  const { name, y, top, bottom, marks, title, titleY, note } = strip;
  const colour = name === 'rsi' ? 'var(--violet)' : 'var(--mint)';
  const lines = name === 'moves' ? [] : series(name, y);
  const last = name === 'moves' ? null : rows[rows.length - 1][name];

  let picture: ReactNode;
  if (name === 'moves') {
    const width = clamp(step * 0.66, 1, rem * 1.1);
    picture = <>
      <line x1={left} x2={right} y1={y(0)} y2={y(0)} stroke="var(--text-3)" strokeOpacity={0.5} />
      {rows.map(({ time, move }, index) => move !== null && move !== 0 && <rect key={time} x={x(index) - width / 2} width={width} y={Math.min(y(move), y(0))} height={Math.max(Math.abs(y(move) - y(0)), 1)} fill={move < 0 ? 'var(--minus)' : 'var(--plus)'} opacity={0.9} />)}
    </>;
  } else if (name === 'rsi') {
    picture = <>
      <defs>
        <clipPath id={`${ink}-over`}><rect x={left} y={top} width={right - left} height={y(70) - top} /></clipPath>
        <clipPath id={`${ink}-under`}><rect x={left} y={y(30)} width={right - left} height={bottom - y(30)} /></clipPath>
      </defs>
      <rect x={left} y={top} width={right - left} height={y(70) - top} fill={colour} opacity={0.12} />
      <rect x={left} y={y(30)} width={right - left} height={bottom - y(30)} fill={colour} opacity={0.12} />
      {[70, 30].map((level) => <line key={level} x1={left} x2={right} y1={y(level)} y2={y(level)} stroke={colour} strokeOpacity={0.55} strokeDasharray="2 4" />)}
      {([['over', 70], ['under', 30]] as const).map(([zone, level]) => <g key={zone} clipPath={`url(#${ink}-${zone})`}>
        {lines.map((points) => <path key={points[0][0]} d={area(points, y(level))} fill={colour} opacity={0.55} />)}
      </g>)}
      <Ends lines={lines} stroke={colour} />
    </>;
  } else {
    picture = <>
      <defs><linearGradient id={`${ink}-fill`} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor={colour} stopOpacity={0.36} /><stop offset="1" stopColor={colour} stopOpacity={0.03} /></linearGradient></defs>
      {marks.map(({ value }) => <line key={value} x1={left} x2={right} y1={y(value)} y2={y(value)} stroke="var(--line)" />)}
      <line x1={left} x2={right} y1={bottom} y2={bottom} stroke="var(--line)" />
      {lines.map((points) => <path key={points[0][0]} d={area(points, bottom)} fill={`url(#${ink}-fill)`} />)}
      <Ends lines={lines} stroke={colour} />
    </>;
  }

  return <g>
    <text x={left} y={titleY}><tspan className="strong">{title}</tspan>{note && <tspan dx={rem * 0.9}>{note}</tspan>}</text>
    {picture}
    <Gutter marks={last === null ? marks : clearOf(marks, y, [y(last)], rem * 1.05)} y={y} x={right + rem * 0.6} rem={rem} />
    {last !== null && <>
      <circle cx={x(rows.length - 1)} cy={y(last)} r={3} fill={colour} />
      <text x={right + rem * 0.6} y={y(last) + rem * 0.34} style={{ fill: colour, fontWeight: 500 }}>{last.toFixed(name === 'rsi' ? 1 : 2)}</text>
    </>}
  </g>;
}

const Picture = memo(function Picture({ rows, layout, bands, name }: { rows: Row[]; layout: Layout; bands: boolean; name: (time: number) => string }) {
  const { x, left, bottom, ticks, strips, size: { rem } } = layout;
  return <>
    {ticks.map(({ index, text }) => {
      const at = Math.max(x(index), left);
      return <g key={index}>
        <line x1={at} x2={at} y1={0} y2={bottom} stroke="var(--line)" strokeOpacity={0.7} />
        <text x={at} y={bottom + rem * 1.4} textAnchor={at < rem * 2 ? 'start' : 'middle'}>{text}</text>
      </g>;
    })}
    <Price rows={rows} layout={layout} bands={bands} name={name} />
    {strips.map((strip) => <StripPicture key={strip.name} strip={strip} rows={rows} layout={layout} />)}
  </>;
});

/** One line through every strip, with a dot wherever it meets one. */
function Crosshair({ row, index, layout }: { row: Row; index: number; layout: Layout }) {
  const { x, bottom, price, strips } = layout;
  const at = x(index);
  const dots: [number, string][] = [[price.y(row.close), 'var(--text)']];
  strips.forEach(({ name, y }) => {
    if (name === 'rsi' && row.rsi !== null) dots.push([y(row.rsi), 'var(--violet)']);
    if (name === 'atr' && row.atr !== null) dots.push([y(row.atr), 'var(--mint)']);
  });
  return <g>
    <line x1={at} x2={at} y1={0} y2={bottom} stroke="var(--text)" strokeOpacity={0.45} />
    {dots.map(([y, fill]) => <circle key={fill} cx={at} cy={y} r={4} fill={fill} stroke="var(--bg)" strokeWidth={2} />)}
  </g>;
}

const number = (value: number | null) => (value === null ? '—' : value.toFixed(2));

function readings(row: Row, layers: Layers): { label: string; text: string; key?: string; minor?: boolean; sign?: boolean }[] {
  return [
    { label: 'Close', text: row.close.toFixed(2), key: 'var(--text)' },
    { label: 'Change', text: row.move === null ? '—' : `${signed(row.move, 2)}%`, sign: true },
    ...(layers.bands ? [{ label: 'Bands', text: row.lower === null ? '—' : `${number(row.lower)} to ${number(row.upper)}`, key: BAND }, { label: 'Average', text: number(row.mid), minor: true }] : []),
    ...(layers.rsi ? [{ label: 'RSI', text: row.rsi === null ? '—' : row.rsi.toFixed(1), key: 'var(--violet)' }] : []),
    ...(layers.atr ? [{ label: 'ATR', text: number(row.atr), key: 'var(--mint)' }] : []),
  ];
}

interface TechnicalOverlayChartProps { data: TechnicalIndicatorPoint[]; indicators: string[]; layers?: Layers; label?: string }

/** Price and each indicator in its own strip on one time axis, read by one crosshair. */
function TechnicalOverlayChartComponent({ data, indicators, layers = ALL, label = 'Price history' }: TechnicalOverlayChartProps) {
  const rows = useMemo(() => toRows(data), [data]);
  const { full, short: name } = useMemo(() => barNames(rows.map((row) => row.time)), [rows]);
  const drawn = useMemo<Layers>(() => ({ moves: layers.moves, bands: layers.bands && indicators.includes('BBANDS'), rsi: layers.rsi && indicators.includes('RSI'), atr: layers.atr && indicators.includes('ATR') }), [layers, indicators]);
  const [plotRef, size] = useElementSize<HTMLDivElement>();
  const layout = useMemo(() => buildLayout(rows, drawn, size, name), [rows, drawn, size, name]);
  const [pointed, setPointed] = useState<number | null>(null);
  const index = pointed !== null && pointed < rows.length ? pointed : null;
  const cursor = usePlotCursor({
    count: rows.length, index, onIndex: setPointed, label: `${label}, ${rows.length} bars`,
    indexAt: (x) => (layout ? Math.floor((x - layout.left) / layout.step) : 0),
    describe: (at) => (rows[at] ? [full(rows[at].time), ...readings(rows[at], drawn).map((reading) => `${reading.label} ${reading.text}`)].join(', ') : ''),
  });

  if (!rows.length) return <div className="empty">No price history for this choice.</div>;
  if (indicators.length && rows.every((row) => row.atr === null && row.rsi === null && row.mid === null)) {
    return <div className="empty">
      <strong>More observations are needed before ATR, RSI, and Bollinger Bands can be plotted</strong>
      <p>Choose a longer period or a shorter bar.</p>
    </div>;
  }

  const row = rows[index ?? rows.length - 1];
  return <div className="reading-chart">
    <div className="readout" aria-hidden="true">
      <span className="when">{index === null ? 'Latest, ' : ''}{full(row.time)}</span>
      {readings(row, drawn).map((reading) => <span key={reading.label} className={reading.minor ? 'minor' : undefined}>{reading.key && <i style={{ background: reading.key }} />}{reading.label} <b className={reading.sign ? signClass(reading.text) : undefined}>{reading.text}</b></span>)}
    </div>
    <div className="plot" ref={plotRef} {...cursor}>
      {layout && <svg aria-hidden="true">
        <Picture rows={rows} layout={layout} bands={drawn.bands} name={name} />
        {index !== null && <Crosshair row={rows[index]} index={index} layout={layout} />}
      </svg>}
    </div>
  </div>;
}

export const TechnicalOverlayChart = memo(TechnicalOverlayChartComponent);
