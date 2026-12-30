'use client';

import { memo, useMemo, useState } from 'react';
import { Figure } from '@/components/ui/Figure';
import { useElementSize, type ElementSize } from '@/hooks/useElementSize';
import { usePlotCursor } from '@/hooks/usePlotCursor';
import { clamp, line, nearest, roundTicks, scale, timeTicks, type Scale, type TimeTick } from '@/lib/plot';
import type { HawkesPoint } from '@/stores/hawkesHistoryStore';
import type { HawkesState } from '@/types';
import '../dashboard/flows.css';

const clock = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit', second: '2-digit' });
const QUIET = 0.005; // prints as 0.00
const outOf100 = (score: number) => (Number.isFinite(score) ? Math.round(score) : 0);

/** A half circle from puts to calls. The needle leans to the busier side. */
function Dial({ calls, puts }: { calls: number; puts: number }) {
  const lean = Math.max(calls, puts) < QUIET ? 0 : clamp((calls - puts) / (calls + puts), -1, 1);
  const says = lean === 0 ? 'Even' : lean > 0 ? 'Calls lead' : 'Puts lead';
  return <svg className="dial" viewBox="0 0 120 74" role="img" aria-label={`${says}. Calls ${calls.toFixed(2)}, puts ${puts.toFixed(2)}`}>
    <defs><linearGradient id="hawkes-dial"><stop offset=".04" stopColor="var(--neg)" /><stop offset=".5" stopColor="#4a4a46" /><stop offset=".96" stopColor="var(--pos)" /></linearGradient></defs>
    <path d="M12 58A48 48 0 0 1 108 58" fill="none" stroke="url(#hawkes-dial)" strokeWidth={10} />
    {[-60, -30, 0, 30, 60].map((turn) => <line key={turn} x1={60} x2={60} y1={19} y2={23} stroke="var(--text-3)" transform={`rotate(${turn} 60 58)`} />)}
    <g className="needle" style={{ transform: `rotate(${lean * 86}deg)` }}><path d="M58.6 58L60 17L61.4 58Z" fill="var(--text)" /></g>
    <circle cx={60} cy={58} r={4} fill="var(--text)" />
    <text x={12} y={72} textAnchor="middle">Puts</text><text x={60} y={73} textAnchor="middle" className="strong">{says}</text><text x={108} y={72} textAnchor="middle">Calls</text>
  </svg>;
}

/** The least time the chart covers, so the first captures don't fill it with a few fat bars. */
const SPAN = 5 * 60_000;

interface Layout { x: (index: number) => number; places: number[]; y: Scale; score: Scale; bar: number; ticks: TimeTick[]; marks: number[]; decimals: number; zero: number; right: number; bottom: number; split: number; rem: number }

function buildLayout(points: HawkesPoint[], { width, height, rem }: ElementSize): Layout | null {
  if (width < 160 || height < 110 || !points.length) return null;
  const [right, bottom] = [width - rem * 2.8, height - rem * 1.7];
  const split = bottom - clamp(height * 0.26, rem * 2.6, rem * 6);
  const last = points[points.length - 1].time;
  const across = scale([Math.min(points[0].time, last - SPAN), last], [rem * 0.5, right - rem * 0.6]);
  const places = points.map((point) => across(point.time));
  let closest = right;
  for (let index = 1; index < places.length; index += 1) closest = Math.min(closest, places[index] - places[index - 1]);
  const most = Math.max(0.1, ...points.flatMap((point) => [point.calls, point.puts]));
  const [low, high] = [split - rem * 2.1, rem * 0.5];
  const y = scale([-most, most], [low, high]);
  // The same marks for calls and puts. A short chart has room for one on each side.
  const { ticks: above, decimals } = roundTicks(0, most, 2.5);
  const sides = above.length > 1 && y(0) - y(above[1]) > rem * 1.2 ? above.slice(1) : above.slice(1).slice(-1);
  const marks = [0, ...sides, ...sides.map((mark) => -mark)];
  const x = (index: number) => places[index];
  return { x, places, y, score: scale([0, 100], [bottom, split]), bar: clamp(closest * 0.62, 2, rem * 0.7), ticks: timeTicks(points.map((point) => point.time), x, rem * 5), marks, decimals, zero: y(0), right, bottom, split, rem };
}

/** Every capture since the app opened: calls up, puts down, and the squeeze score under them. */
function History({ points }: { points: HawkesPoint[] }) {
  const [plotRef, size] = useElementSize<HTMLDivElement>();
  const layout = useMemo(() => buildLayout(points, size), [points, size]);
  const [pointed, setPointed] = useState<number | null>(null);
  const found = points.findIndex((point) => point.time === pointed);
  const index = found === -1 ? null : found;
  // The demo starts its day again, and a capture chosen the first time around should not come back chosen.
  if (pointed !== null && index === null) setPointed(null);
  const read = (point: HawkesPoint) => [['Calls', point.calls.toFixed(2)], ['Puts', point.puts.toFixed(2)], ['Squeeze', String(outOf100(point.squeeze))]];
  const cursor = usePlotCursor({
    count: Math.max(points.length, 1), index, onIndex: (at) => setPointed(at === null ? null : points[at]?.time ?? null), label: `Hawkes activity, ${points.length} captures`,
    indexAt: (at) => (layout ? nearest(layout.places, at) : 0),
    describe: (at) => (points[at] ? [`${clock.format(points[at].time)} ET`, ...read(points[at]).map((part) => part.join(' '))].join(', ') : ''),
  });
  if (!points.length) return <div className="empty small">Each new capture adds a bar here.</div>;
  const point = points[index ?? points.length - 1];
  return <div className="reading-chart">
    <div className="readout" aria-hidden="true">
      <span className="when">{index === null && 'Latest, '}{clock.format(point.time)}</span>
      {read(point).map(([label, value], order) => <span key={label}><i style={{ background: ['var(--pos)', 'var(--neg)', 'var(--violet)'][order] }} />{label} <b>{value}</b></span>)}
    </div>
    <div className="plot" ref={plotRef} {...cursor}>
      {layout && <svg aria-hidden="true">
        {layout.ticks.map(({ index: at, text }) => <g key={at}>
          <line x1={layout.x(at)} x2={layout.x(at)} y1={0} y2={layout.bottom} stroke="var(--line)" strokeOpacity={0.7} />
          <text x={clamp(layout.x(at), layout.rem * 2, layout.right - layout.rem * 2)} y={layout.bottom + layout.rem * 1.3} textAnchor="middle">{text}</text>
        </g>)}
        {layout.marks.map((value) => <g key={value}>
          <line x1={0} x2={layout.right} y1={layout.y(value)} y2={layout.y(value)} stroke={value ? 'var(--line)' : 'var(--text-3)'} />
          <text x={layout.right + layout.rem * 0.5} y={layout.y(value) + layout.rem * 0.34}>{Math.abs(value).toFixed(layout.decimals)}</text>
        </g>)}
        {index !== null && <line x1={layout.x(index)} x2={layout.x(index)} y1={0} y2={layout.bottom} stroke="var(--text)" strokeOpacity={0.45} />}
        {points.map((item, at) => <g key={item.time} className={at === points.length - 1 ? 'newest' : undefined} opacity={at === (index ?? points.length - 1) ? 1 : 0.72}>
          <rect x={layout.x(at) - layout.bar / 2} width={layout.bar} y={layout.y(item.calls)} height={layout.zero - layout.y(item.calls)} fill="var(--pos)" />
          <rect x={layout.x(at) - layout.bar / 2} width={layout.bar} y={layout.zero} height={layout.y(-item.puts) - layout.zero} fill="var(--neg)" />
        </g>)}
        <text x={0} y={layout.split - layout.rem * 0.5}><tspan className="strong">Squeeze score</tspan></text>
        <line x1={0} x2={layout.right} y1={layout.bottom} y2={layout.bottom} stroke="var(--line)" />
        <line x1={0} x2={layout.right} y1={layout.split} y2={layout.split} stroke="var(--line)" />
        <text x={layout.right + layout.rem * 0.5} y={layout.split + layout.rem * 0.34}>100</text>
        <path d={line(points.map((item, at) => [layout.x(at), layout.score(clamp(item.squeeze, 0, 100))] as const))} fill="none" stroke="var(--violet)" strokeWidth={1.6} strokeLinejoin="round" />
        <circle cx={layout.x(index ?? points.length - 1)} cy={layout.score(clamp(point.squeeze, 0, 100))} r={3.5} fill="var(--violet)" stroke="var(--bg)" strokeWidth={1.5} />
      </svg>}
    </div>
  </div>;
}

/** Hawkes-style activity: which side is busier now, how lopsided it is, and how that has gone since the app opened. */
function MomentumGaugeComponent({ data, history = [] }: { data?: HawkesState | null; history?: HawkesPoint[] }) {
  if (!data) return null;
  const { call_intensity: calls, put_intensity: puts } = data;
  return <div className="hawkes">
    <div className="now">
      <Dial calls={calls} puts={puts} />
      <dl className="readings">
        <dt>Calls</dt><dd><Figure>{calls.toFixed(2)}</Figure></dd>
        <dt>Puts</dt><dd><Figure>{puts.toFixed(2)}</Figure></dd>
        <dt>Squeeze score</dt><dd><Figure>{`${outOf100(data.squeeze_score * 100)} / 100`}</Figure></dd>
        <dt>Contracts that jumped</dt><dd><Figure>{String(data.event_count ?? 0)}</Figure></dd>
      </dl>
    </div>
    <div className="past"><History points={history} /></div>
  </div>;
}

export const MomentumGauge = memo(MomentumGaugeComponent);
