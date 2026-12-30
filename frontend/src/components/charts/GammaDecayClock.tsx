'use client';

import { memo } from 'react';
import { SESSION_CLOSE, SESSION_OPEN, easternMinutes } from '@/lib/ladder';
import { formatMarketTimestamp } from '@/lib/utils';
import type { GEXSnapshot } from '@/types';

const weekday = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short' });

/** How much faster gamma reacts now than at the open, from time alone. */
function GammaDecayClockComponent({ data }: { data?: GEXSnapshot | null }) {
  if (!data) return null;
  const captured = Date.parse(data.timestamp);
  const minutes = easternMinutes(captured);
  // The server knows holidays and early closes. Captures from before it said so assume a 4:00 close.
  const known = data.metrics?.minutes_to_close;
  const remaining = typeof known === 'number' ? known
    : minutes === null || ['Sat', 'Sun'].includes(weekday.format(captured)) ? NaN : SESSION_CLOSE - minutes;
  const elapsed = (minutes ?? NaN) - SESSION_OPEN;
  const inSession = remaining > 0 && elapsed >= 0;
  return <div className="stack">
    <dl className="stats">
      <div><dt>Time to the close</dt><dd>{!inSession ? '—' : remaining < 1 ? '<1m' : `${Math.floor(remaining / 60)}h ${Math.floor(remaining % 60)}m`}</dd></div>
      <div><dt>Gamma against 9:30</dt><dd>{inSession ? `${Math.sqrt((elapsed + remaining) / remaining).toFixed(2)}×` : '—'}</dd></div>
    </dl>
    {!inSession && <p className="notice">This capture is outside regular hours, so there is nothing to work out.</p>}
    <p className="prose">Worked out from the capture time{minutes !== null && `, ${formatMarketTimestamp(data.timestamp)}`}, as √(minutes in the session ÷ minutes left). Volatility stays fixed and the option stays at the money.</p>
  </div>;
}

export const GammaDecayClock = memo(GammaDecayClockComponent);
