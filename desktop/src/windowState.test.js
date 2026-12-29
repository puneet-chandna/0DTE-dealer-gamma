'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { fitWindow } = require('./windowState');

const hd = { x: 0, y: 0, width: 1920, height: 1040 };
const wide = { x: 1920, y: 0, width: 5120, height: 1400 };

test('reopens where it was', () => {
  const saved = { x: 2000, y: 50, width: 3000, height: 1200, maximized: false };
  assert.deepEqual(fitWindow(saved, [hd, wide], hd), { bounds: { x: 2000, y: 50, width: 3000, height: 1200 }, maximized: false });
});

test('comes back to the main screen when the other one was unplugged', () => {
  const { bounds, maximized } = fitWindow({ x: 2000, y: 50, width: 3000, height: 1200 }, [hd], hd);
  assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 1920 && bounds.y + bounds.height <= 1040);
  assert.equal(maximized, true);
});

test('first run leaves room on an ultrawide and ignores a damaged file', () => {
  const { bounds, maximized } = fitWindow({ x: 'left' }, [wide], wide);
  assert.deepEqual(bounds, { x: 2688, y: 140, width: 3584, height: 1120 });
  assert.equal(maximized, false);
});
