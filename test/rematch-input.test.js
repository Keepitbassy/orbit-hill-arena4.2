import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Room } from '../server/room.js';

const row = (seq, mx = 0, my = 0) => [[0, seq, mx, my, null, 0, 0, 0, 0, 0, 0]];
function createRoom() {
  const room = new Room('TEST', { settings: { bots: true, map: 'orbita', mode: 'colina' } });
  room.addClient({ id: 'host', send() {} }, [{ name: 'Piloto' }]);
  assert.equal(room.start('host').error, null);
  room.stop();
  return room;
}

test('revancha descarta controles atrasados y acepta movimiento desde la primera secuencia', (t) => {
  const room = createRoom();
  t.after(() => room.stop());
  const previous = room.matchNo;
  room.match.phase = 'end';
  room.rematch('host');
  room.stop();
  assert.equal(room.matchNo, previous + 1);
  const ship = room.match.ships.get(0);

  room.input('host', row(12000), previous, room.code);
  room.input('host', row(12001), room.matchNo, 'OTRA');
  room.input('host', row(12002), room.matchNo);
  room.match.step(); // consume cualquier entrada que llegó durante «3, 2, 1»
  assert.equal(ship.ack, 0, 'un mensaje viejo no debe adelantar la secuencia');
  assert.equal(ship.queue.length, 0);

  while (room.match.phase === 'intro') room.match.step();
  const spawn = { x: ship.x, y: ship.y };
  const mx = Math.cos(ship.angle);
  const my = Math.sin(ship.angle);
  for (let seq = 1; seq <= 15; seq++) {
    room.input('host', row(seq, mx, my), room.matchNo, room.code);
    room.match.step();
  }
  assert.equal(ship.ack, 15);
  assert.ok(Math.hypot(ship.x - spawn.x, ship.y - spawn.y) > 2, 'la nave debe salir del punto de aparición');
});

test('controles válidos en la primera partida, pero no en resultados', (t) => {
  const room = createRoom();
  t.after(() => room.stop());
  const ship = room.match.ships.get(0);
  room.input('host', row(1, 1), room.matchNo, room.code);
  room.match.step();
  assert.equal(ship.ack, 1);
  room.match.phase = 'end';
  room.input('host', row(2, 1), room.matchNo, room.code);
  assert.equal(ship.queue.length, 0);
});

test('un cliente anterior sin identificador sigue funcionando en partida', (t) => {
  const room = createRoom();
  t.after(() => room.stop());
  room.input('host', row(1, 1));
  room.match.step();
  assert.equal(room.match.ships.get(0).ack, 1);
});
