'use client';

import { memo, useId, useMemo, useState, type PointerEvent, type ReactNode } from 'react';
import { signClass } from '@/components/ui/Figure';
import { Hint } from '@/components/ui/Hint';
import { useElementSize, type ElementSize } from '@/hooks/useElementSize';
import { GLOSSARY } from '@/lib/glossary';
import {
  cleanStrikes, formatClock, sessionDomain, splitAtGaps, strikeStep, strikesNearSpot,
  type StrikeExposure, type TimedValue,
} from '@/lib/ladder';
import { formatGEX } from '@/lib/utils';

export type StrikeRange = 'near' | 'all';

const signColor = (value: number) => (value < 0 ? 'var(--neg)' : 'var(--pos)');
const priceDecimals = (step: number) => (step < 1 ? 2 : 0);

/** Every strike that still carries visible gamma. The far wings hold none and only squash the rest. */
export function strikesWithGamma(sorted: StrikeExposure[]): StrikeExposure[] {
  const visible = Math.max(...sorted.map((point) => Math.abs(point.gex))) * 0.002;
  const first = sorted.findIndex((point) => Math.abs(point.gex) > visible);
  const last = sorted.findLastIndex((point) => Math.abs(point.gex) > visible);
  return last - first < 8 ? sorted : sorted.slice(first, last + 1);
}

function strikeWindow(sorted: StrikeExposure[], spot: number, range: StrikeRange, path: TimedValue[], plotHeight: number, rem: number) {
  if (!(spot > 0)) return strikesWithGamma(sorted);
  // One strike per comfortable row, so a taller window shows more strikes.
  const near = strikesNearSpot(sorted, spot, Math.max(9, Math.floor(plotHeight / (rem * 3.4))));
  const chosen = range === 'all' ? strikesWithGamma(sorted) : near;
  // Then widen it to hold everywhere price has been today, as far as rows near spot stay readable.
  // Half a step more on each side, so a high or low between two strikes is not cut off.
  const half = strikeStep(sorted) / 2;
  const prices = path.map((point) => point.value);
  const holding = (margin: number) => {
    const low = Math.min(near[0].strike, chosen[0].strike, Math.min(...prices) - margin);
    const high = Math.max(near[near.length - 1].strike, chosen[chosen.length - 1].strike, Math.max(...prices) + margin);
    return sorted.filter((point) => point.strike >= low && point.strike <= high);
  };
  if (range === 'all') return holding(half);
  const most = Math.floor(plotHeight / (rem * 1.5));
  // A day too wide for that keeps the part of it nearest to spot, not only the rows the bars need.
  return [holding(half), holding(0)].find((day) => day.length <= most) ?? strikesNearSpot(holding(0), spot, Math.max(most, near.length));
}

interface Scale {
  strikes: StrikeExposure[];
  low: number;
  high: number;
  step: number;
  y: (price: number) => number;
  price: (y: number) => number;
}

function priceScale(strikes: StrikeExposure[], top: number, height: number): Scale {
  const step = strikeStep(strikes);
  const low = strikes[0].strike - step * 0.6;
  const high = strikes[strikes.length - 1].strike + step * 0.6;
  return {
    strikes, low, high, step,
    y: (price) => top + ((high - price) / (high - low)) * height,
    price: (y) => high - ((y - top) / height) * (high - low),
  };
}

interface StrikeBarsProps {
  scale: Scale;
  left: number;
  right: number;
  rem: number;
  active: number | null;
  children: ReactNode;
}

/** Strikes that can be named without two labels touching, largest exposure first. */
export function namedStrikes(strikes: StrikeExposure[], y: (price: number) => number, minimumGap: number): Set<number> {
  const placed: number[] = [];
  const named = new Set<number>();
  [...strikes].sort((a, b) => Math.abs(b.gex) - Math.abs(a.gex)).forEach((point) => {
    const centre = y(point.strike);
    if (placed.some((other) => Math.abs(other - centre) < minimumGap)) return;
    placed.push(centre);
    named.add(point.strike);
  });
  return named;
}

/** A number on a plate, so a price line passing behind it cannot be read as part of it. */
function Label({ text, x, y, anchor, rem, strong }: { text: string; x: number; y: number; anchor: 'start' | 'middle' | 'end'; rem: number; strong: boolean }) {
  const width = text.length * rem * 0.54;
  const left = anchor === 'start' ? x : anchor === 'end' ? x - width : x - width / 2;
  return <>
    <rect x={left - rem * 0.2} y={y - rem * 0.62} width={width + rem * 0.4} height={rem * 1.24} fill="var(--bg)" />
    <text x={x} y={y + rem * 0.34} textAnchor={anchor} className={signClass(text) || (strong ? 'strong' : undefined)}>{text}</text>
  </>;
}

/**
 * Strikes in the middle, negative gamma to the left, positive to the right.
 * Price lines passed as children sit over the bars and under the numbers.
 */
function StrikeBars({ scale, left, right, rem, active, children }: StrikeBarsProps) {
  const { strikes, step, y } = scale;
  const column = rem * 2.4;
  const label = rem * 4.8;
  const middle = left + (right - left) / 2;
  const reach = Math.max(rem * 2, (right - left) / 2 - column - label);
  const largest = Math.max(...strikes.map((point) => Math.abs(point.gex)), 1);
  const row = Math.abs(y(0) - y(step));
  const barHeight = Math.min(Math.max(row * 0.74, 1.5), rem * 3.4);
  const labels = namedStrikes(strikes, y, rem * 1.3);

  const bars = strikes.map((point) => {
    const share = Math.abs(point.gex) / largest;
    return { ...point, share, width: Math.max(share * reach, share > 0.0008 ? 1.5 : 0), centre: y(point.strike) };
  });

  return <g>
    {bars.map(({ strike, gex, width, centre }) => width > 0 && <rect key={strike} x={gex < 0 ? middle - column - width : middle + column} y={centre - barHeight / 2} width={width} height={barHeight} fill={signColor(gex)} opacity={active === null || active === strike ? 1 : 0.55} />)}
    {children}
    {bars.filter(({ strike }) => labels.has(strike)).map(({ strike, gex, share, width, centre }) => <g key={strike}>
      <Label text={strike.toLocaleString('en-US')} x={middle} y={centre} anchor="middle" rem={rem} strong={share > 0.1 || active === strike} />
      {share > 0.0008 && <Label text={formatGEX(gex)} x={gex < 0 ? middle - column - width - rem * 0.45 : middle + column + width + rem * 0.45} y={centre} anchor={gex < 0 ? 'end' : 'start'} rem={rem} strong />}
    </g>)}
  </g>;
}

function LevelLines({ scale, spot, zero, from, to, labelX, rem, spotFrom }: {
  scale: Scale; spot: number; zero: number | null; from: number; to: number; labelX: number; rem: number; spotFrom: number;
}) {
  const { y, low, high, step } = scale;
  const tagWidth = rem * 5;
  const spotVisible = spot > low && spot < high;
  const zeroVisible = zero !== null && zero > low && zero < high;
  // Under its line when it would run into the price, or out of the top of the chart.
  const zeroBelow = zero !== null && (zero < spot || y(zero) - y(high) < rem * 1.4);
  return <g>
    {zeroVisible && <>
      <line x1={from} x2={to} y1={y(zero)} y2={y(zero)} stroke="var(--text)" strokeOpacity={0.6} />
      <text x={labelX} y={y(zero) + (zeroBelow ? rem * 1.1 : -rem * 0.45)} textAnchor="end" className="strong halo">Zero gamma {zero.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</text>
    </>}
    {spotVisible && <>
      <line x1={spotFrom} x2={to} y1={y(spot)} y2={y(spot)} stroke="var(--spot)" strokeWidth={1.5} />
      <rect x={to - tagWidth} y={y(spot) - rem * 0.8} width={tagWidth} height={rem * 1.6} fill="var(--spot)" />
      <text x={to - tagWidth / 2} y={y(spot) + rem * 0.34} textAnchor="middle" style={{ fill: '#141414', fontWeight: 500 }}>{spot.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: Math.max(2, priceDecimals(step)) })}</text>
    </>}
  </g>;
}

export interface PriceLadderProps {
  strikes: StrikeExposure[];
  spot: number;
  zeroGamma: number | null;
  /** Price through the session, in minutes since midnight in New York. */
  path: TimedValue[];
  /** Net gamma at each capture, on the same clock. */
  netGex: TimedValue[];
  /** The New York date of the lines (YYYY-MM-DD), when it is not today. */
  day?: string | null;
  range: StrikeRange;
  onRangeChange: (range: StrikeRange) => void;
  empty?: ReactNode;
}

interface Pointer { x: number; y: number }

const dayLabel = (day?: string | null) => day
  ? `on ${new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}`
  : 'today';

function describe(strikes: StrikeExposure[], spot: number, zero: number | null) {
  const largest = strikes.reduce((best, point) => (Math.abs(point.gex) > Math.abs(best.gex) ? point : best), strikes[0]);
  return `Gamma exposure by strike. Price ${spot.toFixed(2)}${zero !== null ? `, zero gamma ${zero.toFixed(2)}` : ''}. Largest strike ${largest.strike} with ${formatGEX(largest.gex)} per 1% move.`;
}

function PriceLadderComponent({ strikes, spot, zeroGamma, path, netGex, day, range, onRangeChange, empty }: PriceLadderProps) {
  const [plotRef, size] = useElementSize<HTMLDivElement>();
  const [pointer, setPointer] = useState<Pointer | null>(null);
  const sorted = useMemo(() => cleanStrikes(strikes), [strikes]);
  const layout = useMemo(() => buildLayout({ sorted, spot, path, netGex, range, size }), [sorted, spot, path, netGex, range, size]);
  const hover = layout && pointer ? readPointer(layout, pointer, path) : null;

  const track = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    setPointer({ x: event.clientX - box.left, y: event.clientY - box.top });
  };

  return <section className="ladder" aria-label="Price and gamma exposure by strike">
    <div className="ladder-head">
      <h2><Hint about={GLOSSARY.priceToday}>Price {dayLabel(day)}</Hint></h2>
      <p className="muted small" aria-hidden="true">{hover}</p>
      <div className="end">
        <h2><Hint about={GLOSSARY.gammaByStrike}>Gamma by strike</Hint></h2>
        <div role="group" aria-label="Strike range" className="seg">
          <button type="button" aria-pressed={range === 'near'} onClick={() => onRangeChange('near')}>Near spot</button>
          <button type="button" aria-pressed={range === 'all'} onClick={() => onRangeChange('all')}>All with gamma</button>
        </div>
      </div>
    </div>
    <div className="plot" ref={plotRef} onPointerMove={track} onPointerLeave={() => setPointer(null)}>
      {!sorted.length ? <div className="empty">{empty ?? <strong>No strikes in this capture</strong>}</div> : layout && <Plot layout={layout} spot={spot} zero={zeroGamma} pointer={pointer} label={describe(sorted, spot, zeroGamma)} netGex={netGex} day={day} />}
      {layout && <h2 className="strip-name" style={{ left: layout.chartLeft, top: layout.netTop }}><Hint about={GLOSSARY.netGexToday}>Net GEX {dayLabel(day)}</Hint></h2>}
    </div>
    {sorted.length > 0 && <StrikeTable strikes={layout?.scale.strikes ?? strikesNearSpot(sorted, spot, 15)} />}
  </section>;
}

interface Layout {
  scale: Scale;
  size: ElementSize;
  chartLeft: number;
  chartRight: number;
  ladderLeft: number;
  top: number;
  plotHeight: number;
  netTop: number;
  netBottom: number;
  start: number;
  end: number;
  x: (minutes: number) => number;
  pathSegments: TimedValue[][];
}

function buildLayout({ sorted, spot, path, netGex, range, size }: { sorted: StrikeExposure[]; spot: number; path: TimedValue[]; netGex: TimedValue[]; range: StrikeRange; size: ElementSize }): Layout | null {
  const { width, height, rem } = size;
  if (!sorted.length || width < 200 || height < 200) return null;
  const top = rem * 0.4;
  const netHeight = Math.min(Math.max(height * 0.17, rem * 7), rem * 13);
  const plotHeight = height - top - netHeight - rem * 2;
  const ladderWidth = Math.min(Math.max(width * 0.42, rem * 25), rem * 46, width * 0.6);
  const ladderLeft = width - ladderWidth;
  const chartLeft = rem * 1.4;
  const chartRight = ladderLeft - rem * 0.8;
  const [start, end] = sessionDomain([...path, ...netGex]);
  return {
    scale: priceScale(strikeWindow(sorted, spot, range, path, plotHeight, rem), top, plotHeight),
    size, chartLeft, chartRight, ladderLeft, top, plotHeight,
    netTop: top + plotHeight + rem * 2, netBottom: height, start, end,
    x: (minutes) => chartLeft + ((minutes - start) / (end - start)) * (chartRight - chartLeft),
    pathSegments: splitAtGaps(path.filter((point) => point.minutes >= start && point.minutes <= end), 15),
  };
}

function nearestStrike(scale: Scale, y: number): StrikeExposure {
  const price = scale.price(y);
  return scale.strikes.reduce((best, point) => (Math.abs(point.strike - price) < Math.abs(best.strike - price) ? point : best), scale.strikes[0]);
}

function readPointer(layout: Layout, pointer: Pointer, path: TimedValue[]): string {
  const parts: string[] = [];
  if (pointer.x >= layout.chartLeft && pointer.x <= layout.chartRight && path.length) {
    const minutes = layout.start + ((pointer.x - layout.chartLeft) / (layout.chartRight - layout.chartLeft)) * (layout.end - layout.start);
    const closest = path.reduce((best, point) => (Math.abs(point.minutes - minutes) < Math.abs(best.minutes - minutes) ? point : best), path[0]);
    if (Math.abs(closest.minutes - minutes) <= 10) parts.push(`${formatClock(closest.minutes)} ET, price ${closest.value.toFixed(2)}`);
  }
  if (pointer.y >= layout.top && pointer.y <= layout.top + layout.plotHeight) {
    const strike = nearestStrike(layout.scale, pointer.y);
    parts.push(`Strike ${strike.strike.toLocaleString('en-US')}: ${formatGEX(strike.gex)}`);
  }
  return parts.join('   ');
}

function Plot({ layout, spot, zero, pointer, label, netGex, day }: { day?: string | null; layout: Layout; spot: number; zero: number | null; pointer: Pointer | null; label: string; netGex: TimedValue[] }) {
  const { scale, size, chartLeft, chartRight, ladderLeft, top, plotHeight, netTop, netBottom, start, end, x, pathSegments } = layout;
  const { width, rem } = size;
  const largest = Math.max(...scale.strikes.map((point) => Math.abs(point.gex)), 1);
  const band = Math.abs(scale.y(0) - scale.y(scale.step));
  const inPlot = pointer !== null && pointer.y >= top && pointer.y <= top + plotHeight;
  const active = inPlot ? nearestStrike(scale, pointer.y).strike : null;
  const last = pathSegments.at(-1)?.at(-1);
  const hours = Array.from({ length: Math.floor(end / 60) - Math.ceil(start / 60) + 1 }, (_, index) => (Math.ceil(start / 60) + index) * 60);
  const inSession = netGex.filter((point) => point.minutes >= start && point.minutes <= end);

  return <svg role="img" aria-label={label}>
    <defs><clipPath id="ladder-clip"><rect x={0} y={top} width={width} height={plotHeight} /></clipPath></defs>
    <g clipPath="url(#ladder-clip)">
      {scale.strikes.map((point) => {
        const share = Math.abs(point.gex) / largest;
        return share > 0.02 && <rect key={point.strike} x={0} y={scale.y(point.strike) - band / 2 + 0.5} width={ladderLeft} height={Math.max(band - 1, 1)} fill={signColor(point.gex)} opacity={0.03 + share * 0.17} />;
      })}
    </g>
    {hours.map((minutes) => <text key={minutes} x={x(minutes)} y={netTop - rem * 0.55} textAnchor={minutes >= end ? 'end' : 'middle'}>{formatClock(minutes)}</text>)}
    <g clipPath="url(#ladder-clip)">
      {pathSegments.map((segment) => segment.length > 1
        ? <polyline key={segment[0].minutes} points={segment.map((point) => `${x(point.minutes).toFixed(1)},${scale.y(point.value).toFixed(1)}`).join(' ')} fill="none" stroke="var(--text)" strokeWidth={1.75} strokeLinejoin="round" />
        : <circle key={segment[0].minutes} cx={x(segment[0].minutes)} cy={scale.y(segment[0].value)} r={2.5} fill="var(--text)" />)}
    </g>
    <StrikeBars scale={scale} left={ladderLeft} right={width - rem * 5} rem={rem} active={active}>
      <LevelLines scale={scale} spot={spot} zero={zero} from={0} to={width} labelX={chartRight} rem={rem} spotFrom={last ? x(last.minutes) : 0} />
    </StrikeBars>
    {inPlot && pointer.x <= chartRight && pointer.x >= chartLeft && <line x1={pointer.x} x2={pointer.x} y1={top} y2={netBottom} stroke="var(--text)" strokeOpacity={0.25} />}
    <line x1={0} x2={width} y1={netTop} y2={netTop} stroke="var(--line)" />
    <NetGexStrip points={inSession} x={x} left={chartLeft} right={chartRight} top={netTop} bottom={netBottom} rem={rem} day={day} />
    <text className="strong" x={ladderLeft + rem * 1.4} y={netTop + rem * 1.7} style={{ fontFamily: 'var(--font-sans)', fontSize: '1rem', fontWeight: 500 }}>How to read the bars</text>
    <text x={ladderLeft + rem * 1.4} y={netTop + rem * 3.3}>Blue strikes hold moves back, orange strikes push them on.</text>
    <text x={ladderLeft + rem * 1.4} y={netTop + rem * 4.8}>Dollars hedged for each 1% move in price.</text>
  </svg>;
}

function NetGexStrip({ points, x, left, right, top, bottom, rem, day }: { day?: string | null; points: TimedValue[]; x: (minutes: number) => number; left: number; right: number; top: number; bottom: number; rem: number }) {
  const chartTop = top + rem * 3.4;
  const chartBottom = bottom - rem * 1.2;
  const largest = Math.max(...points.map((point) => Math.abs(point.value)), 1) * 1.1;
  const middle = (chartTop + chartBottom) / 2;
  const y = (value: number) => middle - (value / largest) * ((chartBottom - chartTop) / 2);
  const last = points.at(-1);
  const ink = useId();
  return <g>
    {/* One colour above zero and another below it, changing exactly on the line. */}
    <defs>{(['line', 'fill'] as const).map((part) => <linearGradient key={part} id={`${ink}-${part}`} gradientUnits="userSpaceOnUse" x1={0} x2={0} y1={chartTop} y2={chartBottom}>
      {([[0, '--pos', 0.34], [0.5, '--pos', 0.06], [0.5, '--neg', 0.06], [1, '--neg', 0.34]] as const).map(([offset, colour, fade], index) => <stop key={index} offset={offset} stopColor={`var(${colour})`} stopOpacity={part === 'fill' ? fade : 1} />)}
    </linearGradient>)}</defs>
    {points.length > 0 && <text x={left + rem * (day ? 11 : 8.5)} y={top + rem * 1.7}>{points.length === 1 ? 'The line grows while the app is open.' : `Recorded since ${formatClock(points[0].minutes)}`}</text>}
    <line x1={left} x2={right} y1={middle} y2={middle} stroke="#4a4a46" />
    {splitAtGaps(points).map((segment) => segment.length > 1
      ? <NetGexSegment key={segment[0].minutes} segment={segment} x={x} y={y} zero={middle} ink={ink} />
      : <circle key={segment[0].minutes} cx={x(segment[0].minutes)} cy={y(segment[0].value)} r={2.5} fill={signColor(segment[0].value)} />)}
    {last && <text className={`halo ${signClass(formatGEX(last.value)) || 'strong'}`} x={Math.min(x(last.minutes) + rem * 0.6, right)} y={y(last.value) + (last.value < 0 ? rem * 1.1 : -rem * 0.4)} textAnchor={x(last.minutes) + rem * 6 > right ? 'end' : 'start'}>{formatGEX(last.value)}</text>}
  </g>;
}

function NetGexSegment({ segment, x, y, zero, ink }: { segment: TimedValue[]; x: (minutes: number) => number; y: (value: number) => number; zero: number; ink: string }) {
  const line = segment.map((point) => `${x(point.minutes).toFixed(1)},${y(point.value).toFixed(1)}`).join(' ');
  return <>
    <polygon points={`${x(segment[0].minutes).toFixed(1)},${zero} ${line} ${x(segment[segment.length - 1].minutes).toFixed(1)},${zero}`} fill={`url(#${ink}-fill)`} />
    <polyline points={line} fill="none" stroke={`url(#${ink}-line)`} strokeWidth={1.75} strokeLinejoin="round" />
  </>;
}

function StrikeTable({ strikes }: { strikes: StrikeExposure[] }) {
  return <table className="sr-only">
    <caption>Gamma exposure per 1% move, by strike shown</caption>
    <thead><tr><th>Strike</th><th>Exposure</th></tr></thead>
    <tbody>{[...strikes].reverse().map((point) => <tr key={point.strike}><td>{point.strike}</td><td>{formatGEX(point.gex)}</td></tr>)}</tbody>
  </table>;
}

export const PriceLadder = memo(PriceLadderComponent);
