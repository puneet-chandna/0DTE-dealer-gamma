// The market behind the page: example positions, their gamma, and a price you can push.
// The formula, clock and sign rule are the app's own (backend/app/core/gex_calculator.py).

export const SESSION = 390; // minutes, 9:30 AM to 4:00 PM
export const OPEN_PRICE = 7360;
export const HALF_RANGE = 130; // points shown on each side of the open
export const LAST = 1.5; // minutes left at the far edge. At zero, gamma no longer exists.

const YEAR = 365.25 * 24 * 60; // minutes
const CARRY = 0.0363 - 0.015; // interest rate less dividends
const BASE_VOLATILITY = 0.21;

/** Example net contracts at each strike: calls less puts, the usual guess at what dealers hold. */
export const CHAIN = [
  [7230, -700], [7240, -900], [7250, -4200], [7260, -900], [7270, -1500], [7280, -1100], [7290, -1900],
  [7300, -8200], [7310, -1700], [7320, -5200], [7330, 1900], [7340, 3600], [7350, 5200], [7360, 2600],
  [7370, 4600], [7380, -3900], [7390, -5400], [7400, 9400], [7410, 1500], [7420, 2700], [7430, 1100],
  [7440, 1200], [7450, 5100], [7460, 600], [7470, 700], [7480, 500], [7490, 300],
];

/** Volatility rises when the market falls, so pushing the price reshapes the ground under it. */
export const volatility = (price) =>
  BASE_VOLATILITY * Math.min(1.6, Math.max(0.75, 1 - 9 * (price / OPEN_PRICE - 1)));

/** Dollars dealers must trade for a 1% move, from one strike. */
export function strikeGex(price, strike, contracts, minute, sigma) {
  const years = Math.max(SESSION - minute, LAST) / YEAR;
  const spread = sigma * Math.sqrt(years);
  const d1 = (Math.log(price / strike) + (CARRY + (sigma * sigma) / 2) * years) / spread;
  const gamma = Math.exp(-0.5 * d1 * d1) / (price * spread * Math.sqrt(2 * Math.PI));
  return contracts * gamma * 100 * price * price * 0.01;
}

export function netGex(price, minute, sigma) {
  let total = 0;
  for (const [strike, contracts] of CHAIN) total += strikeGex(price, strike, contracts, minute, sigma);
  return total;
}

function random(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * One trading day. A move of dS makes dealers trade against it (positive gamma) or with it
 * (negative gamma), so the same push goes further where gamma is negative: dS / (1 + k * GEX).
 * This is the standard toy model of hedging pressure. It is a picture, not a forecast.
 */
export class Day {
  constructor(seed = 11) {
    this.path = new Float32Array(SESSION + 1);
    this.restart(seed);
  }

  restart(seed) {
    this.random = random(seed);
    this.minute = 0;
    this.price = OPEN_PRICE;
    this.path.fill(OPEN_PRICE);
    this.target = null;
    this.traded = 0;
    this.grabbedAt = OPEN_PRICE;
  }

  get gex() { return netGex(this.price, Math.min(this.minute, SESSION - 12), this.volatility); }
  get volatility() { return volatility(this.price); }
  /** How hard the ground holds: above 1 it damps a move, below 1 it adds to it. */
  get hold() { return Math.min(7, Math.max(0.3, 1 + 0.28 * (this.gex / 1e9))); }
  get done() { return this.minute >= SESSION; }

  grab(price) {
    if (this.target === null) this.recount();
    this.target = clampPrice(price);
  }

  /** Starts counting the push, and what dealers trade because of it, from here. */
  recount() {
    this.grabbedAt = this.price;
    this.traded = 0;
  }

  release() { this.target = null; }

  /** Moves the clock by `minutes` and the hand by `seconds` of real time. */
  step(minutes, seconds) {
    const before = this.price;
    const hold = this.hold;
    if (this.target !== null) {
      this.price += (this.target - this.price) * (1 - Math.exp((-seconds * 9) / hold));
    } else if (minutes > 0) {
      const shock = Math.sqrt(-2 * Math.log(1 - this.random())) * Math.cos(2 * Math.PI * this.random());
      this.price += (shock * this.volatility * this.price * Math.sqrt(minutes / YEAR) * 1.5) / hold;
    }
    this.price = clampPrice(this.price);
    // Positive gamma: the price rises, so dealers sell.
    if (this.target !== null) this.traded -= this.gex * ((this.price - before) / before) * 100;

    const from = Math.floor(this.minute);
    this.minute = Math.min(SESSION, this.minute + minutes);
    for (let m = from + 1; m <= this.minute; m += 1) this.path[m] = this.price;
    this.path.fill(this.price, Math.floor(this.minute) + 1);
  }
}

const clampPrice = (price) =>
  Math.min(OPEN_PRICE + HALF_RANGE - 6, Math.max(OPEN_PRICE - HALF_RANGE + 6, price));
