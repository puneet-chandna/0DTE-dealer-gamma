'use client';

import { memo, useId, useMemo, useState } from 'react';
import { signClass } from '@/components/ui/Figure';
import { useElementSize, type ElementSize } from '@/hooks/useElementSize';
import { usePlotCursor } from '@/hooks/usePlotCursor';
import { area, clamp, line, nearest, roundTicks, scale, timeTicks, type Scale, type TimeTick } from '@/lib/plot';
import { belowPeak, signed } from '@/lib/priceStats';
import { clearOf, placeLabel, type Mark } from './theme';

const dollars = (value: number, decimals = 0) => `$${value.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;

const stamp = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

interface Row { time: number; equity: number; below: number }
interface Layout { size: ElementSize; right: number; x: (index: number) => number; account: { bottom: number; y: Scale; marks: Mark[] }; fall: { titleY: number; top: number; bottom: number; y: Scale; mark: Mark }; ticks: TimeTick[]; bottom: number; places: number[] }

function buildLayout(rows: Row[], initialCash: number, timed: boolean, size: ElementSize): Layout | null {
  const { width, height, rem } = size;
  if (width < 120 || height < 120 || !rows.length) return null;
  const right = width - rem * 6.2;
  const bottom = height - rem * 1.9;
  const fallHeight = clamp(height * 0.2, rem * 3.4, rem * 11);
  const accountBottom = bottom - fallHeight - rem * 2.2;
  const across = scale([rows[0].time, rows[rows.length - 1].time], [rem * 0.3, right - rem * 0.3]);
  const x = (index: number) => across(rows[index].time);

  const equity = rows.map((row) => row.equity);
  const [low, high] = [Math.min(initialCash, ...equity), Math.max(initialCash, ...equity)];
  const spare = high > low ? 0 : Math.max(high * 0.001, 1);
  const { ticks, decimals } = roundTicks(low - spare, high + spare, clamp(accountBottom / rem / 4.5, 2, 7));
  const deepest = Math.min(...rows.map((row) => row.below), -0.01);
  const top = bottom - fallHeight;
  const falls = roundTicks(deepest, 0, 2);
  const mark = falls.ticks.find((value) => value < 0) ?? deepest;
  return {
    size, right, x, bottom, places: rows.map((_, index) => x(index)),
    account: { bottom: accountBottom, y: scale([low - spare, high + spare], [accountBottom - rem * 1.6, rem * 1.6]), marks: ticks.map((value) => ({ value, text: dollars(value, decimals ? 2 : 0) })) },
    fall: { titleY: top - rem * 0.6, top, bottom, y: scale([deepest * 1.06, 0], [bottom, top]), mark: { value: mark, text: `${signed(mark, Math.max(falls.decimals, 1))}%` } },
    // Without times there is only the order of the bars to go by.
    ticks: timed ? timeTicks(rows.map((row) => row.time), x, rem * 6) : roundTicks(0, rows.length - 1, 8).ticks.filter(Number.isInteger).map((index) => ({ index, text: String(index) })),
  };
}

const Picture = memo(function Picture({ rows, layout, initialCash }: { rows: Row[]; layout: Layout; initialCash: number }) {
  const ink = useId();
  const { x, right, account, fall, ticks, bottom, size: { rem } } = layout;
  const curve = rows.map((row, index) => [x(index), account.y(row.equity)] as const);
  const falls = rows.map((row, index) => [x(index), fall.y(row.below)] as const);
  const start = account.y(initialCash);
  const share = start / account.bottom;
  const last = rows[rows.length - 1];
  const lastY = account.y(last.equity);
  const change = last.equity - initialCash;
  const startText = `Starting cash ${dollars(initialCash)}`;
  const colour = change < 0 ? 'var(--loss)' : change > 0 ? 'var(--gain)' : 'var(--text)';
  const peak = rows.reduce((best, row, index) => (row.equity > rows[best].equity ? index : best), 0);
  const worst = rows.reduce((best, row, index) => (row.below < rows[best].below ? index : best), 0);
  const anchor = (at: number) => (at < rem * 6 ? 'start' : at > right - rem * 6 ? 'end' : 'middle');
  return <>
    {/* Green over the starting cash and red under it, changing exactly on the line. */}
    <defs>
      {(['line', 'fill'] as const).map((part) => <linearGradient key={part} id={`${ink}-${part}`} gradientUnits="userSpaceOnUse" x1={0} x2={0} y1={0} y2={account.bottom}>
        {([[0, '--gain', 0.45], [share, '--gain', 0.06], [share, '--loss', 0.06], [1, '--loss', 0.45]] as const).map(([offset, name, fade], index) => <stop key={index} offset={offset} stopColor={`var(${name})`} stopOpacity={part === 'fill' ? fade : 1} />)}
      </linearGradient>)}
      <linearGradient id={`${ink}-fall`} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="var(--loss)" stopOpacity={0.08} /><stop offset="1" stopColor="var(--loss)" stopOpacity={0.45} /></linearGradient>
    </defs>
    {ticks.map(({ index, text }) => <g key={index}>
      <line x1={x(index)} x2={x(index)} y1={0} y2={bottom} stroke="var(--line)" strokeOpacity={0.7} />
      <text x={x(index)} y={bottom + rem * 1.4} textAnchor={x(index) < rem * 2 ? 'start' : 'middle'}>{text}</text>
    </g>)}
    {account.marks.map(({ value }) => <line key={value} x1={0} x2={right} y1={account.y(value)} y2={account.y(value)} stroke="var(--line)" />)}
    <path d={area(curve, start)} fill={`url(#${ink}-fill)`} />
    <line x1={0} x2={right} y1={start} y2={start} stroke="var(--text-3)" />
    <text className="halo" {...placeLabel(startText, curve, [rem * 0.4, right - rem * 0.4], lastY <= start ? [start + rem * 1.15, start - rem * 0.5] : [start - rem * 0.5, start + rem * 1.15], rem)}>{startText}</text>
    <path d={line(curve)} fill="none" stroke={`url(#${ink}-line)`} strokeWidth={1.9} strokeLinejoin="round" />
    {rows[peak].equity > initialCash && <g>
      <circle cx={x(peak)} cy={account.y(rows[peak].equity)} r={3} fill="var(--bg)" stroke="var(--text)" strokeWidth={1.5} />
      <text className="halo" x={x(peak)} y={account.y(rows[peak].equity) - rem * 0.75} textAnchor={anchor(x(peak))}>High <tspan className="strong">{dollars(rows[peak].equity)}</tspan></text>
    </g>}
    <circle cx={x(rows.length - 1)} cy={lastY} r={3.5} fill={colour} />
    {clearOf(account.marks, account.y, [lastY], rem * 1.4).map(({ value, text }) => <text key={value} x={right + rem * 0.6} y={account.y(value) + rem * 0.34}>{text}</text>)}
    <text x={right + rem * 0.6} y={lastY + rem * 0.34} style={{ fill: colour, fontWeight: 500 }}>{dollars(last.equity)}</text>

    <text x={0} y={fall.titleY}><tspan className="strong">Below the highest value so far</tspan></text>
    <line x1={0} x2={right} y1={fall.y(fall.mark.value)} y2={fall.y(fall.mark.value)} stroke="var(--line)" />
    <path d={area(falls, fall.top)} fill={`url(#${ink}-fall)`} />
    <path d={line(falls)} fill="none" stroke="var(--loss)" strokeWidth={1.5} strokeLinejoin="round" />
    <line x1={0} x2={right} y1={fall.top} y2={fall.top} stroke="var(--text-3)" />
    {rows[worst].below < 0 && <circle cx={x(worst)} cy={fall.y(rows[worst].below)} r={3} fill="var(--bg)" stroke="var(--loss)" strokeWidth={1.5} />}
    <text x={right + rem * 0.6} y={fall.top + rem * 0.34}>0%</text>
    {fall.y(fall.mark.value) - fall.top > rem * 1.3 && <text x={right + rem * 0.6} y={fall.y(fall.mark.value) + rem * 0.34}>{fall.mark.text}</text>}
  </>;
});

interface EquityCurveChartProps { equityCurve: number[]; initialCash: number; timestamps?: string[] }

/** Account value through the run, green above the starting cash and red below it, over how far it fell from its peak. */
function EquityCurveChartComponent({ equityCurve, initialCash, timestamps }: EquityCurveChartProps) {
  const timed = timestamps?.length === equityCurve.length && timestamps.every((timestamp) => Number.isFinite(Date.parse(timestamp)));
  const rows = useMemo<Row[]>(() => {
    const below = belowPeak(equityCurve);
    return equityCurve.map((equity, index) => ({ time: timed ? Date.parse(timestamps![index]) : index, equity, below: below[index] }));
  }, [equityCurve, timed, timestamps]);
  const [plotRef, size] = useElementSize<HTMLDivElement>();
  const layout = useMemo(() => buildLayout(rows, initialCash, timed, size), [rows, initialCash, timed, size]);
  const [pointed, setPointed] = useState<number | null>(null);
  const index = pointed !== null && pointed < rows.length ? pointed : null;
  const when = (row: Row) => (timed ? `${stamp.format(row.time)} ET` : `Bar ${row.time}`);
  const readings = (row: Row): [string, string][] => [
    ['Account', dollars(row.equity, 2)],
    ['Since the start', `${signed(((row.equity / initialCash) - 1) * 100, 2)}%`],
    ['Below its high', `${signed(row.below, 2)}%`],
  ];
  const cursor = usePlotCursor({
    count: rows.length, index, onIndex: setPointed, label: `Account value, ${rows.length} points`,
    indexAt: (at) => (layout ? nearest(layout.places, at) : 0),
    describe: (at) => (rows[at] ? [when(rows[at]), ...readings(rows[at]).map((reading) => reading.join(' '))].join(', ') : ''),
  });
  if (!rows.length) return <div className="empty">This run has no equity to plot.</div>;

  const row = rows[index ?? rows.length - 1];
  return <div className="reading-chart money">
    <div className="readout" aria-hidden="true">
      <span className="when">{index === null ? 'At the end, ' : ''}{when(row)}</span>
      {readings(row).map(([label, text]) => <span key={label}>{label} <b className={signClass(text)}>{text}</b></span>)}
    </div>
    <div className="plot" ref={plotRef} {...cursor}>
      {layout && <svg aria-hidden="true">
        <Picture rows={rows} layout={layout} initialCash={initialCash} />
        {index !== null && <g>
          <line x1={layout.x(index)} x2={layout.x(index)} y1={0} y2={layout.bottom} stroke="var(--text)" strokeOpacity={0.45} />
          <circle cx={layout.x(index)} cy={layout.account.y(row.equity)} r={4.5} fill="var(--text)" stroke="var(--bg)" strokeWidth={2} />
          <circle cx={layout.x(index)} cy={layout.fall.y(row.below)} r={4} fill="var(--loss)" stroke="var(--bg)" strokeWidth={2} />
        </g>}
      </svg>}
    </div>
  </div>;
}

export const EquityCurveChart = memo(EquityCurveChartComponent);
