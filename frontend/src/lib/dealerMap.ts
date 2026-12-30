/** Reads the dealer map: what hedging does, and how much of it there is, at any price and time. */
import type { DealerMapResponse } from '@/types';
import { clamp } from './plot';
import { formatGEX, formatLevel } from './utils';

const MINUTE = 60_000;
const YEAR = 365.25 * 24 * 60 * MINUTE;

/** The response with its times as numbers. Dollars stay in millions. */
export interface DealerField extends Pick<DealerMapResponse, 'symbol' | 'prices' | 'gamma' | 'hedge' | 'still'> {
  times: number[];
  /** The times from now on, which `hedge` and `still` are for. */
  ahead: number[];
  opens: number;
  closes: number;
  now: number;
  spot: number;
  volatility: number;
  /** Nothing of the session is left, so there is only a day to look back on. */
  over: boolean;
}

/** `ended` is a capture whose session has since closed. The last one is often from a minute or two before. */
export function readMap(map: DealerMapResponse, ended = false): DealerField {
  const times = map.times.map((time) => Date.parse(time));
  const left = Date.parse(map.closes_at) - Date.parse(map.now);
  return {
    symbol: map.symbol, prices: map.prices, gamma: map.gamma, hedge: map.hedge, still: map.still,
    times, ahead: times.slice(map.first_ahead),
    opens: Date.parse(map.opens_at), closes: Date.parse(map.closes_at), now: Date.parse(map.now),
    spot: map.spot_price, volatility: map.implied_volatility,
    over: left <= (ended ? 3 * MINUTE : 0),
  };
}

/** Where a value lies in a rising list: the entry before it, and how far on to the next one. */
export function bracket(values: number[], value: number): [index: number, share: number] {
  if (values.length < 2 || value <= values[0]) return [0, 0];
  let [low, high] = [0, values.length - 1];
  if (value >= values[high]) return [high - 1, 1];
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (values[middle] <= value) low = middle; else high = middle;
  }
  return [low, (value - values[low]) / (values[high] - values[low])];
}

function sample(grid: number[][], times: number[], prices: number[], time: number, price: number): number {
  const [row, down] = bracket(times, time);
  const [column, along] = bracket(prices, price);
  const at = (index: number) => {
    const values = grid[index] ?? grid[grid.length - 1];
    return values[column] + (values[column + 1] - values[column]) * along;
  };
  return at(row) + (at(row + 1) - at(row)) * down;
}

/** Millions of dollars of hedging for each 1% move. Above zero it absorbs moves. */
export const gammaAt = (field: DealerField, time: number, price: number) => sample(field.gamma, field.times, field.prices, time, price);

/** Millions of dollars dealers would have bought since now if price were there then, or sold if below zero. */
export const hedgeAt = (field: DealerField, time: number, price: number) => sample(field.hedge, field.ahead, field.prices, time, price);

/**
 * The stretch of the day to draw. The rest of the session gets at least half of the width until its
 * last twenty minutes, because that is what the map is for, and it would be a sliver of a whole day.
 */
export function viewFor(field: DealerField, wholeDay: boolean): [from: number, to: number] {
  if (wholeDay || field.over) return [field.opens, field.closes];
  const back = Math.max(20 * MINUTE, (field.closes - field.now) * 0.75);
  return [Math.max(field.opens, field.now - back), field.closes];
}

/** The size that gets full colour. The strongest few spots go past it, or they would dim all the others. */
export function fullColour(field: DealerField, [from, to]: [number, number]): number {
  const sizes = field.gamma.flatMap((row, index) => (field.times[index] >= from && field.times[index] <= to ? row.map(Math.abs) : []));
  sizes.sort((a, b) => a - b);
  return Math.max(sizes[Math.floor(sizes.length * 0.97)] ?? 0, 1);
}

/** Follows the price where hedging changes sides, from now outwards, for as long as there is one line to follow. */
export function zeroLine(field: DealerField): [time: number, price: number][] {
  const { prices, times, gamma, spot } = field;
  const crossings = (row: number[]) => row.flatMap((value, index) => {
    const next = row[index + 1];
    // Zero counts as above, so a crossing exactly on a listed price is found once
    return next === undefined || value < 0 === next < 0 ? [] : [prices[index] + (prices[index + 1] - prices[index]) * (value / (value - next))];
  });
  const nearest = (candidates: number[], price: number) => candidates.reduce<number | null>((best, candidate) => (best === null || Math.abs(candidate - price) < Math.abs(best - price) ? candidate : best), null);
  const start = times.length - field.ahead.length;
  const first = nearest(crossings(gamma[start]), spot);
  if (first === null) return [];
  const furthest = (prices[prices.length - 1] - prices[0]) / 30;
  const follow = (step: 1 | -1) => {
    const found: [number, number][] = [];
    let price = first;
    for (let index = start + step; index >= 0 && index < times.length; index += step) {
      const next = nearest(crossings(gamma[index]), price);
      if (next === null || Math.abs(next - price) > furthest) break;
      found.push([times[index], next]);
      price = next;
    }
    return found;
  };
  return [...follow(-1).reverse(), [times[start], first], ...follow(1)];
}

export interface Stretch { pushes: boolean; /** Millions of dollars at each price, starting and ending where the colour changes. */ trades: { price: number; amount: number }[] }

/**
 * What dealers would trade to follow price to every level at one time, cut where the trades change
 * from pushing price along to leaning against it. That happens at the current price and at zero.
 */
export function hedgeProfile(field: DealerField, time: number): Stretch[] {
  const at = (price: number) => ({ price, amount: hedgeAt(field, time, price) });
  const levels = [...new Set([...field.prices, field.spot])].sort((a, b) => a - b).map(at);
  const stretches: Stretch[] = [];
  levels.slice(1).forEach((to, index) => {
    const from = levels[index];
    const crossing = from.amount * to.amount < 0 ? from.price + (to.price - from.price) * (from.amount / (from.amount - to.amount)) : null;
    const pieces = crossing === null ? [[from, to]] : [[from, { price: crossing, amount: 0 }], [{ price: crossing, amount: 0 }, to]];
    pieces.forEach(([start, end]) => {
      const pushes = (start.amount + end.amount) * (start.price + end.price - 2 * field.spot) > 0;
      const last = stretches[stretches.length - 1];
      if (last?.pushes === pushes) last.trades.push(end);
      else stretches.push({ pushes, trades: [start, end] });
    });
  });
  return stretches;
}

/** How far the options expect price to have moved by then. Two times out of three it stays inside. */
export const expectedMove = (field: DealerField, time: number) => field.spot * field.volatility * Math.sqrt(Math.max(time - field.now, 0) / YEAR);

type Colour = readonly [red: number, green: number, blue: number];
const NEUTRAL: Colour = [23, 23, 22];
const ABSORBS: readonly Colour[] = [NEUTRAL, [30, 58, 69], [66, 128, 148], [111, 179, 200], [205, 234, 242]];
const PUSHES: readonly Colour[] = [NEUTRAL, [74, 41, 25], [158, 82, 43], [217, 119, 63], [255, 214, 184]];

/** The colour for a share of full size, from −1 (pushes moves along) through dark to 1 (absorbs them). */
export function fieldColour(share: number): Colour {
  const stops = share < 0 ? PUSHES : ABSORBS;
  // A square root, so that weak gamma can still be told from none.
  const place = Math.sqrt(Math.min(Math.abs(share), 1)) * (stops.length - 1);
  const from = Math.min(Math.floor(place), stops.length - 2);
  return [0, 1, 2].map((part) => stops[from][part] + (stops[from + 1][part] - stops[from][part]) * (place - from)) as unknown as Colour;
}

const SHADES = 256;
const PALETTE = Array.from({ length: SHADES * 2 + 1 }, (_, index) => fieldColour((index - SHADES) / SHADES));
/** What has already happened is drawn darker than what could still happen. */
const PAST = 0.5;

/** The map as pixels, `width` across the view and `height` over the prices, highest price on top. */
export function fieldPixels(field: DealerField, [from, to]: [number, number], width: number, height: number): Uint8ClampedArray<ArrayBuffer> {
  const pixels = new Uint8ClampedArray(width * height * 4);
  const full = fullColour(field, [from, to]);
  const { prices, times, gamma } = field;
  const rows = Array.from({ length: height }, (_, y) => bracket(prices, prices[prices.length - 1] - ((y + 0.5) / height) * (prices[prices.length - 1] - prices[0])));
  for (let x = 0; x < width; x += 1) {
    const time = from + ((x + 0.5) / width) * (to - from);
    const [index, share] = bracket(times, time);
    const [left, right] = [gamma[index], gamma[index + 1] ?? gamma[index]];
    const light = time < field.now && !field.over ? PAST : 1;
    for (let y = 0; y < height; y += 1) {
      const [price, along] = rows[y];
      const before = left[price] + (left[price + 1] - left[price]) * along;
      const after = right[price] + (right[price + 1] - right[price]) * along;
      const colour = PALETTE[Math.round(clamp((before + (after - before) * share) / full, -1, 1) * SHADES) + SHADES];
      const at = (y * width + x) * 4;
      for (let part = 0; part < 3; part += 1) pixels[at + part] = NEUTRAL[part] + (colour[part] - NEUTRAL[part]) * light;
      pixels[at + 3] = 255;
    }
  }
  return pixels;
}

const clockFormat = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' });
export const clockAt = (time: number) => clockFormat.format(time);

/** Dollars without a sign, from millions: $1.24B, $640M. */
export const dollars = (millions: number) => formatGEX(Math.abs(millions) * 1e6).replace(/^[+−]/, '');

/** Below this a figure is noise next to what the map is drawn with. */
const quiet = (field: DealerField) => fullColour(field, [field.opens, field.closes]) * 0.02;

/** A distance people would try: about a third of a percent, in round points. */
export function trialMove(spot: number): number {
  const rough = spot * 0.0032;
  const size = 10 ** Math.floor(Math.log10(rough));
  return ([1, 2, 5].findLast((unit) => unit * size <= rough) ?? 1) * size;
}

export interface Reading { lead: string; detail: string }

/** What the map says when nobody is pointing at it. `ended` is a capture whose session has since closed. */
export function readNow(field: DealerField, ended = false): Reading {
  const here = gammaAt(field, field.now, field.spot);
  const lead = Math.abs(here) < quiet(field) ? 'Hedging is close to neutral at this price.'
    : here < 0 ? 'Dealers push moves along at this price.' : 'Dealers absorb moves at this price.';
  if (field.over) return { lead: 'This session is over.', detail: 'The line shows where price went, and the colour what hedging did there.' };
  const points = trialMove(field.spot);
  const trade = (price: number) => {
    const amount = hedgeAt(field, field.now, price);
    return `${amount < 0 ? 'sell' : 'buy'} about ${dollars(amount)}`;
  };
  if (ended) return { lead: `This was the last capture of the session, from ${clockAt(field.now)}.`, detail: `If ${field.symbol} fell ${points} points from there, dealers would ${trade(field.spot - points)}. If it rose ${points}, they would ${trade(field.spot + points)}.` };
  return { lead, detail: `If ${field.symbol} fell ${points} points now, they would ${trade(field.spot - points)}. If it rose ${points}, they would ${trade(field.spot + points)}.` };
}

/** What dealers would have done by a price and time ahead, and which way that leans. */
export function readAhead(field: DealerField, time: number, price: number): Reading {
  const amount = hedgeAt(field, time, price);
  const move = price - field.spot;
  const when = time - field.now < MINUTE ? 'now' : `by ${clockAt(time)}`;
  const lead = `${formatLevel(price, 0)} ${when}:`;
  if (Math.abs(amount) < quiet(field)) return { lead, detail: 'dealers would have next to nothing to trade on the way there.' };
  const did = `dealers would ${when === 'now' ? '' : 'have '}${amount < 0 ? (when === 'now' ? 'sell' : 'sold') : when === 'now' ? 'buy' : 'bought'} about ${dollars(amount)}.`;
  const fromTime = hedgeAt(field, time, field.spot);
  if (Math.abs(move) < field.spot * 0.0004 && Math.abs(fromTime) > Math.abs(amount - fromTime)) return { lead, detail: `${did} That is mostly from time passing.` };
  return { lead, detail: `${did} That ${amount * move > 0 ? 'pushes the move along' : 'leans against the move'}.` };
}

/** What happened at a time that has passed. */
export function readPast(field: DealerField, time: number, price: number): Reading {
  const there = gammaAt(field, time, price);
  return {
    lead: `${clockAt(time)}:`,
    detail: `${field.symbol} was at ${formatLevel(price, 0)}, where hedging ${Math.abs(there) < quiet(field) ? 'was close to neutral' : there < 0 ? 'pushed moves along' : 'absorbed moves'}.`,
  };
}
