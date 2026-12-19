import test from 'node:test';
import assert from 'node:assert/strict';
import { mobileArenaRails } from '../public/js/arena-layout.js';
import { ARENA } from '../shared/constants.js';

test('the wider iPhone layout keeps the entire arena and its HUD in separate areas', () => {
  const safe = { left: 47, right: 47, top: 0, bottom: 21 };
  const width = 926, height = 374;
  const result = mobileArenaRails(width, height, safe, ARENA);
  assert.ok(result);
  const h = height - result.insets.top - result.insets.bottom - 12;
  const w = h * ARENA.w / ARENA.h;
  assert.ok(h / height > 0.9);
  assert.ok(w * h > width * height / 2);
  assert.ok(w < width - result.rail * 2);
  assert.ok(result.rail - safe.left - 6 >= 88);
});
test('portrait and narrow landscape retain their existing arrangement', () => {
  const safe = { left: 40, right: 40, top: 0, bottom: 0 };
  assert.equal(mobileArenaRails(390, 844, safe, ARENA), null);
  assert.equal(mobileArenaRails(650, 350, safe, ARENA), null);
  assert.equal(mobileArenaRails(880, 210, safe, ARENA), null);
});
