import { formatGEX, formatLevel } from '@/lib/utils';
import type { GEXSnapshot } from '@/types';

export type ToolId = 'field' | 'activity' | 'cascade' | 'clock' | 'still';

/** The headline finding for a tool, then how it works and what would make it wrong. */
export interface ToolNote { finding: string; limits: string[] }

const SOURCES: Record<string, string> = { tradier_rich: 'Tradier', yfinance_proxy: 'Yahoo' };

function fieldNote(data: GEXSnapshot): ToolNote {
  const levels = Object.entries(data.gex_by_strike ?? {}).map(([strike, gex]) => ({ strike: Number(strike), gex: Number(gex) })).filter((point) => Number.isFinite(point.gex) && point.gex !== 0);
  const top = levels.length ? levels.reduce((best, point) => (Math.abs(point.gex) > Math.abs(best.gex) ? point : best)) : null;
  return {
    finding: top ? `The ${formatLevel(top.strike, top.strike % 1 ? 2 : 0)} strike carries the most. ${top.gex > 0 ? 'Hedging there would lean against moves.' : 'Hedging there would push moves along.'}` : 'No strike has any gamma in this capture.',
    limits: [
      'Each circle is one strike, and its area is the size of its gamma. Dealers are assumed to be long every call and short every put, which nobody outside can check.',
      'Zero gamma is worked out with each contract’s volatility held fixed. No strike here is a price target, support or resistance.',
    ],
  };
}

function activityNote(data: GEXSnapshot): ToolNote | null {
  const hawkes = data.advanced_analytics?.hawkes;
  if (!hawkes) return null;
  const { call_intensity: calls, put_intensity: puts } = hawkes;
  const [more, less] = [Math.max(calls, puts), Math.min(calls, puts)];
  const times = less >= 0.05 && more / less >= 1.1 ? `, ${(more / less).toFixed(1)} to 1` : '';
  const confidence = typeof hawkes.confidence_score === 'number' && Number.isFinite(hawkes.confidence_score) ? ` It rates its own data ${Math.round(hawkes.confidence_score * 100)} out of 100.` : '';
  return {
    finding: !hawkes.baseline_ready ? 'Still learning what is normal. It needs a few captures.'
      : more < 0.005 ? 'Quiet just now. It rises when volume jumps between captures.'
      : calls > puts ? `Calls are busier than puts${times}.` : puts > calls ? `Puts are busier than calls${times}.` : 'Calls and puts are equally busy.',
    limits: [
      'In a Hawkes process one burst of activity makes the next more likely for a short while. Here a burst is a jump in a contract’s volume or open interest between two captures, and its effect halves about every 1.4 seconds.',
      `The jumps come from ${SOURCES[hawkes.provider_mode ?? ''] ?? 'the'} volume and open interest. They don’t say who bought or who sold.${confidence}`,
      'The squeeze score says how lopsided activity is against the last few captures. It is not a probability. The chart fills while the app is open and starts again when it closes.',
    ],
  };
}

function cascadeNote(data: GEXSnapshot): ToolNote {
  const net = data.net_gex;
  return {
    finding: net > 0 ? 'Dealers would sell after a rise and buy after a fall.'
      : net < 0 ? 'Dealers would buy after a rise and sell after a fall.'
      : 'Net GEX is zero, so there is nothing to hedge on the first move.',
    limits: [
      `Net GEX is ${formatGEX(net)} for each 1% move. At most six rounds are played out, with no change in gamma as price moves.`,
      'The size assumes $2B of hedging moves SPX one point. That figure is made up, so read the direction and not the size.',
      'Real impact depends on how much is resting in the market and on everyone else’s orders. This does not estimate the chance of a crash or a squeeze.',
    ],
  };
}

const CLOCK_NOTE: ToolNote = {
  finding: 'At the money, the same move needs more hedging as expiry gets close.',
  limits: [
    'Worked out from the capture time as √(minutes in the session ÷ minutes left). Volatility stays fixed and the option stays at the money.',
    'This is one option at the money, not the whole chain. Strikes away from the price lose gamma as time runs out.',
  ],
};

function stillNote(data: GEXSnapshot): ToolNote | null {
  const flows = data.advanced_analytics?.charm_vanna;
  if (!flows) return null;
  const [time, volatility] = [Math.abs(flows.charm_flow), Math.abs(flows.vanna_flow)];
  return {
    finding: time === 0 && volatility === 0 ? 'Neither time nor volatility calls for hedging here.' : `${time > volatility ? 'Time passing' : 'Falling volatility'} is the larger force.`,
    limits: [
      'Purple is charm: what dealers would trade as the next 30 minutes pass. Green is vanna: what they would trade if implied volatility fell one point.',
      'Both are what-ifs under the assumed positions, with the price standing still. They are not orders anyone has seen.',
    ],
  };
}

export function noteFor(tool: ToolId, data: GEXSnapshot): ToolNote | null {
  return tool === 'field' ? fieldNote(data) : tool === 'activity' ? activityNote(data) : tool === 'cascade' ? cascadeNote(data) : tool === 'clock' ? CLOCK_NOTE : stillNote(data);
}
