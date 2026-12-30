'use client';

import { memo, useId, useMemo, useState } from 'react';
import { useElementSize, type ElementSize } from '@/hooks/useElementSize';
import { usePlotCursor } from '@/hooks/usePlotCursor';
import { SESSION_CLOSE, SESSION_OPEN } from '@/lib/ladder';
import { area, clamp, line, nearest, scale, type Scale } from '@/lib/plot';
import { gammaFactor, sessionClock, timeLeft } from '@/lib/sessionClock';
import type { GEXSnapshot } from '@/types';
import '../dashboard/flows.css';

/** The curve climbs without end as time runs out, so the picture stops here. */
const CEILING = 6;
const STEP = 5;

const clockName = (elapsed: number, whole = false) => {
  const minutes = Math.round(SESSION_OPEN + elapsed);
  const hour = Math.floor(minutes / 60);
  return `${hour % 12 || 12}${whole ? '' : `:${String(minutes % 60).padStart(2, '0')}`} ${hour < 12 ? 'AM' : 'PM'}`;
};

interface Layout { x: Scale; y: Scale; right: number; bottom: number; rem: number }

function buildLayout(session: number, { width, height, rem }: ElementSize): Layout | null {
  if (width < 160 || height < 90) return null;
  const [right, bottom] = [width - rem * 2.4, height - rem * 1.9];
  return { x: scale([0, session], [0, right]), y: scale([1, CEILING], [bottom, rem * 0.6]), right, bottom, rem };
}

const Picture = memo(function Picture({ layout, session, elapsed }: { layout: Layout; session: number; elapsed: number | null }) {
  const ink = useId();
  const { x, y, right, bottom, rem } = layout;
  const last = session - session / CEILING ** 2; // the minute at which the curve reaches the ceiling
  const at = (minute: number) => [x(minute), y(gammaFactor(session, session - minute))] as const;
  const curve = [...Array.from({ length: Math.floor(last / 2) + 1 }, (_, index) => at(index * 2)), at(last)];
  const hours = Array.from({ length: Math.floor((SESSION_OPEN + session) / 60) - 9 }, (_, index) => (index + 10) * 60 - SESSION_OPEN);
  return <>
    <defs>
      {(['line', 'fill'] as const).map((part) => <linearGradient key={part} id={`${ink}-${part}`} gradientUnits="userSpaceOnUse" x1={0} x2={0} y1={y(1)} y2={y(CEILING)}>
        {(['--mint', '--mint', '--warn', '--minus'] as const).map((colour, index) => <stop key={index} offset={[0, 0.08, 0.36, 0.8][index]} stopColor={`var(${colour})`} stopOpacity={part === 'line' ? 1 : [0.1, 0.16, 0.3, 0.45][index]} />)}
      </linearGradient>)}
      <clipPath id={`${ink}-gone`}><rect x={0} y={0} width={x(elapsed ?? 0)} height={bottom} /></clipPath>
    </defs>
    {[1, 2, 3, 4, 5, 6].map((value) => <g key={value}>
      <line x1={0} x2={right} y1={y(value)} y2={y(value)} stroke={value === 1 ? 'var(--text-3)' : 'var(--line)'} />
      <text x={right + rem * 0.6} y={y(value) + rem * 0.34}>{value}×</text>
    </g>)}
    <rect x={x(session - 60)} width={right - x(session - 60)} y={y(CEILING)} height={bottom - y(CEILING)} fill="var(--minus)" opacity={0.07} />
    {right - x(session - 60) > rem * 4.6 && <text x={x(session - 60) + rem * 0.4} y={y(CEILING) + rem * 1.1}>Last hour</text>}
    {hours.filter((minute) => minute < session - 10).map((minute, index) => (index % (right / hours.length < rem * 3.6 ? 2 : 1) === 0) && <text key={minute} x={x(minute)} y={bottom + rem * 1.4} textAnchor="middle">{clockName(minute, true)}</text>)}
    {/* The part of the day already gone is filled. What is still to come is only outlined. */}
    <path d={area(curve, bottom)} fill={`url(#${ink}-fill)`} opacity={0.35} />
    <path d={area(curve, bottom)} fill={`url(#${ink}-fill)`} clipPath={`url(#${ink}-gone)`} />
    <path d={line(curve)} fill="none" stroke={`url(#${ink}-line)`} strokeWidth={2} strokeLinejoin="round" />
  </>;
});

/** How much faster gamma reacts now than at the open, from time alone, and how that grows into the close. */
function GammaDecayClockComponent({ data }: { data?: GEXSnapshot | null }) {
  const clock = data ? sessionClock(data) : null;
  const session = clock ? clock.elapsed + clock.remaining : SESSION_CLOSE - SESSION_OPEN;
  const [plotRef, size] = useElementSize<HTMLDivElement>();
  const layout = useMemo(() => buildLayout(session, size), [session, size]);
  const [pointed, setPointed] = useState<number | null>(null);
  const minutes = useMemo(() => Array.from({ length: Math.floor((session - 1) / STEP) + 1 }, (_, index) => index * STEP), [session]);
  const index = pointed !== null && pointed < minutes.length ? pointed : null;
  const read = (elapsed: number) => ({ when: clockName(elapsed), left: timeLeft(session - elapsed), factor: `${gammaFactor(session, session - elapsed).toFixed(2)}×` });
  const cursor = usePlotCursor({
    count: minutes.length, index: index ?? nearest(minutes, clock?.elapsed ?? 0), onIndex: setPointed, label: 'Gamma at the money through the day',
    indexAt: (at) => (layout ? nearest(minutes.map(layout.x), at) : 0),
    // Until someone points, it reads the capture itself, like the line above the chart.
    describe: (at) => { const { when, left, factor } = read(index === null && clock ? clock.elapsed : minutes[at] ?? 0); return `${when}, ${left} left, gamma ${factor} that at 9:30`; },
  });
  if (!data) return null;

  const shown = index !== null ? minutes[index] : clock?.elapsed ?? null;
  const said = shown === null ? null : read(shown);
  return <div className="reading-chart">
    <div className="readout">
      {said ? <><span className="when">{index === null ? 'Now, ' : ''}{said.when}</span><span>Time left <b>{said.left}</b></span><span>Gamma <b>{said.factor}</b></span></>
        : <span className="notice">This capture is outside regular hours. This is how a full day goes.</span>}
    </div>
    <div className="plot" ref={plotRef} {...cursor}>
      {layout && <svg aria-hidden="true">
        <Picture layout={layout} session={session} elapsed={clock?.elapsed ?? null} />
        {shown !== null && <g>
          <line x1={layout.x(shown)} x2={layout.x(shown)} y1={0} y2={layout.bottom} stroke="var(--text)" strokeOpacity={0.45} />
          <circle cx={layout.x(shown)} cy={layout.y(clamp(gammaFactor(session, session - shown), 1, CEILING))} r={5} fill="var(--text)" stroke="var(--bg)" strokeWidth={2} />
        </g>}
      </svg>}
    </div>
  </div>;
}

export const GammaDecayClock = memo(GammaDecayClockComponent);
