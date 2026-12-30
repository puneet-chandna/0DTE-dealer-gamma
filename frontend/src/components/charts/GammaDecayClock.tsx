'use client';

import { memo } from 'react';
import { SESSION_CLOSE, SESSION_OPEN, easternMinutes } from '@/lib/ladder';
import { formatMarketTimestamp } from '@/lib/utils';
import type { GEXSnapshot } from '@/types';

const SESSION_MINUTES = SESSION_CLOSE - SESSION_OPEN;
const weekday = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short' });

/** How much faster gamma reacts now than at the open, from time alone. */
function GammaDecayClockComponent({ data }: { data?: GEXSnapshot | null }) {
  if (!data) return null;
  const captured = Date.parse(data.timestamp);
  const minutes = easternMinutes(captured);
  const remaining = minutes === null || ['Sat', 'Sun'].includes(weekday.format(captured)) ? NaN : SESSION_CLOSE - minutes;
  const inSession = remaining > 0 && remaining <= SESSION_MINUTES;
  return <div className="stack">
    <dl className="stats">
      <div><dt>Time to the close</dt><dd>{!inSession ? '—' : remaining < 1 ? '<1m' : `${Math.floor(remaining / 60)}h ${Math.floor(remaining % 60)}m`}</dd></div>
      <div><dt>Gamma against 9:30</dt><dd>{inSession ? `${Math.sqrt(SESSION_MINUTES / remaining).toFixed(2)}×` : '—'}</dd></div>
    </dl>
    {!inSession && <p className="notice">This capture is outside regular hours, so there is nothing to work out.</p>}
    <p className="prose">Worked out from the capture time{minutes !== null && `, ${formatMarketTimestamp(data.timestamp)}`}, as √(390 ÷ minutes left). Volatility stays fixed and the option stays at the money. Regular 9:30 to 4:00 hours are assumed, so early closes and holidays are not handled.</p>
  </div>;
}

export const GammaDecayClock = memo(GammaDecayClockComponent);
