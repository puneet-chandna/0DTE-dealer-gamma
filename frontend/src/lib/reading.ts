import { hasZeroGammaCrossing } from '@/lib/utils';
import type { GEXSnapshot } from '@/types';

/** Inside this share of spot, ordinary quote noise can flip which side price is on. */
export const TOO_CLOSE = 0.0005;

export interface Reading { lead: string; detail: string }

/** One plain statement of where price sits and what the model says about it. */
export function readSnapshot(snapshot: GEXSnapshot | null): Reading | null {
  if (!snapshot || !Number.isFinite(snapshot.spot_price) || !Number.isFinite(snapshot.net_gex)) return null;
  const { spot_price: spot, zero_gamma_level: zero, net_gex: net } = snapshot;
  const behaviour = net > 0
    ? 'If dealers hold the assumed positions, their hedging leans against moves.'
    : net < 0
      ? 'If dealers hold the assumed positions, their hedging pushes in the direction of moves.'
      : 'The model shows no net hedging either way.';

  if (!hasZeroGammaCrossing(snapshot) || !Number.isFinite(zero) || zero <= 0) {
    return { lead: net > 0 ? 'Net gamma is positive.' : net < 0 ? 'Net gamma is negative.' : 'Net gamma is zero.', detail: behaviour };
  }
  const distance = spot - zero;
  const lead = `${Math.abs(distance).toFixed(2)} points ${distance >= 0 ? 'above' : 'below'} zero gamma.`;
  return Math.abs(distance) / spot < TOO_CLOSE
    ? { lead, detail: 'That is too close to call. A small move, or noise in the quotes, can flip this reading.' }
    : { lead, detail: behaviour };
}
