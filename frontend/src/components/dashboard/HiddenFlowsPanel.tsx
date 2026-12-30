'use client';

import { memo, useMemo, useState } from 'react';
import { roomFor } from '@/components/charts/theme';
import { Figure, signClass } from '@/components/ui/Figure';
import { useElementSize, type ElementSize } from '@/hooks/useElementSize';
import { usePlotCursor } from '@/hooks/usePlotCursor';
import { strikesNearSpot } from '@/lib/ladder';
import { clamp, nearest, scale, type Scale } from '@/lib/plot';
import { formatGEX, formatLevel } from '@/lib/utils';
import type { CharmVannaSnapshot } from '@/types';
import './flows.css';

interface Row { strike: number; charm: number; vanna: number }

function readRows(data: CharmVannaSnapshot | null | undefined): Row[] {
  const [charm, vanna] = [data?.charm_by_strike ?? {}, data?.vanna_by_strike ?? {}] as Record<string, number>[];
  const size = (value: unknown) => (Number.isFinite(Number(value)) ? Number(value ?? 0) : 0);
  return [...new Set([...Object.keys(charm), ...Object.keys(vanna)])].map((key) => ({ strike: Number(key), charm: size(charm[key]), vanna: size(vanna[key]) }))
    .filter((row) => Number.isFinite(row.strike)).sort((a, b) => a.strike - b.strike);
}

interface Layout { shown: Row[]; places: number[]; x: Scale; y: Scale; most: number; bar: number; bottom: number; right: number; rem: number }

function buildLayout(rows: Row[], spot: number, { width, height, rem }: ElementSize): Layout | null {
  if (width < 160 || height < 90 || !rows.length || !(spot > 0)) return null;
  const right = width - rem * 4.2;
  const bottom = height - rem * 1.9;
  const shown = strikesNearSpot(rows, spot, clamp(Math.floor(right / (rem * 1.7)), 7, 25));
  const most = Math.max(...shown.flatMap((row) => [Math.abs(row.charm), Math.abs(row.vanna)]));
  if (!(most > 0)) return null;
  const slot = right / shown.length;
  // One strike stands in the middle, with the price a quarter of the width to its side.
  const [first, last] = [shown[0].strike, shown[shown.length - 1].strike];
  const away = Math.abs(first - spot) || 1;
  const x = first === last ? scale([first - away, first + away], [right / 4, right * 0.75]) : scale([first, last], [slot / 2, right - slot / 2]);
  return { shown, places: shown.map((row) => x(row.strike)), x, y: scale([-most, most], [bottom - rem * 0.4, rem * 0.6]), most, bar: clamp(slot * 0.36, 2, rem), bottom, right, rem };
}

/** Hedging that would come from time and volatility alone, with price standing still. */
function HiddenFlowsPanelComponent({ data, spot = 0, title }: { data?: CharmVannaSnapshot | null; spot?: number; title?: string }) {
  const rows = useMemo(() => readRows(data), [data]);
  const [plotRef, size] = useElementSize<HTMLDivElement>();
  const layout = useMemo(() => buildLayout(rows, spot, size), [rows, spot, size]);
  const [pointed, setPointed] = useState<number | null>(null);
  const shown = layout?.shown ?? [];
  const found = shown.findIndex((row) => row.strike === pointed);
  const index = found === -1 ? null : found;
  const cursor = usePlotCursor({
    count: Math.max(shown.length, 1), index: index ?? nearest(shown.length ? shown.map((row) => row.strike) : [0], spot), onIndex: (at) => setPointed(at === null ? null : shown[at]?.strike ?? null), label: 'Hedging by strike if price stands still',
    indexAt: (at) => (layout ? nearest(layout.places, at) : 0),
    describe: (at) => (shown[at] ? `${formatLevel(shown[at].strike, 0)} strike, 30 minutes pass ${formatGEX(shown[at].charm)}, volatility falls 1 point ${formatGEX(shown[at].vanna)}` : ''),
  });
  if (!data) return null;
  const net = data.net_hidden_flow;
  const row = index === null ? null : shown[index];
  const parts: [name: string, colour: string | null, value: string][] = [
    ['30 minutes pass', '--violet', formatGEX(row ? row.charm : data.charm_flow)],
    ['Volatility falls 1 pt', '--mint', formatGEX(row ? row.vanna : data.vanna_flow)],
    ['Together', null, formatGEX(row ? row.charm + row.vanna : net)],
  ];

  return <div className="reading-chart still">
    {title && <h2>{title}</h2>}
    <dl className="trio">
      {parts.map(([name, colour, value]) => <div key={name}>
        <dt>{colour && <i style={{ background: `var(${colour})` }} />}{name}</dt>
        {/* Reading another strike is not a change in the market, so only the totals beat. */}
        <dd>{row ? <span className={`figure ${signClass(value)}`}>{value}</span> : <Figure>{value}</Figure>}</dd>
      </div>)}
    </dl>
    <p className="muted small said">{row ? `At the ${formatLevel(row.strike, row.strike % 1 ? 2 : 0)} strike` : net === 0 ? 'No net adjustment.' : net > 0 ? 'Dealers would buy.' : 'Dealers would sell.'}</p>
    {spot > 0 && rows.length > 0 && <div className="plot" ref={plotRef} {...cursor}>
      {layout && <svg aria-hidden="true">
        {[1, 0.5, 0, -0.5, -1].map((share) => <g key={share}>
          <line x1={0} x2={layout.right} y1={layout.y(share * layout.most)} y2={layout.y(share * layout.most)} stroke={share ? 'var(--line)' : 'var(--text-3)'} />
          {share % 1 === 0 && <text x={layout.right + layout.rem * 0.6} y={layout.y(share * layout.most) + layout.rem * 0.34}>{share ? formatGEX(share * layout.most) : '$0'}</text>}
        </g>)}
        {index !== null && <rect x={layout.places[index] - layout.bar - 3} width={layout.bar * 2 + 6} y={0} height={layout.bottom} fill="var(--raise)" />}
        <line x1={layout.x(spot)} x2={layout.x(spot)} y1={0} y2={layout.bottom} stroke="var(--spot)" strokeWidth={1.5} />
        {shown.map((item, order) => ([['charm', -1, '--violet'], ['vanna', 0, '--mint']] as const).map(([part, side, colour]) => {
          const [from, to] = [layout.y(0), layout.y(item[part])];
          return <rect key={`${item.strike}${part}`} x={layout.places[order] + side * layout.bar + (side ? -0.5 : 0.5)} width={layout.bar} y={Math.min(from, to)} height={Math.abs(to - from)} fill={`var(${colour})`} />;
        }))}
        {roomFor(layout.places, layout.rem * 3.2).map((at) => <text key={shown[at].strike} x={clamp(layout.places[at], layout.rem * 1.4, layout.right)} y={layout.bottom + layout.rem * 1.4} textAnchor="middle">{formatLevel(shown[at].strike, 0)}</text>)}
      </svg>}
    </div>}
  </div>;
}

export const HiddenFlowsPanel = memo(HiddenFlowsPanelComponent);
