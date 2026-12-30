/** Puts the trading pace into words. */
import type { ActivityResponse, PaceFit, Side } from '@/types';

/** 940, 12.4K, 1.2M. */
export function contracts(count: number): string {
  if (count >= 999_500) return `${(count / 1e6).toFixed(1)}M`;
  if (count >= 9_950) return `${(count / 1e3).toFixed(count >= 99_500 ? 0 : 1)}K`;
  return Math.round(count).toLocaleString('en-US');
}

export const SIDES: readonly Side[] = ['call', 'put'];
const NAMES: Record<Side, string> = { call: 'Calls', put: 'Puts' };
/** Less than this away from usual is not worth pointing out. */
const NOTABLE = 1.25;

export const againstUsual = (fit: PaceFit) => (fit.usual > 0 ? fit.now / fit.usual : 1);
export const times = (ratio: number) => `${ratio.toFixed(ratio < 9.95 ? 1 : 0)}×`;
export const share = (value: number) => `${Math.round(value * 100)}%`;
export const minutesText = (minutes: number) => (minutes < 1.5 ? 'about a minute' : `about ${Math.round(minutes)} minutes`);

/** The most telling thing about the pace right now, for somebody who has never seen this chart. */
export function describePace(activity: ActivityResponse, brief = false): string {
  const { call, put } = activity.sides;
  if (!activity.starts.length) {
    return activity.known_minutes || activity.captured_at ? 'One capture so far. The count starts with the next one, about a minute later.'
      : 'No trades counted this session. They are counted while the app is open and the market trades.';
  }
  if (!call.fit && !put.fit) {
    return `Counting trades. The model needs ${activity.needed_minutes} minutes to learn the usual pace and has ${Math.floor(activity.known_minutes)}.`;
  }
  const fits = SIDES.flatMap((side) => {
    const fit = activity.sides[side].fit;
    return fit ? [{ side, fit, ratio: againstUsual(fit) }] : [];
  });
  const far = (ratio: number) => Math.abs(Math.log(Math.max(ratio, 0.01)));
  const { side, fit, ratio } = fits.reduce((best, entry) => (far(entry.ratio) > far(best.ratio) ? entry : best));
  const name = NAMES[side];
  const echo = !brief && fit.echo >= 0.1 ? ` About ${share(fit.echo)} of ${side} trading is echo, set off by earlier trades.` : '';
  if (ratio >= NOTABLE) {
    const fade = fit.fades_in ? ` Without something new, half of this burst is gone in ${minutesText(fit.fades_in)}.` : '';
    return `${name} are trading at ${times(ratio)} their usual pace.${echo}${fade}`;
  }
  if (ratio <= 1 / NOTABLE) return `${name} are quieter than usual, at ${times(ratio)} their usual pace.${echo}`;
  return `Calls and puts are trading at about their usual pace.${echo}`;
}
