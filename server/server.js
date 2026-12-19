// Orbit Hill · Arena 4 — servidor HTTP + WebSocket (un solo proceso).
//   npm start          → solo esta computadora (http://localhost:8800)
//   npm run start:lan  → también celulares y otras computadoras de tu Wi-Fi
// En Render (o cualquier hosting con PORT) escucha en 0.0.0.0 automáticamente.

import http from 'node:http';
import { readdirSync, renameSync, unlinkSync, writeFileSync, copyFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { WebSocketServer } from 'ws';
import { createStaticHandler } from './static.js';
import { Room, makeCode } from './room.js';
import { loadSongs } from './songs.js';
import { PROTOCOL, QUICK_MATCH_SETTINGS, VERSION } from '../shared/constants.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

export function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) out.push(a.address);
  }
  return out;
}

export function createServer({ port = 8800, host = '127.0.0.1', lan = false } = {}) {
  const rooms = new Map();
  const songsDir = join(root, 'public', 'estudio', 'canciones');
  const study = !lan && ['localhost', '127.0.0.1', '::1'].includes(host);
  let songs = study ? loadSongs(songsDir) : null;
  const statics = createStaticHandler({ publicDir: join(root, 'public'), sharedDir: join(root, 'shared'), study });

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, version: VERSION, rooms: rooms.size }));
      return;
    }
    if (url.pathname === '/info') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ lan, ips: lan ? lanAddresses() : [], port: server.address()?.port ?? port, version: VERSION }));
      return;
    }
    if (study && url.pathname === '/estudio/api/save' && req.method === 'POST') {
      saveStudy(req, res, url, songsDir, () => { songs = loadSongs(songsDir); });
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405);
      res.end();
      return;
    }
    if (!statics(req, res)) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('404');
    }
  });

  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });
  let nextClient = 1;

  wss.on('connection', (ws) => {
    const client = {
      id: `c${nextClient++}`,
      send: (data) => { if (ws.readyState === 1 && ws.bufferedAmount < 512 * 1024) ws.send(data); },
    };
    let room = null;
    const reply = (msg) => client.send(JSON.stringify(msg));
    reply({ t: 'welcome', id: client.id, v: VERSION, p: PROTOCOL, study });
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });

    ws.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(raw); } catch { return; }
      if (!msg || typeof msg !== 'object') return;
      switch (msg.t) {
        case 'i':
          room?.input(client.id, msg.s, msg.matchNo, msg.code);
          break;
        case 'create': {
          if (room) room.removeClient(client.id);
          const code = makeCode(rooms);
          const quick = msg.quick === true;
          room = new Room(code, {
            onEmpty: (r) => rooms.delete(r.code),
            settings: quick ? QUICK_MATCH_SETTINGS : msg.settings,
            songs: () => songs,
          });
          rooms.set(code, room);
          const pilots = Array.isArray(msg.pilots) && quick ? msg.pilots.slice(0, 1) : msg.pilots;
          room.addClient(client, pilots);
          reply({ t: 'joined', code, quick });
          if (quick) room.start(client.id);
          else room.broadcastRoom();
          break;
        }
        case 'join': {
          const code = String(msg.code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
          const target = rooms.get(code);
          if (!target) { reply({ t: 'error', msg: `No existe la sala ${code || '—'}.` }); break; }
          if (target === room) break;
          const res = target.addClient(client, msg.pilots);
          if (res.error) { reply({ t: 'error', msg: res.error }); break; }
          room?.removeClient(client.id);
          room = target;
          reply({ t: 'joined', code });
          room.broadcastRoom();
          break;
        }
        case 'addPilot':
          if (room && !room.full) {
            const slot = room.addPilot(client.id, msg.pilot ?? {});
            reply({ t: 'pilotAdded', slot, pad: msg.pilot?.pad ?? null });
            room.broadcastRoom();
          } else if (room) reply({ t: 'error', msg: 'La sala ya tiene 4 pilotos.' });
          break;
        case 'removePilot':
          room?.removePilot(client.id, msg.slot);
          break;
        case 'pilot':
          room?.updatePilot(client.id, msg.slot, msg.pilot ?? {});
          break;
        case 'settings':
          room?.setSettings(client.id, msg.settings);
          break;
        case 'start': {
          const res = room?.start(client.id);
          if (res?.error) reply({ t: 'error', msg: res.error });
          break;
        }
        case 'rematch':
          room?.rematch(client.id);
          break;
        case 'lobby':
          room?.toLobby(client.id);
          break;
        case 'leave':
          room?.removeClient(client.id);
          room = null;
          reply({ t: 'left' });
          break;
        case 'ping':
          reply({ t: 'pong', c: msg.c });
          break;
        default:
          break;
      }
    });

    ws.on('close', () => {
      room?.removeClient(client.id);
      room = null;
    });
  });

  const beat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) { ws.terminate(); continue; }
      ws.isAlive = false;
      try { ws.ping(); } catch { /* ignorar */ }
    }
  }, 15000);

  return {
    server,
    rooms,
    listen: () => new Promise((resolve) => server.listen(port, host, () => resolve(server.address()))),
    close: () => new Promise((resolve) => {
      clearInterval(beat);
      for (const r of rooms.values()) r.stop();
      for (const ws of wss.clients) ws.terminate();
      wss.close();
      server.close(() => resolve());
    }),
  };
}

/**
 * Guarda el study.json que manda el editor. Solo se acepta desde esta misma
 * computadora (localhost): en la Wi-Fi o en Render nadie puede sobrescribir.
 * Antes de escribir deja un respaldo (se conservan los 10 más recientes).
 */
function saveStudy(req, res, url, songsDir, onSaved) {
  const reply = (code, body) => {
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(body));
  };
  const addr = req.socket.remoteAddress ?? '';
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(addr)) {
    reply(403, { ok: false, error: 'Solo se puede guardar desde esta computadora (abre el editor en localhost).' });
    return;
  }
  const id = url.searchParams.get('cancion') ?? '';
  if (!/^[a-z0-9-]+$/.test(id) || !existsSync(join(songsDir, id))) {
    reply(404, { ok: false, error: 'Canción desconocida.' });
    return;
  }
  let size = 0;
  const chunks = [];
  req.on('data', (c) => {
    size += c.length;
    if (size > 3 * 1024 * 1024) { req.destroy(); return; }
    chunks.push(c);
  });
  req.on('end', () => {
    let study;
    try { study = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch {
      reply(400, { ok: false, error: 'JSON inválido.' });
      return;
    }
    const arrays = ['sections', 'chords', 'cues', 'lyrics', 'figures'];
    if (study?.version !== 2 || !study.grid || !arrays.every((k) => Array.isArray(study[k]))) {
      reply(400, { ok: false, error: 'Formato de anotaciones no reconocido.' });
      return;
    }
    const dir = join(songsDir, id);
    const file = join(dir, 'study.json');
    try {
      if (existsSync(file)) {
        const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
        copyFileSync(file, join(dir, `study.respaldo-${stamp}.json`));
        const backups = readdirSync(dir).filter((f) => f.startsWith('study.respaldo-')).sort();
        for (const old of backups.slice(0, Math.max(0, backups.length - 10))) unlinkSync(join(dir, old));
      }
      const tmp = `${file}.tmp`;
      writeFileSync(tmp, JSON.stringify(study, null, 1));
      renameSync(tmp, file);
      onSaved();
      reply(200, { ok: true });
    } catch (err) {
      reply(500, { ok: false, error: `No se pudo escribir: ${err.message}` });
    }
  });
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const hosted = !!process.env.PORT;
  const lan = process.env.ORBIT_LAN === '1';
  const port = Number(process.env.PORT ?? 8800);
  const host = process.env.HOST ?? (hosted || lan ? '0.0.0.0' : '127.0.0.1');
  const app = createServer({ port, host, lan });
  app.listen().then((addr) => {
    console.log(`Orbit Hill · Arena 4 v${VERSION}`);
    console.log(`  Esta computadora:  http://localhost:${addr.port}/`);
    if (lan) for (const ip of lanAddresses()) console.log(`  Misma Wi-Fi:       http://${ip}:${addr.port}/`);
  });
}
