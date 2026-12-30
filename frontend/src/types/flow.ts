/** GET /api/flow/map. Dollars are in millions, times are ISO strings. */
export interface DealerMapResponse {
  symbol: string;
  provider: string;
  is_demo: boolean;
  opens_at: string;
  closes_at: string;
  now: string;
  spot_price: number;
  implied_volatility: number;
  net_gex: number;
  times: string[];
  prices: number[];
  /** Index of the first time that is not in the past. `hedge` and `still` start there. */
  first_ahead: number;
  gamma: number[][];
  hedge: number[][];
  volatility_points: number[];
  still: number[][];
  contracts: number;
}

export type Side = 'call' | 'put';

export interface PaceFit {
  usual: number;
  now: number;
  /** Share of trades set off by earlier trades. Zero when the data shows none clearly. */
  echo: number;
  half_life: number | null;
  /** Minutes until half of a burst is gone. */
  fades_in: number | null;
  fitted_minutes: number;
  expected: (number | null)[];
  ahead: number[];
}

/** GET /api/flow/activity. One entry per stretch between two captures. */
export interface ActivityResponse {
  symbol: string;
  provider: string;
  is_demo: boolean;
  is_synthetic: boolean;
  opens_at: string;
  closes_at: string;
  now: string;
  captured_at: string | null;
  delay_minutes: number;
  needed_minutes: number;
  known_minutes: number;
  starts: string[];
  ends: string[];
  sides: Record<Side, { pace: number[]; fit: PaceFit | null }>;
  hottest: { strike: number; type: Side; contracts: number }[];
}
