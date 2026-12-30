'use client';

import { memo, useId, useMemo, useState } from 'react';
import type { GEXSnapshot } from '@/types';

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

/** Move price by hand and see what the assumed hedging would add or take away. */
function HedgingCascadeSimulatorComponent({ data }: { data?: GEXSnapshot | null }) {
  // Opens on an ordinary half percent move, so the answer is there before anyone touches it.
  const [move, setMove] = useState(() => (data && data.spot_price > 0 && Number.isFinite(data.spot_price) ? Math.round(data.spot_price * 0.005) : 0));
  const inputId = useId();
  const result = useMemo(() => simulate(data, move), [data, move]);
  if (!data) return null;

  const reach = Number.isFinite(data.spot_price) && data.spot_price > 0 ? Math.max(1, Math.round(data.spot_price * 0.02)) : 100;
  const largest = Math.max(...(result?.steps ?? []).map((step) => Math.abs(step.marketImpact)), 1e-9);
  // Rounds too small to print would only add rows of zeros.
  const shown = (result?.steps ?? []).filter((step, index) => index === 0 || Math.abs(step.marketImpact) >= 0.05);
  const verdict = !result ? null
    : result.unstable ? 'Unstable: each round is bigger than the last'
    : Math.abs(result.ratio) > 1 ? 'Hedging adds to the move'
    : Math.abs(result.ratio) < 1 ? 'Hedging takes from the move' : 'Hedging changes nothing';

  return <div className="stack">
    <div>
      <div className="split"><label htmlFor={inputId}>If SPX moves by</label><output htmlFor={inputId}>{move > 0 ? '+' : move < 0 ? '−' : ''}{Math.abs(move)} points</output></div>
      <input id={inputId} type="range" min={-reach} max={reach} step={1} value={move} aria-valuetext={`${move > 0 ? '+' : ''}${move} points`} onChange={(event) => setMove(Number(event.target.value))} />
    </div>
    {result ? <>
      <dl className="stats">
        <div><dt>After hedging</dt><dd>{formatPoints(result.totalMove)}</dd></div>
        <div><dt>Against the first move</dt><dd>{result.ratio.toFixed(2)}×</dd></div>
      </dl>
      <p>{verdict}</p>
      <table className="table">
        <thead><tr><th>Round</th><th>Hedge</th><th>Moves price</th></tr></thead>
        <tbody>{shown.map((step, index) => <tr key={index}>
          <td>{index + 1}</td>
          <td>{step.hedgeNotional === 0 ? 'No hedge needed' : `Dealers ${step.hedgeNotional > 0 ? 'buy' : 'sell'} ${formatDollars(step.hedgeNotional)}`}</td>
          <td>{formatPoints(step.marketImpact)}<span aria-hidden="true" className="track"><i style={{ width: `${(Math.abs(step.marketImpact) / largest) * 100}%`, background: Math.sign(step.marketImpact) === Math.sign(move) ? 'var(--neg)' : 'var(--pos)' }} /></span></td>
        </tr>)}</tbody>
      </table>
      {shown.length < result.steps.length && <p className="muted">Later rounds move price by less than 0.1 points.</p>}
    </> : <p className="muted">{move === 0 ? 'Drag the slider, or focus it and use the arrow keys.' : 'This capture’s numbers cannot be simulated.'}</p>}
    <p className="prose">Gamma stays fixed and $2B of hedging is assumed to move SPX one point. That figure is made up for illustration, so read the direction, not the size.</p>
  </div>;
}

export const HedgingCascadeSimulator = memo(HedgingCascadeSimulatorComponent);
