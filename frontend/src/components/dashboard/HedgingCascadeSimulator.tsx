'use client';

import { memo, useId, useMemo, useState, type CSSProperties } from 'react';
import { signClass } from '@/components/ui/Figure';
import { formatLevel, zeroGammaLevel } from '@/lib/utils';
import type { GEXSnapshot } from '@/types';
import './flows.css';

// shortcut: fixed, uncalibrated liquidity, replace only with validated impact data.
const LIQUIDITY_FACTOR = 2e9; // illustrative dollars of hedge notional per SPX point
const MAX_CASCADE_STEPS = 6;

interface CascadeStep {
  hedgeNotional: number; // signed dollars: buy positive, sell negative
  marketImpact: number; // points moved by that hedging
}

function formatDollars(value: number): string {
  const size = Math.abs(value);
  if (size >= 1e9) return `$${(size / 1e9).toFixed(2)}B`;
  if (size >= 1e6) return `$${(size / 1e6).toFixed(0)}M`;
  if (size >= 1e3) return `$${(size / 1e3).toFixed(0)}K`;
  return `$${size.toFixed(0)}`;
}

const formatPoints = (value: number) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(1)} pts`;

function simulate(data: GEXSnapshot | null | undefined, move: number) {
  if (!data?.gex_by_strike || move === 0) return null;
  const spot = data.spot_price;
  const values = Object.values(data.gex_by_strike).map(Number);
  if (!Number.isFinite(spot) || spot <= 0 || !Number.isFinite(move) || spot + move <= 0
    || values.length === 0 || values.some((gex) => !Number.isFinite(gex))) return null;
  const netGex = values.reduce((sum, gex) => sum + gex, 0);
  if (!Number.isFinite(netGex)) return null;

  const steps: CascadeStep[] = [];
  let lastMove = move;
  let totalMove = move;
  for (let step = 0; step < MAX_CASCADE_STEPS; step += 1) {
    // GEX = signed OI × gamma × 100 × S² × .01; hedge dollars = −GEX × ΔS / (.01 × S).
    const hedgeNotional = -(netGex / (0.01 * spot)) * lastMove;
    const marketImpact = hedgeNotional / LIQUIDITY_FACTOR;
    totalMove += marketImpact;
    if (!Number.isFinite(hedgeNotional) || !Number.isFinite(totalMove) || spot + totalMove <= 0) return null;
    steps.push({ hedgeNotional, marketImpact });
    if (marketImpact === 0) break;
    lastMove = marketImpact;
  }
  return { steps, totalMove, ratio: totalMove / move, unstable: Math.abs(netGex / (0.01 * spot) / LIQUIDITY_FACTOR) >= 1 };
}

const QUICK = [-1, -0.5, 0.5, 1];

/** Move price by hand and see what the assumed hedging would add or take away. */
function HedgingCascadeSimulatorComponent({ data }: { data?: GEXSnapshot | null }) {
  // Opens on an ordinary half percent move, so the answer is there before anyone touches it.
  const [move, setMove] = useState(() => (data && data.spot_price > 0 && Number.isFinite(data.spot_price) ? Math.round(data.spot_price * 0.005) : 0));
  const inputId = useId();
  const result = useMemo(() => simulate(data, move), [data, move]);
  if (!data) return null;

  const usable = Number.isFinite(data.spot_price) && data.spot_price > 0;
  const reach = usable ? Math.max(1, Math.round(data.spot_price * 0.02)) : 100;
  const place = (points: number) => `${((points + reach) / (2 * reach)) * 100}%`;
  const zero = usable ? zeroGammaLevel(data) : null;
  const crossing = zero === null ? null : zero - data.spot_price;
  const target = data.spot_price + move;
  // Which side of zero gamma the move would end on, because hedging changes direction there.
  const passes = crossing !== null && Math.sign(move - crossing) !== Math.sign(-crossing);
  // Rounds too small to print would only add rows of zeros.
  const shown = (result?.steps ?? []).filter((step, index) => index === 0 || Math.abs(step.marketImpact) >= 0.05);
  const [verdict, tone] = !result ? [null, null]
    : result.unstable ? ['Unstable: each round is bigger than the last', '--minus']
    : Math.abs(result.ratio) > 1 ? ['Hedging adds to the move', '--neg']
    : Math.abs(result.ratio) < 1 ? ['Hedging takes from the move', '--pos'] : ['Hedging changes nothing', '--text'];
  const said = `${move > 0 ? '+' : move < 0 ? '−' : ''}${Math.abs(move)} points`;

  return <div className="cascade" style={{ '--from': place(Math.min(move, 0)), '--to': place(Math.max(move, 0)), '--fill': move < 0 ? 'var(--minus)' : 'var(--plus)' } as CSSProperties}>
    <div>
      <div className="split"><label htmlFor={inputId}>If SPX moves by</label><output htmlFor={inputId} className={signClass(said)}>{said}</output></div>
      <input id={inputId} type="range" min={-reach} max={reach} step={1} value={move} aria-valuetext={`${move > 0 ? '+' : ''}${move} points`} onChange={(event) => setMove(Number(event.target.value))} />
      <div className="ruler" aria-hidden="true">
        <span style={{ left: '50%' }}>Now</span>
        {crossing !== null && Math.abs(crossing) < reach * 0.9 && Math.abs(crossing) > reach * 0.2 && <span style={{ left: place(crossing) }}>Zero gamma</span>}
      </div>
      <div className="quick">
        <span className="seg" role="group" aria-label="Common moves">{QUICK.map((share) => {
          const points = Math.sign(share) * Math.max(1, Math.round(Math.abs(share) * 0.01 * (usable ? data.spot_price : 100)));
          return <button key={share} type="button" aria-pressed={move === points} onClick={() => setMove(points)}>{share < 0 ? '−' : '+'}{Math.abs(share)}%</button>;
        })}</span>
        {usable && move !== 0 && <span className="muted">to {formatLevel(target, 0)}{passes && ', past zero gamma'}</span>}
      </div>
    </div>
    {result ? <>
      <div className="outcome">
        <dl className="stats">
          <div><dt>After hedging</dt><dd className={signClass(formatPoints(result.totalMove))}>{formatPoints(result.totalMove)}</dd></div>
          <div><dt>Against the first move</dt><dd>{result.ratio.toFixed(2)}×</dd></div>
        </dl>
        <p style={{ color: `var(${tone})` }}>{verdict}</p>
      </div>
      <table className="table chain">
        <thead className="sr-only"><tr><th>Round</th><th>Hedge</th><th>Moves price</th></tr></thead>
        <tbody><tr>
          <td><i className="round">0</i></td>
          <td>The first move<span aria-hidden="true" className="track"><i style={{ width: '100%', background: 'var(--fill)' }} /></span></td>
          <td className={signClass(formatPoints(move))}>{formatPoints(move)}</td>
        </tr>{shown.map((step, index) => <tr key={index}>
          <td><i className="round">{index + 1}</i></td>
          <td>{step.hedgeNotional === 0 ? 'No hedge needed' : `Dealers ${step.hedgeNotional > 0 ? 'buy' : 'sell'} ${formatDollars(step.hedgeNotional)}`}
            <span aria-hidden="true" className="track"><i style={{ width: `${Math.min(Math.abs(step.marketImpact / move), 1) * 100}%`, background: Math.sign(step.marketImpact) === Math.sign(move) ? 'var(--neg)' : 'var(--pos)' }} /></span></td>
          <td className={signClass(formatPoints(step.marketImpact))}>{formatPoints(step.marketImpact)}</td>
        </tr>)}</tbody>
      </table>
    </> : <p className="muted">{move === 0 ? 'Drag the slider, or focus it and use the arrow keys.' : 'This capture’s numbers cannot be simulated.'}</p>}
    <p className="muted small">{result && shown.length < result.steps.length && 'Later rounds move price by less than 0.1 points. '}The size is only an illustration. Read the direction.</p>
  </div>;
}

export const HedgingCascadeSimulator = memo(HedgingCascadeSimulatorComponent);
