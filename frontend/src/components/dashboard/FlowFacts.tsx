'use client';

import { Figure } from '@/components/ui/Figure';
import { gammaFactor, sessionClock, timeLeft } from '@/lib/sessionClock';
import { formatGEX, formatLevel, formatZeroGammaValue, zeroGammaLevel } from '@/lib/utils';
import type { GEXSnapshot } from '@/types';
import { strikeLevels, weightedPositiveLevel } from './GammaMagnetField';

/** The numbers every tool below starts from, in one slim row. */
export function FlowFacts({ data }: { data: GEXSnapshot }) {
  const levels = strikeLevels(data);
  const [top] = levels;
  const centre = weightedPositiveLevel(levels, data.spot_price);
  const clock = sessionClock(data);
  const zero = zeroGammaLevel(data);
  const from = (distance: number) => `${formatLevel(Math.abs(distance), 0)} points ${distance < 0 ? 'below' : 'above'} price`;

  const cells: [name: string, value: string, note: string, meaning: string][] = [
    ['Net GEX', formatGEX(data.net_gex), data.net_gex < 0 ? 'hedging adds to moves' : data.net_gex > 0 ? 'hedging absorbs moves' : 'nothing to hedge', 'Dollars dealers would trade for each 1% move, under the assumed positions.'],
    ['Zero gamma', formatZeroGammaValue(data), zero === null ? 'no crossing nearby' : from(zero - data.spot_price), 'The price where hedging turns from absorbing moves to adding to them, with each contract’s volatility held fixed.'],
    ['Largest strike', top ? formatLevel(top.strike, top.strike % 1 ? 2 : 0) : 'None', top ? `${(top.share * 100).toFixed(1)}% of all gamma` : 'no strike has gamma', 'The strike with the most gamma, counting either sign.'],
    ['Centre of positive gamma', centre === null ? 'None' : formatLevel(centre), centre === null ? 'no positive strikes' : from(centre - data.spot_price), 'The average of the positive strikes, weighted by size and closeness to price. It sums up this capture. It is not a target, support or resistance.'],
    ['Time to the close', clock ? timeLeft(clock.remaining) : '—', clock ? 'until these options expire' : 'outside regular hours', 'Counted from the capture time.'],
    ['Gamma against 9:30', clock ? `${gammaFactor(clock.elapsed + clock.remaining, clock.remaining).toFixed(2)}×` : '—', 'at the money', 'How much more gamma an option at the money has now than at the open, from time alone.'],
  ];
  return <dl className="key" aria-label="Key numbers">
    {cells.map(([name, value, note, meaning]) => <div key={name} title={meaning}>
      <dt>{name}</dt>
      <dd><Figure>{value}</Figure><small>{note}</small></dd>
    </div>)}
  </dl>;
}
