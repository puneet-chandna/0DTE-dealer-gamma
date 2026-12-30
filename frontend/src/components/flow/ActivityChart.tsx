'use client';

import { useMemo, useState } from 'react';
import { useElementSize } from '@/hooks/useElementSize';
import { usePlotCursor } from '@/hooks/usePlotCursor';
import { SIDES, contracts, describePace } from '@/lib/activity';
import { clockAt } from '@/lib/dealerMap';
import { line, nearest, runs, scale, type Point } from '@/lib/plot';
import type { ActivityResponse, Side } from '@/types';
import { clockTicks } from './ticks';

const MINUTE = 60_000;
const COLOUR: Record<Side, string> = { call: 'var(--pos)', put: 'var(--neg)' };
const PALE: Record<Side, string> = { call: '#d3edf4', put: '#ffdcc2' };

interface ActivityChartProps {
  activity: ActivityResponse;
  /** Minutes of history to show, and minutes of the fade ahead of it. */
  back?: number;
  ahead?: number;
  compact?: boolean;
}

/**
 * Trading as a seismograph: calls go up and puts go down from one middle line, on one scale. The pale
 * line is the pace the model expected, and it runs on past now to show how a burst would fade.
 */
export function ActivityChart({ activity, back = 120, ahead = 15, compact = false }: ActivityChartProps) {
  const [plotRef, { width, height, rem }] = useElementSize<HTMLDivElement>();
  const [picked, setIndex] = useState<number | null>(null);
  const { shown, last } = useMemo(() => {
    const ends = activity.ends.map((time) => Date.parse(time));
    const latest = ends[ends.length - 1] ?? 0;
    const stretches = activity.starts.map((time, order) => ({
      start: Date.parse(time), end: ends[order],
      pace: { call: activity.sides.call.pace[order], put: activity.sides.put.pace[order] },
      expected: { call: activity.sides.call.fit?.expected[order] ?? null, put: activity.sides.put.fit?.expected[order] ?? null },
    }));
    return { shown: stretches.filter(({ end }) => end > latest - back * MINUTE), last: latest };
  }, [activity, back]);

  const index = picked !== null && picked < shown.length ? picked : null;
  // The expected pace, without a line across a gap in the captures or before the fit starts.
  const joined = runs(shown, ({ expected }) => expected.call !== null || expected.put !== null).flatMap(({ items }) => items.reduce<(typeof shown)[]>((found, stretch) => {
    const run = found[found.length - 1];
    if (run && stretch.start - run[run.length - 1].end < 1000) run.push(stretch); else found.push([stretch]);
    return found;
  }, []));
  const fits = SIDES.some((side) => activity.sides[side].fit);
  const from = shown[0]?.start ?? 0;
  const to = last + (fits ? ahead * MINUTE : 0);
  const bottom = height - (compact ? 0 : rem * 1.7);
  // Both sides share one scale, and the busier one gets the more room.
  const [calls, puts] = SIDES.map((side) => {
    const { fit } = activity.sides[side];
    // The model can expect more than any bar in view, after a burst from before it.
    return Math.max(1, ...shown.flatMap(({ pace, expected }) => [pace[side], expected[side] ?? 0]), ...(fit ? [fit.usual, ...fit.ahead.slice(0, ahead + 1)] : []));
  });
  const perPixel = (calls + puts) / Math.max(bottom - rem * 0.6, 1);
  const middle = rem * 0.3 + calls / perPixel;
  const x = scale([from, to], [0, width]);
  const up = (value: number) => middle - value / perPixel;
  const down = (value: number) => middle + value / perPixel;
  const y: Record<Side, (value: number) => number> = { call: up, put: down };

  const centre = ({ start, end }: { start: number; end: number }) => (start + end) / 2;
  const at = index === null ? null : shown[index];
  const describe = (position: number) => {
    const stretch = shown[position];
    if (!stretch) return 'No trades counted yet';
    const { pace, expected, end } = stretch;
    const model = expected.call !== null && expected.put !== null ? `. The model expected ${contracts(expected.call)} and ${contracts(expected.put)}` : '';
    return `${clockAt(end)}: ${contracts(pace.call)} call and ${contracts(pace.put)} put contracts a minute${model}.`;
  };
  const cursor = usePlotCursor({
    count: Math.max(shown.length, 1), index, onIndex: setIndex, label: 'Contracts traded a minute', describe,
    indexAt: (across) => nearest(shown.map((stretch) => x(centre(stretch))), across),
  });

  if (!shown.length) return <div className="seismograph"><p className="says">{describePace(activity)}</p><div className="plot idle" /></div>;
  return <div className={`seismograph${compact ? ' compact' : ''}`}>
    <p className="says">{at ? describe(index!) : describePace(activity, compact)}</p>
    <div ref={plotRef} className="plot" {...cursor}>
      {width > 0 && height > 0 && <svg aria-hidden="true">
        {shown.map((stretch, order) => SIDES.map((side) => {
          const [left, right] = [x(stretch.start), x(stretch.end)];
          const [tip, base] = [y[side](stretch.pace[side]), middle];
          return <rect key={`${order}${side}`} x={left} width={Math.max(right - left - 1, 0.75)} y={Math.min(tip, base)} height={Math.abs(base - tip)} fill={COLOUR[side]} opacity={index === null || index === order ? 1 : 0.55} />;
        }))}
        <line x1={0} x2={width} y1={middle} y2={middle} stroke="var(--bg)" strokeWidth={2} />
        {SIDES.map((side) => {
          const { fit } = activity.sides[side];
          if (!fit) return null;
          const known = joined.map((run) => run.map((stretch): Point => [x(centre(stretch)), y[side](stretch.expected[side]!)]));
          const fade = fit.ahead.slice(0, ahead + 1).map((value, minute): Point => [x(last + minute * MINUTE), y[side](value)]);
          return <g key={side}>
            {known.map((points, run) => <path key={run} d={line(run === known.length - 1 ? [...points, ...fade] : points)} fill="none" stroke={PALE[side]} strokeWidth={1.5} strokeLinejoin="round" />)}
            <line x1={x(last)} x2={width} y1={y[side](fit.usual)} y2={y[side](fit.usual)} stroke="var(--text-3)" />
            {!compact && <text x={width - rem * 0.2} y={y[side](fit.usual) + (side === 'call' ? rem * 1.1 : -rem * 0.4)} textAnchor="end" className="halo">usual</text>}
          </g>;
        })}
        {fits && <line x1={x(last)} x2={x(last)} y1={0} y2={bottom} stroke="var(--text)" strokeOpacity={0.35} />}
        {!compact && <>
          <text x={width - rem * 0.2} y={rem} textAnchor="end" className="halo">calls</text>
          <text x={width - rem * 0.2} y={bottom - rem * 0.4} textAnchor="end" className="halo">puts</text>
          {clockTicks([from, to], width, rem * 6).map((time) => <text key={time} x={x(time)} y={height - rem * 0.35} textAnchor={x(time) < rem * 2 ? 'start' : x(time) > width - rem * 2 ? 'end' : 'middle'}>{clockAt(time)}</text>)}
        </>}
      </svg>}
    </div>
    {activity.is_synthetic && <p className="muted small made-up">The demo made these trades up.</p>}
  </div>;
}
