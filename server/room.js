// Orbit Hill · Arena 4 — salas: hasta 4 pilotos entre todos los dispositivos.
// Un dispositivo puede aportar varios pilotos (un mando por piloto en la misma
// computadora) y los lugares libres se llenan con bots al empezar.

import {
  COOP_MODES, BOT_LEVELS, BOT_NAMES, DEFAULT_SETTINGS, MAX_PILOTS, MODES, ROOM_CODE_ALPHABET, ROUND_OPTIONS, SNAPSHOT_EVERY, TICK_RATE,
} from '../shared/constants.js';
import { MAP_CHOICES } from '../shared/maps.js';
import { SHIP_MODELS, sanitizeShipModel } from '../shared/ships.js';
import { sanitizeInput } from '../shared/physics.js';
import { Match } from './game.js';
import { BotBrain } from './bots.js';

export function makeCode(taken) {
  for (;;) {
    let code = '';
    for (let i = 0; i < 4; i++) code += ROOM_CODE_ALPHABET[Math.floor(Math.random() * ROOM_CODE_ALPHABET.length)];
    if (!taken.has(code)) return code;
  }
}

export function sanitizeName(raw, fallback = 'Piloto') {
  const name = String(raw ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 14);
  return name || fallback;
}

const EMPTY_SONGS = new Map();

export function sanitizeSettings(raw, base = DEFAULT_SETTINGS, songs = EMPTY_SONGS) {
  const out = { ...base };
  if (!raw || typeof raw !== 'object') return out;
  if (MODES.includes(raw.mode) && (songs || !COOP_MODES.includes(raw.mode))) out.mode = raw.mode;
  if (MAP_CHOICES.includes(raw.map)) out.map = raw.map;
  if (ROUND_OPTIONS.includes(Number(raw.rounds))) out.rounds = Number(raw.rounds);
  if (typeof raw.teams === 'boolean') out.teams = raw.teams;
  if (typeof raw.bots === 'boolean') out.bots = raw.bots;
  if (BOT_LEVELS.includes(raw.botLevel)) out.botLevel = raw.botLevel;
  if (raw.song === 'none' || songs?.has(raw.song)) out.song = raw.song;
  if (out.song !== 'none' && !songs?.has(out.song)) out.song = 'none';
  return out;
}

export class Room {
  constructor(code, { onEmpty, settings, songs = () => EMPTY_SONGS } = {}) {
    this.code = code;
    this.clients = new Map();     // id -> { id, send }
    this.hostId = null;
    this.pilots = [];             // { slot, name, ship, clientId, team }
    this.songs = songs;
    this.settings = sanitizeSettings(settings, DEFAULT_SETTINGS, this.songs());
    this.match = null;
    this.timer = null;
    this.onEmpty = onEmpty;
    this.created = Date.now();
  }

  get full() {
    return this.pilots.length >= MAX_PILOTS;
  }

  freeSlot() {
    for (let s = 0; s < MAX_PILOTS; s++) if (!this.pilots.some((p) => p.slot === s)) return s;
    return -1;
  }

  teamFor(slot) {
    const a = this.pilots.filter((p) => p.team === 'a').length;
    const b = this.pilots.filter((p) => p.team === 'b').length;
    if (a !== b) return a < b ? 'a' : 'b';
    return slot % 2 === 0 ? 'a' : 'b';
  }

  addClient(client, pilots) {
    const want = Array.isArray(pilots) && pilots.length ? pilots.slice(0, MAX_PILOTS) : [{}];
    if (this.pilots.length + 1 > MAX_PILOTS) return { error: 'La sala está llena (4 pilotos).' };
    this.clients.set(client.id, client);
    if (!this.hostId) this.hostId = client.id;
    const added = [];
    for (const p of want) {
      const slot = this.addPilot(client.id, p);
      if (slot < 0) break;
      added.push(slot);
    }
    return { slots: added };
  }

  addPilot(clientId, raw = {}) {
    const slot = this.freeSlot();
    if (slot < 0) return -1;
    const pilot = {
      slot,
      name: sanitizeName(raw.name, `Piloto ${slot + 1}`),
      ship: sanitizeShipModel(raw.ship) ?? SHIP_MODELS[slot % SHIP_MODELS.length].id,
      clientId,
      team: null,
      pad: Number.isInteger(raw.pad) ? raw.pad : null,
    };
    pilot.team = this.teamFor(slot);
    this.pilots.push(pilot);
    this.pilots.sort((a, b) => a.slot - b.slot);
    return slot;
  }

  removePilot(clientId, slot) {
    const p = this.pilots.find((x) => x.slot === slot && x.clientId === clientId);
    if (!p) return false;
    const mine = this.pilots.filter((x) => x.clientId === clientId);
    if (mine.length <= 1) return false; // cada dispositivo conserva al menos un piloto
    this.pilots = this.pilots.filter((x) => x !== p);
    this.convertToBot(slot);
    this.broadcastRoom();
    return true;
  }

  updatePilot(clientId, slot, raw) {
    const p = this.pilots.find((x) => x.slot === slot && x.clientId === clientId);
    if (!p) return;
    if (raw.name !== undefined) p.name = sanitizeName(raw.name, p.name);
    if (raw.ship !== undefined) p.ship = sanitizeShipModel(raw.ship) ?? p.ship;
    if (raw.team === 'a' || raw.team === 'b') {
      const count = this.pilots.filter((x) => x.team === raw.team && x !== p).length;
      if (count < 2) p.team = raw.team;
    }
    this.broadcastRoom();
  }

  removeClient(clientId) {
    if (!this.clients.has(clientId)) return;
    this.clients.delete(clientId);
    const gone = this.pilots.filter((p) => p.clientId === clientId);
    this.pilots = this.pilots.filter((p) => p.clientId !== clientId);
    for (const p of gone) this.convertToBot(p.slot);
    if (this.hostId === clientId) this.hostId = this.clients.keys().next().value ?? null;
    if (!this.clients.size) {
      this.stop();
      this.onEmpty?.(this);
      return;
    }
    this.broadcastRoom();
  }

  /** Si alguien se va en plena partida, un bot toma su nave para no romperla. */
  convertToBot(slot) {
    const ship = this.match?.ships.get(slot);
    if (!ship || ship.bot) return;
    ship.bot = true;
    ship.name = `${ship.name} (bot)`;
    ship.brain = new BotBrain(this.settings.botLevel);
  }

  setSettings(clientId, raw) {
    if (clientId !== this.hostId || this.match) return;
    this.settings = sanitizeSettings(raw, this.settings, this.songs());
    this.broadcastRoom();
  }

  start(clientId) {
    if (clientId !== this.hostId || this.match) return { error: null };
    const roster = this.pilots.map((p) => ({ slot: p.slot, name: p.name, ship: p.ship, bot: false, team: p.team }));
    const coop = COOP_MODES.includes(this.settings.mode);
    if (this.settings.bots && !coop) {
      const names = [...BOT_NAMES].sort(() => Math.random() - 0.5);
      while (roster.length < MAX_PILOTS) {
        const slot = [0, 1, 2, 3].find((s) => !roster.some((r) => r.slot === s));
        const a = roster.filter((r) => r.team === 'a').length;
        const b = roster.filter((r) => r.team === 'b').length;
        roster.push({
          slot,
          name: names.pop() ?? `Bot ${slot + 1}`,
          ship: SHIP_MODELS[(slot * 3 + 2) % SHIP_MODELS.length].id,
          bot: true,
          team: a <= b ? 'a' : 'b',
        });
      }
    }
    const song = this.songs()?.get(this.settings.song) ?? null;
    if (this.settings.mode === 'ritmo' && !song) return { error: 'El modo Ritmo necesita una canción de estudio: elígela abajo.' };
    if (roster.length < 2 && !coop) return { error: 'Hacen falta al menos 2 pilotos: activa los bots o invita a alguien.' };
    if (this.settings.teams && !coop) {
      const a = roster.filter((r) => r.team === 'a').length;
      const b = roster.filter((r) => r.team === 'b').length;
      if (!a || !b) return { error: 'En 2 vs 2 cada equipo necesita al menos un piloto.' };
    }
    roster.sort((x, y) => x.slot - y.slot);
    this.roster = roster;
    this.matchNo = (this.matchNo ?? 0) + 1;
    this.match = new Match({ pilots: roster, settings: this.settings, song });
    this.broadcastRoom();
    this.run();
    return { error: null };
  }

  run() {
    this.stop();
    let last = performance.now();
    let acc = 0;
    const stepMs = 1000 / TICK_RATE;
    this.timer = setInterval(() => {
      const now = performance.now();
      acc += Math.min(250, now - last);
      last = now;
      while (acc >= stepMs && this.match) {
        acc -= stepMs;
        this.match.step();
        if (this.match.tick % SNAPSHOT_EVERY === 0) {
          const snap = this.match.snapshot();
          if (this.match.phase === 'end' && !this.match.resultsSent) {
            this.match.resultsSent = true;
            snap.results = this.match.results();
          }
          this.broadcast(snap);
        }
      }
    }, 8);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  input(clientId, list, matchNo, code) {
    if (!this.match || this.match.phase === 'end' || !Array.isArray(list)) return;
    // Las entradas del navegador llevan la identidad de su partida. Una cola
    // retrasada de la revancha no debe adelantar el ack de la partida nueva.
    if ((matchNo !== undefined || code !== undefined) && (matchNo !== this.matchNo || code !== this.code)) return;
    for (const row of list.slice(0, 8)) {
      if (!Array.isArray(row)) continue;
      const [slot, seq, mx, my, aim, fire, dash, beat, tap, hold, sus] = row;
      const p = this.pilots.find((x) => x.slot === slot && x.clientId === clientId);
      if (!p) continue;
      this.match.pushInput(slot, seq, sanitizeInput({ mx, my, aim, fire, dash, beat, tap, hold, sus }));
    }
  }

  rematch(clientId) {
    if (clientId !== this.hostId || !this.match || this.match.phase !== 'end') return;
    this.stop();
    this.match = null;
    this.start(clientId);
  }

  toLobby(clientId) {
    if (clientId !== this.hostId) return;
    this.stop();
    this.match = null;
    this.broadcastRoom();
  }

  view() {
    return {
      t: 'room',
      code: this.code,
      host: this.hostId,
      settings: this.settings,
      pilots: this.pilots.map(({ slot, name, ship, clientId, team }) => ({ slot, name, ship, client: clientId, team })),
      playing: !!this.match,
      songs: [...(this.songs()?.values() ?? [])].map(({ id, title, artist }) => ({ id, title, artist })),
      matchNo: this.matchNo ?? 0,
      roster: this.match ? this.roster : null,
    };
  }

  broadcastRoom() {
    this.broadcast(this.view());
  }

  broadcast(msg) {
    const data = JSON.stringify(msg);
    for (const c of this.clients.values()) c.send(data);
  }
}
