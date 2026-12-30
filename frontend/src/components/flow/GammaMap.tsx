'use client';

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Hint } from '@/components/ui/Hint';
import { useElementSize } from '@/hooks/useElementSize';
import {
  clockAt, dollars, expectedMove, fieldColour, fieldPixels, hedgeAt, hedgeProfile, isOver, readAhead, readNow, readPast, viewFor, zeroLine,
  type DealerField,
} from '@/lib/dealerMap';
import { GLOSSARY } from '@/lib/glossary';
import { area, clamp, line, nearest, roundTicks, scale, type Point } from '@/lib/plot';
import { formatLevel } from '@/lib/utils';
import { clockTicks } from './ticks';

export interface PricePoint { time: number; price: number }
interface Aim { time: number; price: number }

const MINUTE = 60_000;
/** Squared, because the range opens fastest at the start. */
const CONE_STEPS = 40;

/** The gradient of the key, from the same colours as the map. */
const KEY = Array.from({ length: 21 }, (_, index) => `rgb(${fieldColour((index - 10) / 10).map(Math.round).join(' ')})`).join(', ');

/** Paints the map at half size and lets the browser smooth it, which is enough for a field this soft. */
function Field({ field, view, width, height }: { field: DealerField; view: [number, number]; width: number; height: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [across, down] = [Math.max(2, Math.round(width / 2)), Math.max(2, Math.round(height / 2))];
  const [from, to] = view;
  useEffect(() => {
    const context = canvas.current?.getContext('2d');
    context?.putImageData(new ImageData(fieldPixels(field, [from, to], across, down), across, down), 0, 0);
  }, [field, from, to, across, down]);
  return <canvas ref={canvas} aria-hidden="true" width={across} height={down} style={{ width, height }} />;
}

/** What dealers would trade to follow price to each level: buying to the right, selling to the left. */
function Profile({ field, time, y, left, width, height, rem, price }: {
  field: DealerField; time: number; y: (price: number) => number; left: number; width: number; height: number; rem: number; price: number | null;
}) {
  const stretches = hedgeProfile(field, time);
  const most = Math.max(...stretches.flatMap(({ trades }) => trades.map(({ amount }) => Math.abs(amount))), 1);
  const x = scale([-most, most], [left + rem * 0.6, left + width - rem * 1.4]);
  const middle = x(0);
  const ticks = [2, 3, 4, 5, 6].map((about) => roundTicks(-most, most, about).ticks).find((found) => found.length > 2) ?? [0];
  const aimed = price === null ? null : hedgeAt(field, time, price);
  return <g>
    {ticks.map((tick) => <g key={tick}>
      <line x1={x(tick)} x2={x(tick)} y1={0} y2={height} stroke={tick ? 'var(--line)' : 'var(--text-3)'} />
      <text x={x(tick)} y={height + rem * 1.35} textAnchor="middle">{tick ? dollars(tick).replace(/\.0+(?=[BM])/, '') : '0'}</text>
    </g>)}
    {stretches.map(({ pushes, trades }, index) => {
      const points = trades.map(({ price: level, amount }): Point => [x(amount), y(level)]);
      return <path key={index} d={area(points, [[middle, points[0][1]], [middle, points[points.length - 1][1]]])} fill={pushes ? 'var(--neg)' : 'var(--pos)'} />;
    })}
    <line x1={middle} x2={middle} y1={0} y2={height} stroke="var(--bg)" strokeWidth={2} />
    <text x={middle - rem * 0.6} y={rem * 1.2} textAnchor="end" className="strong halo">sell</text>
    <text x={middle + rem * 0.6} y={rem * 1.2} className="strong halo">buy</text>
    {aimed !== null && price !== null && <g>
      <line x1={left} x2={left + width} y1={y(price)} y2={y(price)} stroke="var(--text)" strokeOpacity={0.5} />
      <circle cx={x(aimed)} cy={y(price)} r={4} fill="var(--text)" stroke="var(--bg)" strokeWidth={2} />
    </g>}
  </g>;
}

interface GammaMapProps {
  field: DealerField;
  path: PricePoint[];
  /** Leaves out the side profile and the controls, for a narrow place. */
  compact?: boolean;
  /** The session has closed since this capture was made. */
  ended?: boolean;
}

/**
 * The rest of the session as a field: time across, price up, and the colour is what hedging does
 * there. Recorded price runs up to now. Everything after it is what today's open positions imply.
 */
export function GammaMap({ field, path, compact = false, ended = false }: GammaMapProps) {
  const [plotRef, { width, height, rem }] = useElementSize<HTMLDivElement>();
  const [wholeDay, setWholeDay] = useState(false);
  const [aim, setAim] = useState<Aim | null>(null);
  const said = useId();

  const over = isOver(field);
  const view = useMemo(() => viewFor(field, wholeDay), [field, wholeDay]);
  const [from, to] = view;
  const [bottomPrice, topPrice] = [field.prices[0], field.prices[field.prices.length - 1]];
  const axis = rem * 4.4;
  const beside = compact || width < rem * 46 ? 0 : clamp(width * 0.26, rem * 15, rem * 30);
  const right = width - axis - beside;
  const bottom = height - rem * 1.8;
  const x = scale([from, to], [0, right]);
  const y = scale([bottomPrice, topPrice], [bottom, 0]);

  const zero = useMemo(() => zeroLine(field), [field]);
  const recorded = path.filter(({ time }) => time >= from && time <= field.now);
  const ends = field.times[field.times.length - 1];
  const cone = over ? [] : Array.from({ length: CONE_STEPS + 1 }, (_, index) => field.now + (ends - field.now) * (index / CONE_STEPS) ** 2);
  const edge = (sign: 1 | -1): Point[] => cone.map((time) => [x(time), y(field.spot + sign * expectedMove(field, time))]);
  const reach = expectedMove(field, ends);

  const inPast = aim !== null && (over || aim.time < field.now);
  const past = inPast && recorded.length ? recorded[nearest(recorded.map(({ time }) => time), aim.time)] : null;
  const ahead = aim && !inPast ? aim : null;
  const reading = past ? readPast(field, past.time, past.price) : ahead ? readAhead(field, ahead.time, ahead.price) : readNow(field, ended);

  const aimAt = (time: number, price: number) => setAim({ time: clamp(time, from, ends), price: clamp(price, bottomPrice, topPrice) });
  const follow = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const [across, down] = [event.clientX - box.left, event.clientY - box.top];
    if (across > right + axis + beside || down > bottom) return setAim(null);
    // Over the prices or the profile, only the height counts, and the time stays now.
    aimAt(across > right ? field.now : from + (across / right) * (to - from), topPrice - (down / bottom) * (topPrice - bottomPrice));
  };
  const step = roundTicks(bottomPrice, topPrice, 24);
  const size = step.ticks.length > 1 ? step.ticks[1] - step.ticks[0] : 1;
  const onKeyDown = (event: KeyboardEvent) => {
    const at = aim ?? { time: field.now, price: field.spot };
    const minutes = event.shiftKey ? 15 : 5;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-minutes, 0], ArrowRight: [minutes, 0], ArrowUp: [0, size], ArrowDown: [0, -size] };
    if (event.key === 'Escape') setAim(null);
    else if (event.key in moves) aimAt(at.time + moves[event.key][0] * MINUTE, at.price + moves[event.key][1]);
    else return;
    event.preventDefault();
  };

  const prices = roundTicks(bottomPrice, topPrice, Math.floor(bottom / (rem * 3.2)));
  const times = clockTicks(view, right, rem * 5.5);
  const nowAt = clamp(x(field.now), rem * 2.5, Math.max(right - rem * 2.5, rem * 2.5));
  const drawn = width > 0 && height > 0 && right > 0;
  const plate = (price: number, colour: string, text: string) => <g>
    <rect x={right} y={y(price) - rem * 0.8} width={axis - rem * 0.4} height={rem * 1.6} fill={colour} />
    <text x={right + (axis - rem * 0.4) / 2} y={y(price) + rem * 0.34} textAnchor="middle" className="tag">{text}</text>
  </g>;

  return <section className={`gamma-map${compact ? ' compact' : ''}`} aria-label="Gamma map">
    <div className="map-head">
      <h2><Hint about={GLOSSARY.gammaMap}>Gamma map</Hint></h2>
      <div className="map-key"><span>pushes moves along</span><i aria-hidden="true" style={{ background: `linear-gradient(to right, ${KEY})` }} /><span>absorbs them</span>{cone.length > 0 && <Hint about={GLOSSARY.expectedRange}><i className="rule" aria-hidden="true" />expected range</Hint>}</div>
      {!compact && !over && <div role="group" aria-label="Time shown" className="seg">
        <button type="button" aria-pressed={!wholeDay} onClick={() => setWholeDay(false)}>Into the close</button>
        <button type="button" aria-pressed={wholeDay} onClick={() => setWholeDay(true)}>Whole day</button>
      </div>}
    </div>
    <p id={said} className="map-says" aria-live="polite" style={beside ? { maxWidth: right } : undefined}><strong>{reading.lead}</strong> {reading.detail}</p>
    <div ref={plotRef} className="plot" role="group" tabIndex={0} aria-label="Gamma map. Move over prices and times with the arrow keys." aria-describedby={said}
      onPointerMove={follow} onPointerDown={follow} onPointerLeave={() => setAim(null)} onBlur={() => setAim(null)} onKeyDown={onKeyDown}>
      {drawn && <>
        <Field field={field} view={view} width={right} height={bottom} />
        <svg aria-hidden="true">
          <defs><clipPath id={`${said}-clip`}><rect width={right} height={bottom} /></clipPath></defs>
          {times.filter((time) => over || Math.abs(x(time) - nowAt) > rem * 5).map((time) => <text key={time} x={x(time)} y={height - rem * 0.45} textAnchor={x(time) < rem * 2 ? 'start' : x(time) > right - rem * 2 ? 'end' : 'middle'}>{clockAt(time)}</text>)}
          {prices.ticks.map((price) => <text key={price} x={right + rem * 0.6} y={y(price) + rem * 0.34}>{formatLevel(price, prices.decimals)}</text>)}

          <g clipPath={`url(#${said}-clip)`}>
            {zero.length > 1 && <path d={line(zero.map(([time, price]) => [x(time), y(price)]))} fill="none" stroke="var(--text)" strokeOpacity={0.6} />}
            {cone.length > 0 && ([1, -1] as const).map((sign) => <path key={sign} d={line(edge(sign))} fill="none" stroke="#fff" strokeWidth={1.5} />)}
            {!over && <line x1={x(field.now)} x2={x(field.now)} y1={0} y2={bottom} stroke="var(--text)" strokeOpacity={0.35} />}
            {recorded.length > 1 && <>
              <path d={line(recorded.map(({ time, price }) => [x(time), y(price)]))} fill="none" stroke="#141414" strokeOpacity={0.6} strokeWidth={5} strokeLinejoin="round" />
              <path d={line(recorded.map(({ time, price }) => [x(time), y(price)]))} fill="none" stroke="var(--spot)" strokeWidth={2} strokeLinejoin="round" />
            </>}
            {ahead && <line x1={x(field.now)} y1={y(field.spot)} x2={x(ahead.time)} y2={y(ahead.price)} stroke="var(--text)" strokeWidth={1.5} />}
          </g>

          {zero.length > 1 && <ZeroLabel zero={zero} x={x} y={y} right={right} bottom={bottom} rem={rem} />}
          {!over && reach > 0 && <g className="range">
            {([1, -1] as const).map((sign) => <text key={sign} x={right - rem * 0.5} y={clamp(y(field.spot + sign * reach) + (sign > 0 ? -rem * 0.5 : rem * 1.1), rem, bottom - rem * 0.4)} textAnchor="end" className="halo">{formatLevel(field.spot + sign * reach, 0)}</text>)}
          </g>}
          {!over && <circle cx={x(field.now)} cy={y(field.spot)} r={4.5} fill="var(--spot)" stroke="#141414" strokeWidth={2} />}
          {(past ?? ahead) && <circle cx={x((past ?? ahead)!.time)} cy={y((past ?? ahead)!.price)} r={4.5} fill="var(--text)" stroke="#141414" strokeWidth={2} />}

          {!over && <g>
            <rect x={nowAt - rem * 2.5} y={bottom} width={rem * 5} height={rem * 1.6} fill="var(--text)" />
            <text x={nowAt} y={bottom + rem * 1.15} textAnchor="middle" className="tag">{clockAt(field.now)}</text>
          </g>}
          {plate(field.spot, 'var(--spot)', formatLevel(field.spot, 0))}
          {ahead && plate(ahead.price, 'var(--text)', formatLevel(ahead.price, 0))}
          {beside > 0 && <Profile field={field} time={ahead?.time ?? field.now} y={y} left={right + axis} width={beside} height={bottom} rem={rem} price={ahead?.price ?? null} />}
        </svg>
        {beside > 0 && <p className="profile-name" style={{ left: right + axis, width: beside }}><Hint about={GLOSSARY.hedgeProfile}>Dealers trade, to get there {ahead && ahead.time - field.now > MINUTE ? `by ${clockAt(ahead.time)}` : 'now'}</Hint></p>}
      </>}
    </div>
  </section>;
}

/** Names the zero gamma line where it has room, near the left end of what is shown. */
function ZeroLabel({ zero, x, y, right, bottom, rem }: { zero: [number, number][]; x: (time: number) => number; y: (price: number) => number; right: number; bottom: number; rem: number }) {
  const seen = zero.filter(([time, price]) => x(time) > rem && x(time) < right - rem * 9 && y(price) > rem * 2 && y(price) < bottom - rem);
  if (!seen.length) return null;
  const [time, price] = seen[0];
  return <text x={x(time) + rem * 0.4} y={y(price) - rem * 0.5} className="strong halo">Zero gamma</text>;
}
