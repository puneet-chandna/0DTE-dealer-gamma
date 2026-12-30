'use client';

import { Figure } from '@/components/ui/Figure';
import { Hint } from '@/components/ui/Hint';
import { SIDES, againstUsual, contracts, minutesText, share, times } from '@/lib/activity';
import { GLOSSARY } from '@/lib/glossary';
import { formatLevel } from '@/lib/utils';
import type { ActivityResponse } from '@/types';
import { ActivityChart } from './ActivityChart';

const NAMES = { call: 'Calls', put: 'Puts' } as const;

/** The pace of trading in full: the chart, what the model found, and where the trades were. */
export function ActivityPanel({ activity }: { activity: ActivityResponse }) {
  const { sides, hottest } = activity;
  const most = Math.max(...hottest.map((entry) => entry.contracts), 1);
  const fades = SIDES.flatMap((side) => {
    const fades_in = sides[side].fit?.fades_in;
    return fades_in ? [`Half of a burst in ${side}s is gone in ${minutesText(fades_in)}.`] : [];
  }).join(' ');
  return <div className="activity-panel">
    <ActivityChart activity={activity} />
    {hottest.length > 0 && <div className="found">
      <table className="table">
        <thead><tr>
          <th><span className="sr-only">Side</span></th>
          <th><Hint about={GLOSSARY.paceNow}>A minute</Hint></th>
          <th><Hint about={GLOSSARY.againstUsual}>Against usual</Hint></th>
          <th><Hint about={GLOSSARY.echo} now={fades}>Echo</Hint></th>
        </tr></thead>
        <tbody>{SIDES.map((side) => {
          const { fit, pace } = sides[side];
          return <tr key={side}>
            <td><span className="legend"><i style={{ background: `var(--${side === 'call' ? 'pos' : 'neg'})` }} />{NAMES[side]}</span></td>
            <td><Figure>{contracts(fit?.now ?? pace[pace.length - 1] ?? 0)}</Figure></td>
            <td><Figure>{fit ? times(againstUsual(fit)) : '—'}</Figure></td>
            <td><Figure>{fit ? share(fit.echo) : '—'}</Figure></td>
          </tr>;
        })}</tbody>
      </table>
      <div>
        <h3><Hint about={GLOSSARY.busiest}>Busiest in the last 10 minutes</Hint></h3>
        <ol className="busiest">{hottest.map(({ strike, type, contracts: count }) => <li key={`${strike}${type}`}>
          <span>{formatLevel(strike, strike % 1 ? 2 : 0)} {type}</span>
          <span aria-hidden="true" className="track"><i style={{ width: `${(count / most) * 100}%`, background: `var(--${type === 'call' ? 'pos' : 'neg'})` }} /></span>
          <b>{contracts(count)}</b>
        </li>)}</ol>
      </div>
    </div>}
  </div>;
}
