import test from 'node:test';
import assert from 'node:assert/strict';
import { Match } from '../server/game.js';
import { BULLET, LASER, DT, SHIP, SHIP_HIT_RADIUS } from '../shared/constants.js';

function setup(teams = false) {
  const pilots = Array.from({ length: teams ? 3 : 2 }, (_, slot) => ({
    slot, name: 'P' + slot, ship: 'viper', bot: false, team: slot === 1 ? 'b' : 'a',
  }));
  const match = new Match({ pilots, settings: { mode: 'duelo', map: 'orbita', rounds: 2, teams, bots: false }, seed: 15 });
  match.rocks = [];
  const [source, target, ally] = [...match.ships.values()];
  Object.assign(source, { x: 200, y: 300, angle: 0, protectT: 0 });
  Object.assign(target, { x: 430, y: 300, protectT: 0, graceT: 0 });
  if (ally) Object.assign(ally, { x: 600, y: 700, protectT: 0 });
  return { match, source, target, ally };
}
function shot(match, source, target, offset) {
  match.bullets.push({ x: target.x - BULLET.speed * DT, y: target.y + offset, vx: BULLET.speed, vy: 0, life: 1, owner: source.slot, damage: BULLET.damage, r: BULLET.radius, bounces: 0 });
  match.stepWorld(true);
}
test('Arena: el roce visible cuenta, pero un disparo fuera no', () => {
  assert.equal(SHIP.radius, 13);
  assert.equal(SHIP_HIT_RADIUS, 16);
  for (const [offset, damage] of [[19, BULLET.damage], [21, 0]]) {
    const { match, source, target } = setup();
    const hp = target.hp;
    shot(match, source, target, offset);
    assert.equal(target.hp, hp - damage);
  }
});
test('Arena: el láser usa el mismo nuevo margen', () => {
  for (const [offset, damage] of [[20, LASER.damage], [22, 0]]) {
    const { match, source, target } = setup();
    const hp = target.hp;
    target.y += offset;
    source.laserShots = 1;
    match.fireLaser(source);
    assert.equal(target.hp, hp - damage);
  }
});
test('Arena: la esquiva y la protección inicial no reciben daño', () => {
  for (const property of ['dashT', 'protectT']) {
    const { match, source, target } = setup();
    target[property] = 1;
    const hp = target.hp;
    shot(match, source, target, 19);
    assert.equal(target.hp, hp);
  }
});
test('Arena: el nuevo margen no produce fuego amigo', () => {
  const { match, source, ally } = setup(true);
  const hp = ally.hp;
  shot(match, source, ally, 19);
  assert.equal(ally.hp, hp);
});
