'use client';

import { memo, useMemo } from 'react';
import { formatGEX, formatLevel, formatZeroGammaValue } from '@/lib/utils';
import type { GEXSnapshot } from '@/types';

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

function GammaMagnetFieldComponent({ data, rows = 5 }: { data?: GEXSnapshot | null; rows?: number }) {
  const levels = useMemo(() => Object.entries(data?.gex_by_strike ?? {})
    .map(([strike, gex]) => ({ strike: Number(strike), gex: Number(gex) }))
    .filter((point) => Number.isFinite(point.strike) && Number.isFinite(point.gex) && point.gex !== 0)
    .sort((a, b) => Math.abs(b.gex) - Math.abs(a.gex)), [data]);
  if (!data) return null;
  if (!levels.length) return <p className="prose">No strike has any gamma in this capture.</p>;
  const total = levels.reduce((sum, point) => sum + Math.abs(point.gex), 0);
  const weighted = weightedPositiveLevel(levels, data.spot_price);
  return <div className="stack">
    <dl className="stats">
      <div><dt>Spot</dt><dd>{formatLevel(data.spot_price)}</dd></div>
      <div><dt>Zero gamma</dt><dd>{formatZeroGammaValue(data)}</dd></div>
      <div><dt>Centre of positive gamma</dt><dd>{weighted === null ? 'None' : formatLevel(weighted)}</dd></div>
    </dl>
    <table className="table">
      <caption className="sr-only">Largest strikes by size of gamma exposure</caption>
      <thead><tr><th>Largest strikes</th><th>GEX per 1% move</th><th>Share of all</th></tr></thead>
      <tbody>{levels.slice(0, rows).map((point) => <tr key={point.strike}>
        <td>{formatLevel(point.strike, point.strike % 1 ? 2 : 0)}</td>
        <td style={{ color: point.gex < 0 ? 'var(--neg)' : 'var(--pos)' }}>{formatGEX(point.gex)}</td>
        <td>{((Math.abs(point.gex) / total) * 100).toFixed(1)}%</td>
      </tr>)}</tbody>
    </table>
  </div>;
}

export const GammaMagnetField = memo(GammaMagnetFieldComponent);
