import test from 'node:test';
import assert from 'node:assert/strict';
import { Match } from '../server/game.js';
import { MODES, ARENA, MAX_PILOTS, SHIP } from '../shared/constants.js';
import { MAPS, MAP_IDS, makeEnv } from '../shared/maps.js';
import { stepShip, neutralInput, stepBullet } from '../shared/physics.js';
import { sanitizeSettings } from '../server/room.js';

const bots = (n = 4) => Array.from({ length: n }, (_, s) => ({ slot: s, name: `B${s}`, ship: 'viper', bot: true, team: s % 2 ? 'b' : 'a' }));

function runToEnd(settings, seed = 7, maxTicks = 60 * 60 * 15) {
  const m = new Match({ pilots: bots(), settings: { rounds: 2, map: 'rotar', teams: false, bots: true, botLevel: 'normal', ...settings }, seed });
  let t = 0;
  while (m.phase !== 'end' && t < maxTicks) { m.step(); t++; if (t % 2 === 0) m.snapshot(); }
  return { m, t };
}

test('cinco mapas tipo arena, sin la Ciudadela', () => {
  assert.equal(MAPS.length, 5);
  assert.ok(!MAP_IDS.includes('citadel'));
  assert.deepEqual(MAP_IDS, ['orbita', 'rebote', 'vortice', 'deriva', 'encoge']);
});

test('arena pequeña para 4 pilotos', () => {
  assert.equal(MAX_PILOTS, 4);
  assert.ok(ARENA.w * ARENA.h <= 1800 * 1200 * 0.5);
});

test('sin pantalla envolvente: la nave rebota en el borde', () => {
  const env = makeEnv(MAPS[0]);
  const ship = { x: ARENA.w - 20, y: 400, vx: 400, vy: 0, angle: 0 };
  const input = { ...neutralInput(), mx: 1 };
  for (let i = 0; i < 60; i++) stepShip(ship, input, 1 / 60, env);
  assert.ok(ship.x <= ARENA.w - SHIP.radius + 0.001, `x=${ship.x}`);
  assert.ok(ship.x > ARENA.w / 2);
});

test('las balas mueren contra el borde (no aparecen del otro lado)', () => {
  const env = makeEnv(MAPS[0]);
  const b = { x: 20, y: 400, vx: -900, vy: 0, life: 1, r: 4, bounces: 0 };
  let alive = true;
  for (let i = 0; i < 10 && alive; i++) alive = stepBullet(b, 1 / 60, env);
  assert.equal(alive, false);
});

for (const mode of MODES.filter((m) => m !== 'relax' && m !== 'ritmo')) {
  for (const teams of [false, true]) {
    test(`modo ${mode} ${teams ? '2v2' : 'libre'}: termina por rondas con un ganador`, () => {
      const { m, t } = runToEnd({ mode, teams });
      assert.equal(m.phase, 'end', `no terminó en ${t} ticks`);
      assert.ok(m.winner !== null);
      assert.equal(m.roundWins[m.winner], 2);
      assert.ok(m.round >= 2);
    });
  }
}

test('cada ronda arranca con intro y naves en las esquinas', () => {
  const m = new Match({ pilots: bots(), settings: { mode: 'duelo', map: 'orbita', rounds: 3, teams: false, bots: true, botLevel: 'normal' }, seed: 3 });
  assert.equal(m.phase, 'intro');
  for (const s of m.ships.values()) {
    assert.ok(s.x < 200 || s.x > ARENA.w - 200);
    assert.ok(s.y < 200 || s.y > ARENA.h - 200);
  }
});

test('Knockout: estrellarse contra el muro tras un golpe elimina', () => {
  const pilots = bots(2).map((p) => ({ ...p, bot: false }));
  const m = new Match({ pilots, settings: { mode: 'knockout', map: 'orbita', rounds: 3, teams: false, bots: false, botLevel: 'normal' }, seed: 1 });
  while (m.phase === 'intro') m.step();
  m.rocks = [];
  const a = m.ships.get(0);
  const b = m.ships.get(1);
  b.x = ARENA.w - 80; b.y = 400; b.protectT = 0;
  a.x = ARENA.w - 300; a.y = 400;
  b.pct = 90;
  m.hitShip(b, a, 0, 1, 0);
  for (let i = 0; i < 30 && b.alive; i++) m.step();
  assert.equal(b.alive, false);
  assert.equal(m.phase, 'outro');
  assert.equal(m.roundWinner, '0');
});

test('Bomba caliente: tocar a un rival pasa la bomba', () => {
  const pilots = bots(2).map((p) => ({ ...p, bot: false }));
  const m = new Match({ pilots, settings: { mode: 'bomba', map: 'orbita', rounds: 3, teams: false, bots: false, botLevel: 'normal' }, seed: 1 });
  while (m.phase === 'intro') m.step();
  m.rocks = [];
  for (let i = 0; i < 60 && !m.bomb; i++) m.step();
  assert.ok(m.bomb);
  const holder = m.ships.get(m.bomb.holder);
  const other = [...m.ships.values()].find((s) => s !== holder);
  other.x = holder.x + 20; other.y = holder.y;
  m.step();
  assert.equal(m.bomb.holder, other.slot);
});

test('la entrada del cliente se consume en orden y se confirma (ack)', () => {
  const pilots = bots(2).map((p) => ({ ...p, bot: false }));
  const m = new Match({ pilots, settings: { mode: 'duelo', map: 'orbita', rounds: 3, teams: false, bots: false, botLevel: 'normal' }, seed: 1 });
  for (let seq = 1; seq <= 5; seq++) m.pushInput(0, seq, { ...neutralInput(), mx: 1 });
  m.pushInput(0, 3, neutralInput()); // repetida: se ignora
  for (let i = 0; i < 5; i++) m.step();
  assert.equal(m.ships.get(0).ack, 5);
});

test('ajustes de sala saneados', () => {
  const s = sanitizeSettings({ mode: 'citadel', map: 'citadel', rounds: 9, teams: 'x', bots: false, botLevel: 'dificil' });
  assert.equal(s.mode, 'duelo');
  assert.equal(s.map, 'rotar');
  assert.equal(s.rounds, 3);
  assert.equal(s.teams, false);
  assert.equal(s.bots, false);
  assert.equal(s.botLevel, 'dificil');
  assert.equal(s.song, 'none');
});

test('canción de estudio: reloj continuo, golpe congela la arena y la esquiva a tiempo da escudo', () => {
  const song = { id: 'demo', length: 30, hits: [{ t: 5, text: 'Corte', type: 'corte' }] };
  const pilots = bots(2).map((p) => ({ ...p, bot: false }));
  const m = new Match({ pilots, settings: { mode: 'duelo', map: 'orbita', rounds: 3, teams: false, bots: false, botLevel: 'normal', song: 'demo' }, seed: 2, song });
  while (m.phase === 'intro') m.step();
  m.rocks = [];
  const a = m.ships.get(0);
  while (m.songT < 4.95) m.step();
  let seq = 1;
  m.pushInput(0, seq++, { ...neutralInput(), mx: 1 });
  m.step();
  // Llega el golpe: la nave queda quieta aunque empuje el stick.
  while (m.songT < 5.02) { m.pushInput(0, seq++, { ...neutralInput(), mx: 1 }); m.step(); }
  assert.ok(m.freezeT > 0);
  const x0 = a.x;
  for (let i = 0; i < 5; i++) { m.pushInput(0, seq++, { ...neutralInput(), mx: 1 }); m.step(); }
  assert.equal(a.x, x0);
  // Esquiva marcada a tiempo por el cliente → escudo
  m.pushInput(0, seq++, { ...neutralInput(), dash: true, beat: true });
  assert.ok(a.powers.escudo > 0);
  assert.equal(a.stats.beats, 1);
  const snap = m.snapshot();
  assert.equal(snap.so.id, 'demo');
  // La canción sigue de corrido entre rondas y vuelve a empezar al terminar.
  while (m.songT > 1) m.step();
  assert.ok(m.songT < 1);
});

test('Relax: cooperativo, sin daño, puntos por toques y termina con la canción', () => {
  const song = { id: 'demo', length: 12, hits: [{ t: 4, text: 'Golpe', type: 'atencion' }] };
  const pilots = bots(2).map((p) => ({ ...p, bot: false }));
  const m = new Match({ pilots, settings: { mode: 'relax', map: 'rotar', rounds: 3, teams: true, bots: true, botLevel: 'normal', song: 'demo' }, seed: 4, song });
  assert.equal(m.coop, true);
  assert.equal(m.enemies(m.ships.get(0), m.ships.get(1)), false);
  assert.ok(m.rocks.length >= 6);
  while (m.phase === 'intro') m.step();
  assert.equal(m.songT, 0); // la canción arranca con el ¡YA!
  const a = m.ships.get(0);
  let seq = 1;
  m.step();
  m.pushInput(0, seq++, { ...neutralInput(), tap: 12 }); // nota perfecta
  for (let i = 0; i < 6; i++) m.step();
  m.pushInput(0, seq++, { ...neutralInput(), tap: 11 }); // nota bien
  assert.equal(a.stats.notes, 2);
  assert.equal(a.combo, 2);
  assert.ok(a.stats.score >= 250);
  m.pushInput(0, seq++, { ...neutralInput(), tap: 9 }); // demasiado pronto: ignorado (anti-rebote)
  for (let i = 0; i < 6; i++) m.step();
  m.pushInput(0, seq++, { ...neutralInput(), tap: 9 }); // fallo: combo a cero
  assert.equal(a.combo, 0);
  // Un golpe solo cuenta cerca de un golpe real.
  for (let i = 0; i < 6; i++) m.step();
  m.pushInput(0, seq++, { ...neutralInput(), tap: 21 });
  assert.equal(a.stats.golpes, 0);
  while (m.songT < 3.9) m.step();
  m.pushInput(0, seq++, { ...neutralInput(), tap: 22 });
  assert.equal(a.stats.golpes, 1);
  // Las balas no dañan a los compañeros.
  const b = m.ships.get(1);
  m.hitShip(b, a, 50, 1, 0);
  assert.equal(b.alive, true);
  while (m.phase !== 'end' && m.tick < 60 * 30) m.step();
  assert.equal(m.phase, 'end');
  assert.equal(m.winner, 'coop');
  assert.ok(m.round === 1);
});

test('Relax usa el mapa grande Cosmos con física en todo el mapa', async () => {
  const { getMap, makeEnv } = await import('../shared/maps.js');
  const song = { id: 'demo', length: 6, hits: [] };
  const pilots = bots(1).map((p) => ({ ...p, bot: false }));
  const m = new Match({ pilots, settings: { mode: 'relax', map: 'orbita', rounds: 3, teams: false, bots: false, botLevel: 'normal', song: 'demo' }, seed: 9, song });
  assert.equal(m.mapId, 'cosmos');
  const env = makeEnv(getMap('cosmos'));
  assert.equal(env.w, ARENA.w * 2);
  assert.ok(m.rocks.some((r) => r.x > ARENA.w || r.y > ARENA.h));
  const a = m.ships.get(0);
  assert.ok(a.x > ARENA.w * 0.8 && a.y > ARENA.h * 0.8); // sale cerca del centro del mapa grande
});

test('Ritmo: minijuegos por sección, las notas disparan y el jefe cae', () => {
  const song = {
    id: 'demo', length: 30, bpm: 120,
    hits: [{ t: 21, text: 'Golpe', type: 'atencion' }],
    sections: [
      { t0: 0, t1: 6, kind: 'intro', label: 'Intro' },
      { t0: 6, t1: 16, kind: 'cuerpo', label: 'Verso' },
      { t0: 16, t1: 30, kind: 'coro', label: 'Coro' },
    ],
  };
  const pilots = bots(1).map((p) => ({ ...p, bot: false }));
  const m = new Match({ pilots, settings: { mode: 'ritmo', map: 'orbita', rounds: 3, teams: false, bots: false, botLevel: 'normal', song: 'demo' }, seed: 5, song });
  assert.equal(m.coop, true);
  while (m.phase === 'intro') m.step();
  m.step();
  assert.equal(m.game.g, 'escucha');
  const a = m.ships.get(0);
  let seq = 1;
  // Disparar con el stick no hace nada: aquí se dispara tocando.
  const before = m.bullets.length;
  for (let i = 0; i < 20; i++) { m.pushInput(0, seq++, { ...neutralInput(), aim: 0, fire: true }); m.step(); }
  assert.equal(m.bullets.filter((b) => b.owner === 0).length, before);
  m.pushInput(0, seq++, { ...neutralInput(), tap: 12 });
  assert.equal(m.bullets.filter((b) => b.owner === 0).length, 3); // nota perfecta = 3 disparos
  // Escucha: puntos dobles
  assert.ok(a.stats.score >= 300);
  // Lluvia: llegan cazadores
  while (m.songT < 12) m.step();
  assert.equal(m.game.g, 'lluvia');
  assert.ok(m.rocks.some((r) => r.hunter));
  // Un cazador que te toca: sin morir, sin combo, menos puntos
  a.combo = 5;
  const score = a.stats.score;
  m.hitShip(a, null, 0, 1, 0);
  assert.equal(a.alive, true);
  assert.equal(a.combo, 0);
  assert.ok(a.stats.score < score);
  // Coro: jefe
  while (m.songT < 16.2) m.step();
  assert.equal(m.game.g, 'jefe');
  assert.ok(m.boss);
  const hp = m.boss.hp;
  m.damageBoss(5, a);
  assert.equal(m.boss.hp, hp - 5);
  m.damageBoss(999, a);
  assert.equal(m.boss, null);
  assert.equal(a.stats.bosses, 1);
  for (let i = 0; i < 60 * 3; i++) m.step();
  assert.ok(m.boss, 'llega otro jefe');
  // El jefe dispara anillos y nadie muere en todo el coro.
  while (m.phase !== 'end' && m.tick < 60 * 40) m.step();
  assert.equal(m.phase, 'end');
  assert.equal(a.stats.deaths, 0);
  const snap = m.snapshot();
  assert.ok('gm' in snap && 'bo' in snap);
});

test('Ritmo: el golpe contra el jefe enciende un láser que dura lo que la nota si lo mantienes', () => {
  const song = {
    id: 'demo', length: 20, bpm: 120,
    hits: [{ t: 3, text: 'G1', type: 'atencion' }, { t: 8, text: 'G2', type: 'atencion' }],
    sections: [{ t0: 0, t1: 20, kind: 'coro', label: 'Coro' }],
  };
  const pilots = bots(1).map((p) => ({ ...p, bot: false }));
  const m = new Match({ pilots, settings: { mode: 'ritmo', map: 'orbita', rounds: 3, teams: false, bots: false, botLevel: 'normal', song: 'demo' }, seed: 7, song });
  while (m.phase === 'intro') m.step();
  m.step();
  assert.ok(m.boss);
  m.boss.hp = m.boss.max = 1000;
  const a = m.ships.get(0);
  let seq = 1;
  while (m.songT < 2.95) m.step();
  // Golpe con nota de 1 s, mantenido todo el tiempo
  m.pushInput(0, seq++, { ...neutralInput(), tap: 22, sus: 1, hold: true });
  assert.ok(a.lz);
  const hp0 = m.boss.hp;
  for (let i = 0; i < 70; i++) { m.pushInput(0, seq++, { ...neutralInput(), hold: true }); m.step(); }
  assert.equal(a.lz, null);
  assert.equal(a.stats.sustains, 1);
  assert.ok(hp0 - m.boss.hp > 12, `daño del láser: ${hp0 - m.boss.hp}`);
  // Segundo golpe: lo suelta enseguida → se apaga sin bono
  while (m.songT < 7.95) m.step();
  m.pushInput(0, seq++, { ...neutralInput(), tap: 21, sus: 2, hold: true });
  assert.ok(a.lz);
  for (let i = 0; i < 20; i++) { m.pushInput(0, seq++, { ...neutralInput(), hold: false }); m.step(); }
  assert.equal(a.lz, null);
  assert.equal(a.stats.sustains, 1);
});
