'use client';

import { useState } from 'react';
import { useElementSize } from '@/hooks/useElementSize';
import { usePlotCursor } from '@/hooks/usePlotCursor';
import { clockAt, dollars, type DealerField } from '@/lib/dealerMap';
import { area, clamp, line, nearest, roundTicks, scale, type Point } from '@/lib/plot';
import { formatGEX } from '@/lib/utils';
import { clockTicks } from './ticks';

const traded = (millions: number) => `${millions < 0 ? 'sold' : 'bought'} about ${dollars(millions)}`;

/** What time alone makes dealers trade between now and the close, and what volatility changes about it. */
export function StandsStill({ field }: { field: DealerField }) {
  const [plotRef, { width, height, rem }] = useElementSize<HTMLDivElement>();
  // A time rather than a place in the list, which gets shorter with every refresh.
  const [picked, setPicked] = useState<number | null>(null);
  const { ahead, still: [calmer, same, wilder] } = field;
  const last = ahead.length - 1;
  const index = picked === null || picked < ahead[0] ? null : nearest(ahead, picked);
  const right = width - rem * 4.4;
  const bottom = height - rem * 1.7;
  const values = [...calmer, ...same, ...wilder, 0];
  const [low, high] = [Math.min(...values), Math.max(...values)];
  const x = scale([ahead[0], ahead[last]], [0, right]);
  const y = scale([low, high], [bottom - rem * 0.6, rem * 0.6]);
  const points = (row: number[]): Point[] => row.map((value, order) => [x(ahead[order]), y(value)]);
  const describe = (position: number) => `By ${clockAt(ahead[position])} dealers would have ${traded(same[position])}. With volatility a point higher, they would have ${traded(wilder[position])}, and a point lower, ${traded(calmer[position])}.`;
  const cursor = usePlotCursor({
    count: ahead.length, index, onIndex: (at) => setPicked(at === null ? null : ahead[at]), label: 'Hedging if price stands still', describe,
    indexAt: (across) => nearest(ahead.map(x), across),
  });

  if (field.over || last < 1) return <p className="empty">The session is over, so there is no time left to pass.</p>;
  const total = same[last];
  const gap = rem * 1.2;
  const { ticks } = roundTicks(low, high, Math.max(2, Math.floor(bottom / (rem * 3))));
  const end = y(total);
  return <div className="stands-still">
    <p className="says">{index === null ? `Even if the price does not move, dealers would have ${traded(total)} by the close, because options lose value as time passes.` : describe(index)}</p>
    <div ref={plotRef} className="plot" {...cursor}>
      {width > 0 && height > 0 && <svg aria-hidden="true">
        {ticks.map((tick) => <g key={tick}>
          <line x1={0} x2={right} y1={y(tick)} y2={y(tick)} stroke={tick ? 'var(--line)' : 'var(--text-3)'} />
          {Math.abs(y(tick) - end) > gap && <text x={right + rem * 0.6} y={y(tick) + rem * 0.34}>{tick ? formatGEX(tick * 1e6) : '0'}</text>}
        </g>)}
        <path d={area(points(wilder), points(calmer))} fill="var(--violet)" opacity={0.28} />
        <path d={line(points(same))} fill="none" stroke="var(--violet)" strokeWidth={2} strokeLinejoin="round" />
        <text x={right + rem * 0.6} y={clamp(end, rem * 0.6, bottom) + rem * 0.34} className="strong">{formatGEX(total * 1e6)}</text>
        {index !== null && <>
          <line x1={x(ahead[index])} x2={x(ahead[index])} y1={0} y2={bottom} stroke="var(--text)" strokeOpacity={0.35} />
          <circle cx={x(ahead[index])} cy={y(same[index])} r={4} fill="var(--text)" stroke="var(--bg)" strokeWidth={2} />
        </>}
        {clockTicks([ahead[0], ahead[last]], right, rem * 6).map((time) => <text key={time} x={x(time)} y={height - rem * 0.35} textAnchor={x(time) < rem * 2 ? 'start' : x(time) > right - rem * 2 ? 'end' : 'middle'}>{clockAt(time)}</text>)}
      </svg>}
    </div>
    <p className="legend small"><i style={{ background: 'var(--violet)', opacity: .5 }} />The band is volatility one point higher or lower</p>
  </div>;
}
