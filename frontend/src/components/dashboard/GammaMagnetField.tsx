'use client';

import { memo, useId, useMemo, useState } from 'react';
import { roomFor } from '@/components/charts/theme';
import { signClass } from '@/components/ui/Figure';
import { useElementSize, type ElementSize } from '@/hooks/useElementSize';
import { usePlotCursor } from '@/hooks/usePlotCursor';
import { strikesNearSpot } from '@/lib/ladder';
import { clamp, nearest, scale, type Scale } from '@/lib/plot';
import { formatGEX, formatLevel, zeroGammaLevel } from '@/lib/utils';
import type { GEXSnapshot } from '@/types';
import './flows.css';

export interface Level { strike: number; gex: number; /** Part of all gamma in the capture, whatever its sign. */ share: number }

/** Every strike with gamma, largest first. */
export function strikeLevels(data: Pick<GEXSnapshot, 'gex_by_strike'>): Level[] {
  const levels = Object.entries(data.gex_by_strike ?? {})
    .map(([strike, gex]) => ({ strike: Number(strike), gex: Number(gex) }))
    .filter((point) => Number.isFinite(point.strike) && Number.isFinite(point.gex) && point.gex !== 0);
  const total = levels.reduce((sum, point) => sum + Math.abs(point.gex), 0);
  return levels.map((point) => ({ ...point, share: Math.abs(point.gex) / total })).sort((a, b) => b.share - a.share);
}

/** Average of the positive strikes, weighted by size and closeness to spot. */
export function weightedPositiveLevel(levels: { strike: number; gex: number }[], spot: number): number | null {
  if (!(spot > 0)) return null;
  let sum = 0;
  let total = 0;
  for (const { strike, gex } of levels) {
    if (gex <= 0) continue;
    const weight = gex / Math.pow(Math.abs(strike - spot) + 5, 1.5);
    sum += strike * weight;
    total += weight;
  }
  return total > 0 ? sum / total : null;
}

const name = (strike: number) => formatLevel(strike, strike % 1 ? 2 : 0);
const tone = (gex: number) => (gex < 0 ? 'neg' : 'pos');

interface Layout { shown: Level[]; places: number[]; radii: number[]; x: Scale; middle: number; bottom: number; top: number; width: number; rem: number }

function buildLayout(levels: Level[], spot: number, { width, height, rem }: ElementSize): Layout | null {
  if (width < 160 || height < 100 || !levels.length || !(spot > 0)) return null;
  const byStrike = [...levels].sort((a, b) => a.strike - b.strike);
  const shown = strikesNearSpot(byStrike, spot, clamp(Math.floor(width / (rem * 3)), 7, 31));
  const [top, bottom] = [rem * 1.8, height - rem * 2];
  const middle = (top + bottom) / 2;
  const widest = Math.min((bottom - top) / 2, width * 0.09);
  const most = Math.max(...shown.map((level) => level.share));
  // The area of a circle carries the size, so a strike with four times the gamma is twice as wide.
  const radii = shown.map((level) => Math.max(rem * 0.22, widest * Math.sqrt(level.share / most)));
  const edge = Math.max(rem * 2.2, radii[0], radii[radii.length - 1]);
  const x = scale([Math.min(shown[0].strike, spot), Math.max(shown[shown.length - 1].strike, spot)], [edge, width - edge]);
  return { shown, places: shown.map((level) => x(level.strike)), radii, x, middle, bottom, top, width, rem };
}

/** Everything the crosshair does not change. */
const Picture = memo(function Picture({ layout, data }: { layout: Layout; data: GEXSnapshot }) {
  const ink = useId();
  const { shown, places, radii, x, middle, bottom, top, width, rem } = layout;
  const price = x(data.spot_price);
  const priceText = formatLevel(data.spot_price);
  const tag = priceText.length * rem * 0.45 + rem * 0.7;
  const crossing = zeroGammaLevel(data);
  const zero = crossing === null ? null : x(crossing);
  const zeroShown = zero !== null && zero > rem && zero < width - rem;
  // Net gamma changes sign at zero gamma, so the side the price is on has the sign of the total.
  const here = data.net_gex < 0 ? 'neg' : 'pos';
  const there = here === 'neg' ? 'pos' : 'neg';
  const zones = zeroShown
    ? [{ from: 0, to: zero, tone: price <= zero ? here : there }, { from: zero, to: width, tone: price <= zero ? there : here }]
    : [{ from: 0, to: width, tone: here }];
  const zeroText = `Zero gamma ${formatLevel(crossing ?? 0)}`;
  const zeroHalf = zeroText.length * rem * 0.23;
  const zeroAt = zeroShown ? clamp(zero, zeroHalf, width - zeroHalf) : 0;
  const order = shown.map((_, index) => index).sort((a, b) => radii[b] - radii[a]);
  // Neighbours overlap, so the larger one is named first and the rest only where their words have room.
  const named = order.reduce<number[]>((kept, index) => (radii[index] > rem * 2.1 && kept.every((other) => Math.abs(places[other] - places[index]) > rem * 4.6) ? [...kept, index] : kept), []);
  // The price line stops above a circle's words and goes on below them.
  const throughWords = named.some((index) => Math.abs(places[index] - price) < rem * 2.3);
  const priceLines = throughWords ? [[top, middle - rem * 1.35], [middle + rem * 1.55, bottom]] : [[top, bottom]];
  return <>
    <defs>
      {(['pos', 'neg'] as const).map((side) => <g key={side}>
      <radialGradient id={`${ink}-${side}-glow`}><stop offset=".35" stopColor={`var(--${side})`} stopOpacity=".34" /><stop offset="1" stopColor={`var(--${side})`} stopOpacity="0" /></radialGradient>
      <radialGradient id={`${ink}-${side}`}><stop offset="0" stopColor={`var(--${side})`} stopOpacity=".95" /><stop offset="1" stopColor={`var(--${side})`} stopOpacity=".5" /></radialGradient>
    </g>)}
      <clipPath id={`${ink}-frame`}><rect x={0} y={top} width={width} height={bottom - top} /></clipPath>
    </defs>
    {data.net_gex !== 0 && zones.map((zone) => {
      const text = zone.tone === 'neg' ? 'Hedging adds to moves' : 'Hedging absorbs moves';
      const [left, right] = [zone.from + (zeroShown && zone.from ? zeroAt - zone.from + zeroHalf + rem : 0), zone.to - (zeroShown && zone.to < width ? zone.to - zeroAt + zeroHalf + rem : 0)];
      return <g key={zone.from}>
        <rect x={zone.from} width={zone.to - zone.from} y={top} height={bottom - top} fill={`var(--${zone.tone})`} opacity={0.055} />
        {right - left > text.length * rem * 0.46 && <text x={zone.from ? right : left} y={rem * 1.1} textAnchor={zone.from ? 'end' : 'start'} style={{ fill: `var(--${zone.tone})` }}>{text}</text>}
      </g>;
    })}
    <line x1={0} x2={width} y1={middle} y2={middle} stroke="var(--line)" />
    {zeroShown && <g>
      <line x1={zero} x2={zero} y1={top} y2={bottom} stroke="var(--text-3)" strokeDasharray="4 4" />
      <text x={zeroAt} y={rem * 1.1} textAnchor="middle" className="strong">{zeroText}</text>
    </g>}
    <g clipPath={`url(#${ink}-frame)`}>{order.map((index) => <g key={shown[index].strike} className="body" style={{ transform: `translate(${places[index]}px, ${middle}px) scale(${radii[index]})` }}>
      <circle r={1.75} fill={`url(#${ink}-${tone(shown[index].gex)}-glow)`} />
      <circle r={1} fill={`url(#${ink}-${tone(shown[index].gex)})`} />
    </g>)}</g>
    {named.map((index) => <g key={shown[index].strike} textAnchor="middle" className="inside">
      <text x={places[index]} y={middle - rem * 0.15}>{name(shown[index].strike)}</text>
      <text x={places[index]} y={middle + rem * 1.05}>{formatGEX(shown[index].gex)}</text>
    </g>)}
    {priceLines.map(([from, to]) => <line key={from} className="price" x1={price} x2={price} y1={from} y2={to} stroke="var(--spot)" strokeWidth={1.5} />)}
    <rect x={price - tag / 2} y={bottom} width={tag} height={rem * 1.6} fill="var(--spot)" />
    <text x={price} y={bottom + rem * 1.13} textAnchor="middle" className="tag">{priceText}</text>
    {roomFor(places, rem * 3.4).filter((index) => Math.abs(places[index] - price) > tag / 2 + rem * 1.7).map((index) => <text key={shown[index].strike} x={places[index]} y={bottom + rem * 1.3} textAnchor="middle">{name(shown[index].strike)}</text>)}
  </>;
});

const LISTED = 5;

/** Strikes near the price as bodies in a field: blue ones absorb moves, orange ones add to them. */
function GammaMagnetFieldComponent({ data }: { data?: GEXSnapshot | null }) {
  const levels = useMemo(() => (data ? strikeLevels(data) : []), [data]);
  const [plotRef, size] = useElementSize<HTMLDivElement>();
  const layout = useMemo(() => buildLayout(levels, data?.spot_price ?? 0, size), [levels, data?.spot_price, size]);
  const [pointed, setPointed] = useState<number | null>(null);
  const shown = layout?.shown ?? [];
  // The strike is remembered, not its place in the row, so a new capture leaves the crosshair where it was.
  const found = shown.findIndex((level) => level.strike === pointed);
  const index = found === -1 ? null : found;
  const middle = nearest(shown.length ? shown.map((level) => level.strike) : [0], data?.spot_price ?? 0);
  const say = (level: Level) => {
    const away = level.strike - (data?.spot_price ?? 0);
    return { at: name(level.strike), gex: formatGEX(level.gex), share: `${(level.share * 100).toFixed(1)}%`, away: `${formatLevel(Math.abs(away), 0)} points ${away < 0 ? 'below' : 'above'} price` };
  };
  const cursor = usePlotCursor({
    count: Math.max(shown.length, 1), index: index ?? middle, onIndex: (at) => setPointed(at === null ? null : shown[at]?.strike ?? null), label: 'Gamma by strike near the price',
    indexAt: (at) => (layout ? nearest(layout.places, at) : 0),
    describe: (at) => (shown[at] ? Object.values(say(shown[at])).join(', ') : ''),
  });
  if (!data) return null;
  if (!levels.length) return <p className="prose">No strike has any gamma in this capture.</p>;

  const read = index === null ? null : say(shown[index]);
  return <div className="reading-chart gamma-field">
    <div className="readout" aria-hidden="true">
      {read ? <><span className="when">{read.at} strike</span><span>GEX <b className={signClass(read.gex)}>{read.gex}</b></span><span>Share of all <b>{read.share}</b></span><span className="minor">{read.away}</span></>
        : <><span className="legend"><i style={{ background: 'var(--pos)' }} />Absorbs moves</span><span className="legend"><i style={{ background: 'var(--neg)' }} />Adds to moves</span><span className="minor">The bigger the circle, the more gamma</span></>}
    </div>
    <div className="plot" ref={plotRef} {...cursor}>
      {layout && <svg aria-hidden="true">
        <Picture layout={layout} data={data} />
        {index !== null && <circle cx={layout.places[index]} cy={layout.middle} r={layout.radii[index] + 3} fill="none" stroke="var(--text)" strokeWidth={1.5} />}
      </svg>}
    </div>
    <ol className="strongest" aria-label="Largest strikes by size of gamma">
      {levels.slice(0, LISTED).map((level) => <li key={level.strike} data-tone={tone(level.gex)} onPointerEnter={() => setPointed(level.strike)} onPointerLeave={() => setPointed(null)}>
        <b>{name(level.strike)}</b><span className={signClass(formatGEX(level.gex))}>{formatGEX(level.gex)}</span><small>{(level.share * 100).toFixed(1)}%</small>
      </li>)}
    </ol>
  </div>;
}

export const GammaMagnetField = memo(GammaMagnetFieldComponent);
