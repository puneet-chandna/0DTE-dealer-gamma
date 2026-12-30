import type { GEXSnapshot } from '@/types';
import { SESSION_CLOSE, SESSION_OPEN, easternMinutes } from './ladder';

const weekday = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short' });

export interface SessionClock { /** Minutes since 9:30, and the minutes left. */ elapsed: number; remaining: number }

/** How far into the session a capture was taken, or null when it was outside regular hours. */
export function sessionClock(data: Pick<GEXSnapshot, 'timestamp' | 'metrics'>): SessionClock | null {
  const captured = Date.parse(data.timestamp);
  const minutes = easternMinutes(captured);
  if (minutes === null) return null;
  // The server knows holidays and early closes. Captures from before it said so assume a 4:00 close.
  const known = data.metrics?.minutes_to_close;
  const remaining = typeof known === 'number' ? known
    : ['Sat', 'Sun'].includes(weekday.format(captured)) ? NaN : SESSION_CLOSE - minutes;
  const elapsed = minutes - SESSION_OPEN;
  return remaining > 0 && elapsed >= 0 ? { elapsed, remaining } : null;
}

/** Gamma of an option at the money against 9:30, from time alone: √(minutes in the session ÷ minutes left). */
export const gammaFactor = (session: number, remaining: number) => Math.sqrt(session / remaining);

export const timeLeft = (minutes: number) => (minutes < 1 ? '<1m' : `${Math.floor(minutes / 60)}h ${Math.floor(minutes % 60)}m`);
