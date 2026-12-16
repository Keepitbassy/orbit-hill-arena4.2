import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createServer } from '../server/server.js';

function client(port) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const inbox = [];
  const waiters = [];
  ws.on('message', (d) => {
    const msg = JSON.parse(d);
    inbox.push(msg);
    for (const w of [...waiters]) if (w.pred(msg)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(msg); }
  });
  return {
    ws,
    send: (m) => ws.send(JSON.stringify(m)),
    wait: (pred, ms = 4000) => new Promise((resolve, reject) => {
      const hit = inbox.find(pred);
      if (hit) { inbox.splice(inbox.indexOf(hit), 1); resolve(hit); return; }
      const w = { pred, resolve };
      waiters.push(w);
      setTimeout(() => reject(new Error('timeout')), ms);
    }),
    open: () => new Promise((r) => ws.on('open', r)),
  };
}

test('sala de 4: anfitrión + invitado con 2 mandos, sin quinto piloto', async () => {
  const app = createServer({ port: 0 });
  const { port } = await app.listen();
  try {
    const a = client(port);
    await a.open();
    a.send({ t: 'create', pilots: [{ name: 'Ana', ship: 'manta' }], settings: { mode: 'knockout', map: 'rebote' } });
    const { code } = await a.wait((m) => m.t === 'joined');
    const b = client(port);
    await b.open();
    b.send({ t: 'join', code, pilots: [{ name: 'Beto' }] });
    await b.wait((m) => m.t === 'joined');
    b.send({ t: 'addPilot', pilot: { name: 'Mando 2', pad: 1 } });
    b.send({ t: 'addPilot', pilot: { name: 'Mando 3', pad: 2 } });
    const room = await a.wait((m) => m.t === 'room' && m.pilots.length === 4);
    assert.equal(room.settings.mode, 'knockout');
    b.send({ t: 'addPilot', pilot: { name: 'Sobra', pad: 3 } });
    await b.wait((m) => m.t === 'error');
    const c = client(port);
    await c.open();
    c.send({ t: 'join', code, pilots: [{ name: 'Cata' }] });
    const err = await c.wait((m) => m.t === 'error');
    assert.match(err.msg, /llena/);

    a.send({ t: 'start' });
    const snap = await b.wait((m) => m.t === 's');
    assert.equal(snap.sh.length, 4);
    assert.equal(snap.map, 'rebote');
    // Solo se aceptan entradas de los pilotos propios
    b.send({ t: 'i', s: [[0, 1, 1, 0, null, 0, 0]] });
    await new Promise((r) => setTimeout(r, 200));
    const match = app.rooms.get(code).match;
    assert.equal(match.ships.get(0).ack, 0);
    b.send({ t: 'i', s: [[1, 1, 1, 0, 0.5, 1, 0]] });
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(match.ships.get(1).ack, 1);
    for (const x of [a, b, c]) x.ws.close();
  } finally {
    await app.close();
  }
});

test('si un jugador se va en plena partida, un bot toma su nave', async () => {
  const app = createServer({ port: 0 });
  const { port } = await app.listen();
  try {
    const a = client(port);
    await a.open();
    a.send({ t: 'create', pilots: [{ name: 'Ana' }], settings: { bots: false } });
    const { code } = await a.wait((m) => m.t === 'joined');
    const b = client(port);
    await b.open();
    b.send({ t: 'join', code, pilots: [{ name: 'Beto' }] });
    await b.wait((m) => m.t === 'joined');
    a.send({ t: 'start' });
    await a.wait((m) => m.t === 's');
    b.ws.close();
    await new Promise((r) => setTimeout(r, 300));
    const ship = app.rooms.get(code).match.ships.get(1);
    assert.equal(ship.bot, true);
    assert.ok(ship.brain);
    a.ws.close();
  } finally {
    await app.close();
  }
});

test('partida rápida entra directo a Rey de la colina con tres bots', async () => {
  const server = createServer({ port: 0 });
  const { port } = await server.listen();
  const pilot = client(port);
  const rooms = [];
  pilot.ws.on('message', (data) => {
    const msg = JSON.parse(data);
    if (msg.t === 'room') rooms.push(msg);
  });
  try {
    await pilot.open();
    pilot.send({ t: 'create', quick: true, pilots: [{ name: 'Sol', ship: 'manta' }], settings: { mode: 'duelo', bots: false } });
    const joined = await pilot.wait((m) => m.t === 'joined');
    const snap = await pilot.wait((m) => m.t === 's');
    assert.equal(joined.quick, true);
    assert.equal(rooms.length, 1);
    const [room] = rooms;
    assert.equal(room.playing, true);
    assert.equal(room.settings.mode, 'colina');
    assert.equal(room.settings.rounds, 2);
    assert.equal(room.roster.filter((p) => p.bot).length, 3);
    assert.equal(room.roster[0].ship, 'manta');
    assert.equal(snap.map, 'orbita');
    assert.ok(snap.h);
  } finally {
    pilot.ws.close();
    await server.close();
  }
});

test('la versión de red comparte la arena sin publicar el estudio local', async () => {
  const lan = createServer({ port: 0, lan: true });
  const local = createServer({ port: 0 });
  const [lanAddr, localAddr] = await Promise.all([lan.listen(), local.listen()]);
  const pilot = client(lanAddr.port);
  const url = `http://127.0.0.1:${lanAddr.port}`;
  try {
    await pilot.open();
    const welcome = await pilot.wait((m) => m.t === 'welcome');
    assert.equal(welcome.study, false);
    const [game, art, shared, study, backup, editor, localStudy] = await Promise.all([
      fetch(`${url}/`, { method: 'HEAD' }),
      fetch(`${url}/assets/portada-orbital.webp`, { method: 'HEAD' }),
      fetch(`${url}/shared/constants.js`, { method: 'HEAD' }),
      fetch(`${url}/estudio/`, { method: 'HEAD' }),
      fetch(`${url}/estudio/canciones/pasaporte/study.respaldo-v1-original.json`, { method: 'HEAD' }),
      fetch(`${url}/estudio/api/save?cancion=pasaporte`, { method: 'POST' }),
      fetch(`http://127.0.0.1:${localAddr.port}/estudio/`, { method: 'HEAD' }),
    ]);
    assert.deepEqual([game, art, shared, study, backup, editor, localStudy].map((r) => r.status), [200, 200, 200, 404, 404, 405, 200]);
    pilot.send({ t: 'create', pilots: [{ name: 'Sol' }], settings: { mode: 'relax', song: 'pasaporte' } });
    const room = await pilot.wait((m) => m.t === 'room');
    assert.deepEqual(room.songs, []);
    assert.equal(room.settings.mode, 'duelo');
    assert.equal(room.settings.song, 'none');
  } finally {
    pilot.ws.close();
    await Promise.all([lan.close(), local.close()]);
  }
});
