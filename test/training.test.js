import test from 'node:test';
import assert from 'node:assert/strict';
import { FlightTraining } from '../public/js/training.js';

test('entrenamiento exige volar, disparar, esquivar y mantener la colina', () => {
  const flight = new FlightTraining('manta');
  const distance = (target) => Math.hypot(target.x - flight.ship.x, target.y - flight.ship.y);
  const steer = (target, options = {}) => {
    const d = distance(target) || 1;
    flight.step({ mx: (target.x - flight.ship.x) / d, my: (target.y - flight.ship.y) / d, ...options });
  };
  const runUntil = (done, tick, limit = 600) => {
    for (let i = 0; i < limit && !done(); i++) tick();
    assert.ok(done(), `El entrenamiento se quedó en ${flight.stage}`);
  };
  const markers = () => flight.view(0).training;

  flight.step();
  assert.equal(flight.elapsed, 0);
  runUntil(() => flight.stage === 'shoot', () => steer(markers().gate));
  runUntil(() => flight.stage === 'dash', () => {
    const [target] = markers().targets;
    flight.step({ aim: Math.atan2(target.y - flight.ship.y, target.x - flight.ship.x), fire: true });
  });

  const { gate } = markers();
  runUntil(() => distance(gate) < 22, () => steer(gate));
  assert.equal(flight.stage, 'dash');
  steer(gate, { dash: true });
  assert.equal(flight.stage, 'capture');

  const zone = flight.view(0).hill;
  runUntil(() => distance(zone) < 25, () => steer(zone));
  for (let i = 0; i < 60; i++) flight.step();
  assert.ok(flight.capture > 0 && flight.capture < 3);
  runUntil(() => distance(zone) > zone.r + 30, () => flight.step({ mx: -1 }));
  assert.equal(flight.capture, 0);
  runUntil(() => distance(zone) < 25, () => steer(zone));
  runUntil(() => flight.complete, () => flight.step());
  assert.equal(flight.view(0).ships[0].model, 'manta');
  assert.equal(flight.objective().progress, 1);
});
