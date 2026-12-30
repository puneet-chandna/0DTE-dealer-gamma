import type { ActivityResponse, DealerMapResponse, PaceFit } from '@/types';

const HALF_HOUR = 30 * 60_000;
export const OPEN = Date.parse('2026-12-30T14:30:00Z');
/** 12:30 PM in New York, with three and a half hours left. */
export const NOW = OPEN + 6 * HALF_HOUR;
const iso = (time: number) => new Date(time).toISOString();

/**
 * A map with round numbers: price 7,300, zero gamma at 7,320, $5M of gamma more for each point up,
 * $10M bought for each point price rises, and $20M sold for every half hour that passes.
 */
export function dealerMap(over: Partial<DealerMapResponse> = {}): DealerMapResponse {
  const times = Array.from({ length: 14 }, (_, index) => iso(OPEN + index * HALF_HOUR));
  const prices = Array.from({ length: 21 }, (_, index) => 7200 + index * 10);
  const passed = times.slice(6).map((_, index) => index * -20);
  return {
    symbol: 'SPX', provider: 'yfinance', is_demo: false,
    opens_at: times[0], closes_at: times[13], now: iso(NOW),
    spot_price: 7300, implied_volatility: 0.16, net_gex: -1e8, contracts: 200,
    times, prices, first_ahead: 6,
    gamma: times.map(() => prices.map((price) => (price - 7320) * 5)),
    hedge: passed.map((sold) => prices.map((price) => (price - 7300) * 10 + sold)),
    volatility_points: [-1, 0, 1],
    still: [passed.map((sold) => sold - 5), passed, passed.map((sold) => sold + 5)],
    ...over,
  };
}

export const fit = (over: Partial<PaceFit> = {}): PaceFit => ({
  usual: 1000, now: 1000, echo: 0.6, half_life: 2, fades_in: 5, fitted_minutes: 60,
  expected: [900, 1000, 1100], ahead: Array.from({ length: 31 }, (_, index) => 1000 - index), ...over,
});

export function activity(over: Partial<ActivityResponse> = {}, fits: { call?: PaceFit | null; put?: PaceFit | null } = {}): ActivityResponse {
  const minute = (index: number) => iso(NOW - (3 - index) * 60_000);
  return {
    symbol: 'SPX', provider: 'yfinance', is_demo: false, is_synthetic: false,
    opens_at: iso(OPEN), closes_at: iso(OPEN + 13 * HALF_HOUR), now: iso(NOW), captured_at: iso(NOW),
    delay_minutes: 15, needed_minutes: 30, known_minutes: 60,
    starts: [0, 1, 2].map(minute), ends: [1, 2, 3].map(minute),
    sides: {
      call: { pace: [800, 1000, 1200], fit: fits.call === undefined ? fit() : fits.call },
      put: { pace: [2000, 2400, 14_000], fit: fits.put === undefined ? fit() : fits.put },
    },
    hottest: [{ strike: 7300, type: 'put', contracts: 48_400 }, { strike: 7310, type: 'call', contracts: 12_100 }],
    ...over,
  };
}
