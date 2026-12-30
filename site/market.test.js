import assert from 'node:assert/strict';
import test from 'node:test';
import { CHAIN, Day, OPEN_PRICE, netGex, strikeGex } from './market.js';

test('gives the same gamma exposure as the app', () => {
  // From GEXCalculator in backend/app/core/gex_calculator.py: 1,000 calls, 195 minutes left.
  const close = (actual, expected) => assert.ok(Math.abs(actual / expected - 1) < 1e-3, `${actual} is not ${expected}`);
  close(strikeGex(7360, 7360, 1000, 195, 0.21), 726142393);
  close(strikeGex(7360, 7400, 1000, 195, 0.21), 297286535);
  close(strikeGex(7360, 7360, -1000, 385, 0.21), -4534817268);
});

test('the same push goes further where dealers are short gamma', () => {
  const push = (price) => {
    const day = new Day();
    day.price = price;
    day.minute = 200;
    day.grab(price + 5);
    day.step(0, 0.1);
    return day.price - price;
  };
  const held = CHAIN.reduce((best, [strike]) => (netGex(strike, 200, 0.21) > netGex(best, 200, 0.21) ? strike : best), OPEN_PRICE);
  const loose = CHAIN.reduce((worst, [strike]) => (netGex(strike, 200, 0.21) < netGex(worst, 200, 0.21) ? strike : worst), OPEN_PRICE);
  assert.ok(push(loose) > 1.5 * push(held));
});

test('dealers sell a rise when they are long gamma, and buy it when they are short', () => {
  for (const [price, sign] of [[7400, -1], [7300, 1]]) {
    const day = new Day();
    day.price = price;
    day.minute = 200;
    day.grab(price + 3);
    day.step(0, 0.1);
    assert.equal(Math.sign(day.traded), sign);
  }
});

test('a day ends at the close and leaves a full path', () => {
  const day = new Day();
  while (!day.done) day.step(1, 0.1);
  assert.ok(day.path.every((price) => Math.abs(price - OPEN_PRICE) <= 130));
  assert.ok(new Set(day.path).size > 300);
});

test('the hand feels the ground that is drawn, right up to the close', () => {
  const day = new Day();
  day.minute = 385;
  day.price = 7393;
  assert.equal(day.gex, netGex(7393, 385, day.volatility));
  assert.ok(day.gex < 0 && day.hold < 1);
});
