import { formatGEX, formatLevel, hasZeroGammaCrossing } from '@/lib/utils';
import type { GEXSnapshot } from '@/types';

export type ModelId = 'strikes' | 'cascade' | 'time' | 'flow';

/** The headline finding for a model, then what would make it wrong. */
export interface ModelNote { finding: string; limits: string[] }

function strikesNote(data: GEXSnapshot): ModelNote | null {
  const levels = Object.entries(data.gex_by_strike ?? {}).map(([strike, gex]) => ({ strike: Number(strike), gex: Number(gex) })).filter((point) => Number.isFinite(point.gex) && point.gex !== 0);
  if (!levels.length) return null;
  const top = levels.reduce((best, point) => (Math.abs(point.gex) > Math.abs(best.gex) ? point : best));
  const distance = data.zero_gamma_level - data.spot_price;
  return {
    finding: `The ${formatLevel(top.strike, 0)} strike carries the most, ${formatGEX(top.gex)}. ${top.gex > 0 ? 'Hedging there would lean against moves.' : 'Hedging there would push moves along.'}`,
    limits: [
      ...(hasZeroGammaCrossing(data) && data.zero_gamma_level > 0 ? [`Zero gamma is ${formatLevel(Math.abs(distance))} points ${distance > 0 ? 'above' : 'below'} spot, with each contract’s volatility held fixed.`] : []),
      'The centre of positive gamma sums up this capture. It is not a price target, support or resistance.',
    ],
  };
}

function cascadeNote(data: GEXSnapshot): ModelNote {
  const net = data.net_gex;
  return {
    finding: net > 0 ? `Net GEX is ${formatGEX(net)}. Dealers would sell after a rise and buy after a fall.`
      : net < 0 ? `Net GEX is ${formatGEX(net)}. Dealers would buy after a rise and sell after a fall.`
      : 'Net GEX is zero, so there is nothing to hedge on the first move.',
    limits: [
      'At most six rounds are played out, with no change in gamma as price moves.',
      'Real impact depends on how much is resting in the market and on everyone else’s orders. This does not estimate the chance of a crash or a squeeze.',
    ],
  };
}

const TIME_NOTE: ModelNote = {
  finding: 'At the money, gamma grows as expiry gets close. In the last hour the same move calls for far more hedging than in the morning.',
  limits: ['This is one option at the money, not the whole chain. Strikes away from spot lose gamma as time runs out.'],
};

function flowNote(data: GEXSnapshot): ModelNote | null {
  const flows = data.advanced_analytics?.charm_vanna;
  const activity = data.advanced_analytics?.hawkes;
  const hasFlows = Boolean(flows && (flows.charm_flow !== 0 || flows.vanna_flow !== 0));
  if (!hasFlows && !activity) return null;
  const parts: string[] = [];
  if (flows && hasFlows) parts.push(`${Math.abs(flows.charm_flow) > Math.abs(flows.vanna_flow) ? 'Time decay' : 'Falling volatility'} is the larger force.`);
  if (activity) {
    const { call_intensity: calls, put_intensity: puts } = activity;
    parts.push(calls > puts ? 'Calls were busier than puts.' : puts > calls ? 'Puts were busier than calls.'
      : calls < 0.2 ? 'Calls and puts were balanced and quiet.' : 'Calls and puts were balanced, but both busy.');
  }
  return { finding: parts.join(' '), limits: ['Activity is worked out from changes in volume and open interest between captures, never from actual orders.'] };
}

export function noteFor(model: ModelId, data: GEXSnapshot | null): ModelNote | null {
  if (!data) return null;
  if (model === 'strikes') return strikesNote(data);
  if (model === 'cascade') return cascadeNote(data);
  return model === 'time' ? TIME_NOTE : flowNote(data);
}
