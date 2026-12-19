// Orbit Hill · Arena 4 — simulación autoritativa de una partida por rondas.
//
// Una partida (Match) reúne de 2 a 4 pilotos (humanos o bots) y se juega a
// N rondas ganadas. Cada ronda es corta: intro de 3 s, acción, y si se agota
// el tiempo, muerte súbita con una zona que se cierra.

import {
  ROCK_POINTS, TAP, comboMult, RHYTHM, RHYTHM_BY_KIND, ARENA, BOMB, BULLET, CAPSULES, CAPSULE_LIFE, CAPSULE_POOL, CAPSULE_RADIUS, DT, GOLD_CHANCE,
  HILL, KNOCKOUT, LASER, MODE_RULES, NOVA, RAPID_COOLDOWN, ROUND, SHIP, SHIP_HIT_RADIUS, TRIPLE_SPREAD, ZONE, clamp,
} from '../shared/constants.js';
import { MAP_IDS, getMap, makeEnv, mapSize, spawnPoints, CORNER_SPAWNS } from '../shared/maps.js';
import {
  collideSolids, lineOfSight, mulberry32, neutralInput, pointInRect, pointSegment, rayLength,
  stepBullet, stepShip, wellPull,
} from '../shared/physics.js';
import { BotBrain } from './bots.js';
import { HIT_STOP } from '../shared/study.js';

const ROCK_SIZES = Object.freeze([
  { r: 40, hp: 75 },
  { r: 25, hp: 40 },
  { r: 15, hp: 20 },
]);
const MAX_QUEUE = 8;
const r1 = (v) => Math.round(v * 10) / 10;

export class Match {
  /**
   * @param {object} opts
   *   pilots   [{ slot, name, ship, bot, team }]
   *   settings { mode, map, rounds, teams, bots, botLevel }
   *   seed     semilla opcional (pruebas reproducibles)
   */
  constructor({ pilots, settings, seed = Date.now(), song = null }) {
    // Canción de estudio: suena de corrido durante toda la partida (no se
    // reinicia en cada ronda) y sus golpes congelan la arena un instante.
    this.song = song && song.length > 0 ? song : null;
    // Solo para pruebas: arrancar la canción más adelante (ORBIT_SONG_START=segundos).
    this.songT = this.song ? Math.max(0, Number(globalThis.process?.env?.ORBIT_SONG_START) || 0) : 0;
    this.hitIdx = this.song ? this.song.hits.filter((h) => h.t < this.songT).length : 0;
    this.freezeT = 0;
    this.settings = { ...settings };
    this.mode = settings.mode;
    this.rules = MODE_RULES[this.mode];
    // Relax: cooperativo, sin rivales; una sola «ronda» que dura la canción.
    this.coop = !!MODE_RULES[settings.mode]?.coop;
    this.teams = !!settings.teams && !this.coop;
    this.roundsToWin = this.coop ? 1 : settings.rounds;
    this.roundTime = this.coop && song?.length ? song.length + 0.5 : MODE_RULES[settings.mode].roundTime;
    this.rng = mulberry32(seed);
    this.tick = 0;
    this.round = 0;
    this.roundWins = {};
    this.phase = 'intro';
    this.phaseT = 0;
    this.events = [];
    this.nextId = 1;
    this.mapOrder = this.shuffle([...MAP_IDS]);
    this.ships = new Map();
    for (const p of pilots) {
      const ship = {
        slot: p.slot,
        name: p.name,
        model: p.ship,
        team: this.teams ? p.team : null,
        bot: !!p.bot,
        x: 0, y: 0, vx: 0, vy: 0, angle: 0,
        alive: true,
        hp: SHIP.maxHp,
        queue: [],
        lastInput: neutralInput(),
        ack: 0,
        brain: p.bot ? new BotBrain(settings.botLevel, this.rng) : null,
        stats: { kills: 0, deaths: 0, damage: 0, roundsWon: 0, beats: 0, score: 0, notes: 0, golpes: 0, maxCombo: 0, misses: 0, hurts: 0, bosses: 0, sustains: 0 },
        combo: 0,
        lastTapTick: -99,
      };
      this.ships.set(p.slot, ship);
      this.roundWins[this.sideOf(ship)] = 0;
    }
    this.winner = null;
    this.roundWinner = null;
    this.startRound();
  }

  // ───────────────────────────────────────────────────────────── utilidades
  shuffle(list) {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  }

  sideOf(ship) {
    if (this.coop) return 'coop';
    return this.teams ? ship.team : String(ship.slot);
  }

  enemies(a, b) {
    if (a === b || this.coop) return false;
    return this.sideOf(a) !== this.sideOf(b);
  }

  emit(e) {
    this.events.push(e);
  }

  get env() {
    return makeEnv(this.map, this.layout);
  }

  aliveSides() {
    const sides = new Set();
    for (const s of this.ships.values()) {
      if (s.alive || (s.lives > 0 && s.respawnT > 0)) sides.add(this.sideOf(s));
    }
    return sides;
  }

  // ───────────────────────────────────────────────────────────── rondas
  startRound() {
    this.round += 1;
    const choice = this.settings.map;
    this.mapId = this.coop ? 'cosmos' : choice === 'rotar' ? this.mapOrder[(this.round - 1) % this.mapOrder.length] : choice;
    this.map = getMap(this.mapId);
    this.layout = 0;
    this.layoutT = 0;
    this.time = 0;
    this.sudden = false;
    this.bullets = [];
    this.caps = [];
    this.capT = 2.5;
    this.rocks = [];
    this.hillPts = {};
    this.roundKills = {};
    this.bomb = null;
    this.bombNext = 0;
    this.lasers = [];
    this.boss = null;
    this.bossLevel = 0;
    this.game = null;
    this.hunterT = 0;
    for (const side of Object.keys(this.roundWins)) {
      this.hillPts[side] = 0;
      this.roundKills[side] = 0;
    }
    this.zone = null;
    if (this.map.shrink) this.zone = { x: ARENA.w / 2, y: ARENA.h / 2, r: this.map.shrink.from };
    this.hill = null;
    if (this.mode === 'colina') {
      const spot = this.map.hills[Math.floor(this.rng() * this.map.hills.length)];
      this.hill = { x: spot.x, y: spot.y, r: HILL.radius, owner: null, contested: false, t: 0 };
    }
    // Reparto de esquinas: por equipos cada bando sale de su lado.
    const bySide = new Map();
    const order = this.shuffle([...CORNER_SPAWNS.keys()]);
    let freeIdx = 0;
    for (const ship of this.ships.values()) {
      let spot;
      if (this.map.spawns) {
        spot = this.map.spawns[freeIdx++ % this.map.spawns.length];
      } else if (this.teams) {
        const list = spawnPoints(true, ship.team);
        const used = bySide.get(ship.team) ?? 0;
        spot = list[used % list.length];
        bySide.set(ship.team, used + 1);
      } else {
        spot = CORNER_SPAWNS[order[freeIdx++ % order.length]];
      }
      this.resetShip(ship, spot);
      ship.lives = this.rules.lives;
      ship.respawnT = 0;
    }
    for (let i = 0; i < this.rockTarget; i++) this.spawnRock(0, null);
    this.phase = 'intro';
    this.phaseT = ROUND.intro;
    this.roundWinner = null;
    this.emit({ e: 'round', n: this.round, map: this.mapId });
  }

  resetShip(ship, spot) {
    Object.assign(ship, {
      x: spot.x, y: spot.y, vx: 0, vy: 0,
      angle: this.map.spawns ? -Math.PI / 2 : Math.atan2(ARENA.h / 2 - spot.y, ARENA.w / 2 - spot.x),
      alive: true, hp: SHIP.maxHp, pct: 0,
      dashT: 0, dashCd: 0, dashX: 0, dashY: 0, knockT: 0, stun: 0, speedMul: 1,
      fireCd: 0, protectT: ROUND.spawnProtect, graceT: 0, outT: 0,
      powers: { triple: 0, rapido: 0, escudo: 0, rebote: 0 },
      laserShots: 0, lastHitBy: null, lastHitT: -99,
    });
  }

  /** Esquina (o punto) más lejos de los rivales vivos para reaparecer. */
  respawnSpot(ship) {
    const cands = this.map.spawns ? [...this.map.spawns] : [...CORNER_SPAWNS, { x: ARENA.w / 2, y: 120 }, { x: ARENA.w / 2, y: ARENA.h - 120 }];
    let best = cands[0];
    let bestScore = -Infinity;
    for (const c of cands) {
      if (this.zone && Math.hypot(c.x - this.zone.x, c.y - this.zone.y) > this.zone.r - 40) continue;
      let nearest = Infinity;
      for (const o of this.ships.values()) {
        if (!o.alive || !this.enemies(o, ship)) continue;
        nearest = Math.min(nearest, Math.hypot(o.x - c.x, o.y - c.y));
      }
      const score = nearest + this.rng() * 60;
      if (score > bestScore) { bestScore = score; best = c; }
    }
    if (bestScore === -Infinity && this.zone) best = { x: this.zone.x, y: this.zone.y };
    return best;
  }

  endRound(winnerSide) {
    if (this.phase !== 'play') return;
    this.phase = 'outro';
    this.phaseT = ROUND.outro;
    this.roundWinner = winnerSide;
    if (winnerSide !== null && winnerSide !== undefined) {
      this.roundWins[winnerSide] = (this.roundWins[winnerSide] ?? 0) + 1;
      for (const s of this.ships.values()) if (this.sideOf(s) === winnerSide) s.stats.roundsWon += 1;
    }
    const won = winnerSide !== null && this.roundWins[winnerSide] >= this.roundsToWin;
    this.emit({ e: 'roundEnd', w: winnerSide, final: won });
    if (won) this.winner = winnerSide;
  }

  // ───────────────────────────────────────────────────────────── entrada
  pushInput(slot, seq, input) {
    const ship = this.ships.get(slot);
    if (!ship || ship.bot) return;
    if (input.beat) this.onBeat(ship);
    ship.holdNow = !!input.hold;
    if (input.tap) this.onTap(ship, input.tap, input.sus);
    if (!Number.isInteger(seq) || seq <= ship.ack) return;
    const last = ship.queue.length ? ship.queue[ship.queue.length - 1].seq : ship.ack;
    if (seq <= last) return;
    ship.queue.push({ seq, input });
    while (ship.queue.length > MAX_QUEUE) {
      const dropped = ship.queue.shift();
      // Una esquiva no se pierde aunque se descarte la entrada que la traía.
      if (dropped.input.dash && ship.queue[0]) ship.queue[0].input.dash = true;
    }
  }

  takeInput(ship) {
    if (ship.bot) return ship.brain.think(this, ship);
    const next = ship.queue.shift();
    if (next) {
      ship.ack = next.seq;
      ship.lastInput = next.input;
      return next.input;
    }
    // Sin entrada nueva: se repite la última (sin volver a esquivar).
    return { ...ship.lastInput, dash: false };
  }

  // ───────────────────────────────────────────────────────────── canción
  stepSong() {
    if (!this.song) return;
    // En Relax la canción arranca con el «¡YA!» y la partida termina con ella.
    if (this.coop && this.phase === 'intro') return;
    if (this.coop && this.phase === 'end') return;
    this.songT += DT;
    if (this.songT >= this.song.length) {
      if (this.coop) {
        this.songT = this.song.length;
        if (this.phase === 'play') this.endRound('coop');
        return;
      }
      this.songT -= this.song.length;
      this.hitIdx = 0;
      this.songLoop = (this.songLoop ?? 0) + 1;
      this.emit({ e: 'songLoop' });
    }
    const hits = this.song.hits;
    while (this.hitIdx < hits.length && hits[this.hitIdx].t <= this.songT) {
      const hit = hits[this.hitIdx];
      this.hitIdx += 1;
      if (this.songT - hit.t > 0.5) continue; // golpes ya pasados (p. ej. tras un salto)
      if (this.phase === 'play' && hit.stop !== false) this.freezeT = HIT_STOP;
      this.emit({ e: 'golpe', n: this.hitIdx - 1, x: hit.text, b: hit.stop !== false ? 1 : 0 });
    }
  }

  /**
   * Toque de ritmo (botón ♪). El cliente juzga contra lo que oye y manda el
   * código; aquí se limita la frecuencia, se cuenta el combo y se premia.
   */
  onTap(ship, code, sus = 0) {
    if (!this.song || this.phase !== 'play' || !ship.alive) return;
    if (this.tick - ship.lastTapTick < TAP.minGapTicks) return;
    ship.lastTapTick = this.tick;
    if (code === 9) {
      ship.combo = 0;
      ship.stats.misses += 1;
      this.emit({ e: 'tap', s: ship.slot, k: 0 });
      return;
    }
    const kind = Math.floor(code / 10);
    const perfect = code % 10 === 2;
    if (kind === 2) {
      // Un golpe solo vale si de verdad hay uno cerca en la canción.
      const near = this.song.hits.some((h) => Math.abs(h.t - this.songT) <= 0.6);
      if (!near) return;
    }
    ship.combo += 1;
    ship.stats.maxCombo = Math.max(ship.stats.maxCombo, ship.combo);
    const mult = comboMult(ship.combo);
    const base = kind === 2 ? TAP.hitPoints : TAP.notePoints;
    const listen = this.rules.rhythm && this.game?.g === 'escucha' ? RHYTHM.listenMult : 1;
    const pts = Math.round(base * (perfect ? TAP.perfectBonus : 1) * mult * listen);
    ship.stats.score += pts;
    if (kind === 2) {
      ship.stats.golpes += 1;
      ship.powers.escudo = Math.max(ship.powers.escudo, 2.5);
      if (this.coop) this.nova(ship, perfect); // en Relax el golpe revienta rocas alrededor
      if (this.boss) {
        this.damageBoss(RHYTHM.boss.golpeDmg * (perfect ? 1.5 : 1), ship);
        if (this.boss) this.startLaser(ship, sus, perfect);
      }
    } else {
      ship.stats.notes += 1;
      if (this.rules.rhythm) this.noteShot(ship, perfect);
      // Pequeña recompensa también en los modos de pelea.
      if (this.rules.hp) ship.hp = Math.min(SHIP.maxHp, ship.hp + 3);
      else if (this.mode === 'knockout') ship.pct = Math.max(0, (ship.pct ?? 0) - 2);
    }
    this.emit({ e: 'tap', s: ship.slot, k: kind, g: perfect ? 2 : 1, c: ship.combo, p: pts });
  }

  /**
   * Esquiva "a tiempo": el cliente mide contra su propio audio y lo marca; aquí
   * solo se comprueba que haya un golpe cerca (±0.6 s) y se premia una vez.
   */
  onBeat(ship) {
    if (!this.song || !ship.alive || this.phase !== 'play') return;
    const hits = this.song.hits;
    let idx = -1;
    for (let i = 0; i < hits.length; i++) {
      if (Math.abs(hits[i].t - this.songT) <= 0.6) { idx = i; break; }
    }
    if (idx < 0 || ship.beatHit === `${this.songLoop ?? 0}:${idx}`) return;
    ship.beatHit = `${this.songLoop ?? 0}:${idx}`;
    ship.powers.escudo = Math.max(ship.powers.escudo, 2.5);
    ship.beatStreak = (ship.beatStreak ?? 0) + 1;
    ship.stats.beats += 1;
    this.emit({ e: 'aTiempo', s: ship.slot, k: ship.beatStreak });
  }

  // ───────────────────────────────────────────────────────────── tick
  step() {
    this.tick += 1;
    this.stepSong();
    if (this.phase === 'end') return;
    if (this.phase === 'intro') {
      // Naves quietas, pero las colas de entrada avanzan para no acumular retraso.
      for (const s of this.ships.values()) {
        if (!s.bot) {
          const inp = this.takeInput(s);
          if (inp.aim !== null) s.angle = inp.aim;
        }
        s.vx = 0; s.vy = 0;
      }
      this.phaseT -= DT;
      if (this.phaseT <= 0) {
        this.phase = 'play';
        this.emit({ e: 'go' });
        if (this.mode === 'bomba') this.bombNext = 0.8;
      }
      return;
    }
    if (this.phase === 'outro') {
      this.phaseT -= DT;
      for (const s of this.ships.values()) { if (!s.bot) this.takeInput(s); }
      this.stepWorld(false);
      if (this.phaseT <= 0) {
        if (this.winner !== null) {
          this.phase = 'end';
          this.emit({ e: 'matchEnd', w: this.winner });
        } else {
          this.startRound();
        }
      }
      return;
    }
    if (this.freezeT > 0) {
      // Golpe de la canción: la arena se congela; las entradas siguen fluyendo.
      // El láser del golpe sí corre: es justo cuando nace.
      this.freezeT -= DT;
      if (this.rules.rhythm) this.stepLasers();
      for (const s of this.ships.values()) {
        if (s.bot) continue;
        if (this.takeInput(s).dash) s.pendingDash = true;
      }
      return;
    }
    this.time += DT;
    this.stepTimers();
    this.stepShips();
    this.stepWorld(true);
    if (this.rules.rhythm) { this.stepRhythm(); this.stepLasers(); }
    this.stepMode();
    this.checkRoundEnd();
  }

  stepTimers() {
    const rules = this.rules;
    if (this.coop) {
      if (this.time >= this.roundTime) this.endRound('coop');
      return;
    }
    if (!this.sudden && this.time >= rules.roundTime) {
      if (this.mode === 'colina' || this.mode === 'caos') {
        const leader = uniqueLeader(this.scoreTable(), 1);
        if (leader !== null) { this.endRound(leader); return; }
      }
      this.sudden = true;
      this.suddenT = 0;
      const from = this.zone?.r ?? Math.hypot(ARENA.w / 2, ARENA.h / 2) + 20;
      const center = this.hill ? { x: this.hill.x, y: this.hill.y } : { x: ARENA.w / 2, y: ARENA.h / 2 };
      this.zone = { x: this.zone?.x ?? center.x, y: this.zone?.y ?? center.y, r: from, from };
      this.zoneTarget = center;
      this.emit({ e: 'sudden' });
    }
    if (this.map.shrink && !this.sudden) {
      const k = clamp(this.time / this.map.shrink.seconds, 0, 1);
      this.zone.r = this.map.shrink.from + (this.map.shrink.to - this.map.shrink.from) * easeInOut(k);
    }
    if (this.sudden) {
      this.suddenT += DT;
      const k = clamp(this.suddenT / ZONE.shrinkTime, 0, 1);
      this.zone.r = this.zone.from + (ZONE.minRadius - this.zone.from) * easeInOut(k);
      // El centro se desliza hacia la colina (o el centro de la arena).
      this.zone.x += (this.zoneTarget.x - this.zone.x) * Math.min(1, DT * 0.8);
      this.zone.y += (this.zoneTarget.y - this.zone.y) * Math.min(1, DT * 0.8);
    }
    if (this.map.shift) {
      this.layoutT += DT;
      if (this.layoutT >= this.map.shift.every) {
        this.layoutT = 0;
        this.layout += 1;
        this.emit({ e: 'shift', l: this.layout });
      }
    }
  }

  stepShips() {
    const env = this.env;
    for (const ship of this.ships.values()) {
      if (!ship.alive) {
        // Consumir entradas para que la cola no crezca mientras esperas.
        if (!ship.bot) this.takeInput(ship);
        if (ship.lives > 0 && this.rules.respawn !== null) {
          ship.respawnT -= DT;
          if (ship.respawnT <= 0) {
            this.resetShip(ship, this.respawnSpot(ship));
            this.emit({ e: 'respawn', s: ship.slot });
          }
        }
        continue;
      }
      let input = this.takeInput(ship);
      if (ship.pendingDash) { input = { ...input, dash: true }; ship.pendingDash = false; }
      ship.protectT = Math.max(0, ship.protectT - DT);
      ship.graceT = Math.max(0, ship.graceT - DT);
      ship.fireCd = Math.max(0, ship.fireCd - DT);
      for (const k of Object.keys(ship.powers)) ship.powers[k] = Math.max(0, ship.powers[k] - DT);
      ship.speedMul = this.bomb && this.bomb.holder === ship.slot ? BOMB.holderSpeed : 1;
      const flying = ship.knockT > 0;
      const res = stepShip(ship, input, DT, env);
      if (res.dashed) this.emit({ e: 'dash', s: ship.slot });
      if (res.bumped) this.emit({ e: 'bump', s: ship.slot });
      if (this.mode === 'knockout' && flying && res.impact >= KNOCKOUT.crash) {
        this.kill(ship, this.recentAttacker(ship), 'crash');
        continue;
      }
      if (input.fire && !this.rules.rhythm && ship.fireCd <= 0 && ship.dashT <= 0 && ship.stun <= 0) this.fire(ship, input);
    }
    this.collideShips();
  }

  recentAttacker(ship) {
    if (ship.lastHitBy === null) return null;
    return this.time - ship.lastHitT < 4 ? this.ships.get(ship.lastHitBy) ?? null : null;
  }

  collideShips() {
    const list = [...this.ships.values()].filter((s) => s.alive);
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.hypot(dx, dy);
        const min = SHIP.radius * 2;
        if (d >= min + 4) continue;
        if (this.bomb) this.tryPassBomb(a, b);
        if (d >= min || d < 1e-6) continue;
        const nx = dx / d;
        const ny = dy / d;
        const push = (min - d) / 2;
        a.x -= nx * push; a.y -= ny * push;
        b.x += nx * push; b.y += ny * push;
        const rel = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
        if (rel < 0) {
          a.vx += nx * rel * 0.9; a.vy += ny * rel * 0.9;
          b.vx -= nx * rel * 0.9; b.vy -= ny * rel * 0.9;
        }
      }
    }
  }

  // ───────────────────────────────────────────────────────────── armas
  fire(ship, input) {
    if (this.mode !== 'bomba' && ship.protectT > 0) ship.protectT = 0; // disparar quita la protección
    if (ship.laserShots > 0) {
      this.fireLaser(ship);
      return;
    }
    const mine = this.bullets.filter((b) => b.owner === ship.slot).length;
    const boosted = ship.powers.triple > 0 || ship.powers.rapido > 0;
    if (mine >= (boosted ? 16 : BULLET.maxLive)) return;
    ship.fireCd = ship.powers.rapido > 0 ? RAPID_COOLDOWN : BULLET.cooldown;
    const offsets = ship.powers.triple > 0 ? [0, -TRIPLE_SPREAD, TRIPLE_SPREAD] : [0];
    const seq = ship.bot ? 0 : ship.ack;
    offsets.forEach((off, k) => {
      const a = ship.angle + off;
      const nx = Math.cos(a);
      const ny = Math.sin(a);
      this.bullets.push({
        id: this.nextId++,
        owner: ship.slot,
        seq, k,
        x: ship.x + nx * (SHIP.radius + 4),
        y: ship.y + ny * (SHIP.radius + 4),
        vx: nx * BULLET.speed + ship.vx * BULLET.inherited,
        vy: ny * BULLET.speed + ship.vy * BULLET.inherited,
        life: BULLET.life,
        r: BULLET.radius,
        bounces: ship.powers.rebote > 0 ? 3 : 0,
        damage: BULLET.damage,
      });
    });
    this.emit({ e: 'shot', s: ship.slot, n: offsets.length, b: ship.powers.rebote > 0 ? 1 : 0 });
  }

  fireLaser(ship) {
    ship.laserShots -= 1;
    ship.fireCd = 0.42;
    const env = this.env;
    const ox = ship.x + Math.cos(ship.angle) * (SHIP.radius + 2);
    const oy = ship.y + Math.sin(ship.angle) * (SHIP.radius + 2);
    const len = rayLength(ox, oy, ship.angle, LASER.range, env);
    const ex = ox + Math.cos(ship.angle) * len;
    const ey = oy + Math.sin(ship.angle) * len;
    for (const t of this.ships.values()) {
      if (!t.alive || !this.enemies(ship, t)) continue;
      const { d } = pointSegment(t.x, t.y, ox, oy, ex, ey);
      if (d <= SHIP_HIT_RADIUS + LASER.width / 2) {
        this.hitShip(t, ship, LASER.damage, Math.cos(ship.angle), Math.sin(ship.angle), LASER.knock);
      }
    }
    for (const rock of [...this.rocks]) {
      if (pointSegment(rock.x, rock.y, ox, oy, ex, ey).d <= rock.r) this.damageRock(rock, LASER.damage, ship.angle, ship);
    }
    this.emit({ e: 'laser', s: ship.slot, x: r1(ox), y: r1(oy), a: r1(ship.angle * 100) / 100, l: Math.round(len) });
  }

  nova(ship, gold) {
    const radius = NOVA.radius * (gold ? 1.25 : 1);
    for (const t of this.ships.values()) {
      if (!t.alive || !this.enemies(ship, t)) continue;
      const dx = t.x - ship.x;
      const dy = t.y - ship.y;
      const d = Math.hypot(dx, dy);
      if (d > radius + SHIP.radius) continue;
      const l = d || 1;
      this.hitShip(t, ship, NOVA.damage, dx / l, dy / l, NOVA.knock, 1.5);
    }
    for (const rock of [...this.rocks]) {
      if (Math.hypot(rock.x - ship.x, rock.y - ship.y) < radius + rock.r) this.damageRock(rock, 80, Math.atan2(rock.y - ship.y, rock.x - ship.x), ship);
    }
    this.emit({ e: 'nova', s: ship.slot, x: r1(ship.x), y: r1(ship.y), r: radius });
  }

  // ───────────────────────────────────────────────────────────── modo Ritmo
  /** Minijuego según la sección de la canción que suena. */
  stepRhythm() {
    const secs = this.song?.sections ?? [];
    let idx = secs.findIndex((x) => this.songT >= x.t0 && this.songT < x.t1);
    if (idx < 0) idx = secs.length ? (this.songT < secs[0].t0 ? 0 : secs.length - 1) : -1;
    const sec = secs[idx];
    const g = (sec && RHYTHM_BY_KIND[sec.kind]) ?? 'escucha';
    if (!this.game || this.game.n !== idx) {
      const prev = this.game?.g;
      this.game = { g, n: idx, label: sec?.label ?? '' };
      if (prev === 'jefe' && g !== 'jefe' && this.boss) {
        this.emit({ e: 'bossGone', x: r1(this.boss.x), y: r1(this.boss.y) });
        this.boss = null;
      }
      if (g !== 'lluvia') for (const r of this.rocks) r.hunter = false;
      if (g === 'jefe' && !this.boss) this.spawnBoss();
      this.emit({ e: 'juego', g, l: this.game.label });
    }
    if (g === 'jefe' && !this.boss && this.bossNextT !== undefined) {
      this.bossNextT -= DT;
      if (this.bossNextT <= 0) { this.bossNextT = undefined; this.spawnBoss(); }
    }
    const beat = 60 / (this.song.bpm || 120);
    const alive = [...this.ships.values()].filter((sh) => sh.alive);
    if (!alive.length) return;
    // Lluvia: asteroides cazadores que vienen hacia la nave más cercana.
    if (g === 'lluvia') {
      this.hunterT += DT;
      const hunters = this.rocks.filter((r) => r.hunter);
      if (this.hunterT >= beat * RHYTHM.hunterEvery && hunters.length < RHYTHM.hunterMax) {
        this.hunterT = 0;
        const target = alive[Math.floor(this.rng() * alive.length)];
        const a = this.rng() * Math.PI * 2;
        const size = mapSize(this.map);
        const x = clamp(target.x + Math.cos(a) * 640, 60, size.w - 60);
        const y = clamp(target.y + Math.sin(a) * 640, 60, size.h - 60);
        this.spawnRock(this.rng() < 0.3 ? 0 : 1, { x, y }, { vx: 0, vy: 0 });
        const rock = this.rocks[this.rocks.length - 1];
        rock.hunter = true;
        rock.hp = Math.min(rock.hp, RHYTHM.shotDamage);   // un disparo lo revienta
      }
      for (const rock of hunters) {
        let best = null;
        let bd = Infinity;
        for (const sh of alive) {
          const d = Math.hypot(sh.x - rock.x, sh.y - rock.y);
          if (d < bd) { bd = d; best = sh; }
        }
        if (!best) continue;
        const k = RHYTHM.hunterSpeed / (bd || 1);
        rock.vx += ((best.x - rock.x) * k - rock.vx) * Math.min(1, DT * 1.5);
        rock.vy += ((best.y - rock.y) * k - rock.vy) * Math.min(1, DT * 1.5);
      }
    }
    // Jefe: flota arriba de las naves y lanza anillos de balas lentas.
    const boss = this.boss;
    if (boss) {
      const cx = alive.reduce((m, sh) => m + sh.x, 0) / alive.length;
      const cy = alive.reduce((m, sh) => m + sh.y, 0) / alive.length;
      boss.t += DT;
      const size = mapSize(this.map);
      const tx = clamp(cx + Math.sin(boss.t * 0.6) * 260, 120, size.w - 120);
      const ty = clamp(cy - 230 + Math.cos(boss.t * 0.9) * 50, 120, size.h - 120);
      boss.x += (tx - boss.x) * Math.min(1, DT * 1.2);
      boss.y += (ty - boss.y) * Math.min(1, DT * 1.2);
      boss.fireT += DT;
      if (boss.fireT >= beat * RHYTHM.boss.ringEvery) {
        boss.fireT = 0;
        const n = RHYTHM.boss.ringN + this.bossLevel * 2;
        const off = this.rng() * Math.PI * 2;
        for (let i = 0; i < n; i++) {
          const a = off + (i / n) * Math.PI * 2;
          this.bullets.push({
            id: this.nextId++, owner: -1, seq: 0, k: 0,
            x: boss.x + Math.cos(a) * boss.r, y: boss.y + Math.sin(a) * boss.r,
            vx: Math.cos(a) * RHYTHM.boss.ringSpeed, vy: Math.sin(a) * RHYTHM.boss.ringSpeed,
            life: 4.5, r: 7, bounces: 0, damage: 0,
          });
        }
        this.emit({ e: 'bossRing', x: r1(boss.x), y: r1(boss.y) });
      }
    }
  }

  /** Láser del golpe: nace al acertar un golpe contra el jefe y dura lo que
   *  la nota del bajo, mientras mantengas apretado el botón. */
  startLaser(ship, sus, perfect) {
    const L = RHYTHM.laser;
    const full = clamp(sus || 0.5, L.minTime, L.maxTime);
    ship.lz = { left: full, full, t: 0, mul: perfect ? L.perfectMul : 1, angle: ship.angle, len: 0 };
    this.emit({ e: 'laserOn', s: ship.slot, d: Math.round(full * 100) / 100 });
  }

  stepLasers() {
    const L = RHYTHM.laser;
    for (const ship of this.ships.values()) {
      const lz = ship.lz;
      if (!lz) continue;
      const end = (how) => {
        ship.lz = null;
        if (how === 'full') {
          ship.stats.score += L.fullBonus;
          ship.stats.sustains = (ship.stats.sustains ?? 0) + 1;
        }
        this.emit({ e: 'laserOff', s: ship.slot, k: how, p: how === 'full' ? L.fullBonus : 0, f: Math.round((1 - Math.max(0, lz.left) / lz.full) * 100) });
      };
      if (!this.boss || !ship.alive) { end('gone'); continue; }
      lz.t += DT;
      if (!ship.holdNow && lz.t > L.holdGrace) { end('suelta'); continue; }
      lz.left -= DT;
      // Apunta solo al jefe.
      const boss = this.boss;
      lz.angle = Math.atan2(boss.y - ship.y, boss.x - ship.x);
      ship.angle = lz.angle;
      const dist = Math.hypot(boss.x - ship.x, boss.y - ship.y);
      lz.len = Math.min(L.range, dist);
      const ox = ship.x;
      const oy = ship.y;
      const ex = ox + Math.cos(lz.angle) * lz.len;
      const ey = oy + Math.sin(lz.angle) * lz.len;
      // Arrasa: rocas y balas del jefe en el camino.
      for (const rock of [...this.rocks]) {
        if (pointSegment(rock.x, rock.y, ox, oy, ex, ey).d <= rock.r + L.width / 2) this.damageRock(rock, 999, lz.angle, ship);
      }
      this.bullets = this.bullets.filter((b) => b.owner >= 0 || pointSegment(b.x, b.y, ox, oy, ex, ey).d > b.r + L.width / 2);
      if (dist <= L.range + boss.r) this.damageBoss(L.dps * lz.mul * DT, ship);
      if (lz.left <= 0) end('full');
    }
  }

  spawnBoss() {
    const alive = [...this.ships.values()].filter((sh) => sh.alive);
    const ref = alive[0] ?? { x: mapSize(this.map).w / 2, y: mapSize(this.map).h / 2 };
    const hp = Math.round(RHYTHM.boss.hp * (1 + RHYTHM.boss.hpGrow * this.bossLevel) * Math.max(1, alive.length * 0.75));
    this.boss = { x: ref.x, y: Math.max(120, ref.y - 520), r: RHYTHM.boss.r, hp, max: hp, t: 0, fireT: 0 };
    this.emit({ e: 'boss', l: this.bossLevel + 1 });
  }

  damageBoss(dmg, by) {
    const boss = this.boss;
    if (!boss) return;
    boss.hp -= dmg;
    if (by) by.stats.score += Math.round(dmg * 10);
    if (boss.hp > 0) return;
    this.bossLevel += 1;
    const bonus = RHYTHM.boss.bonus * this.bossLevel;
    for (const sh of this.ships.values()) {
      sh.stats.score += bonus;
      if (sh.lz) sh.lz = null;
      sh.stats.bosses += 1;
    }
    this.bullets = this.bullets.filter((b) => b.owner >= 0);
    this.emit({ e: 'bossDown', x: r1(boss.x), y: r1(boss.y), p: bonus, l: this.bossLevel });
    this.boss = null;
    // Si el coro sigue, llega otro más fuerte.
    if (this.game?.g === 'jefe') this.bossNextT = 2.5;
  }

  /** Disparo de nota: sale de tu nave hacia el blanco más cercano. */
  noteShot(ship, perfect) {
    const target = this.pickTarget(ship);
    const base = target ? Math.atan2(target.y - ship.y, target.x - ship.x) : ship.angle;
    const offsets = perfect ? [-0.14, 0, 0.14] : [0];
    for (const off of offsets) {
      const a = base + off;
      this.bullets.push({
        id: this.nextId++, owner: ship.slot, seq: 0, k: 0,
        x: ship.x + Math.cos(a) * (SHIP.radius + 4), y: ship.y + Math.sin(a) * (SHIP.radius + 4),
        vx: Math.cos(a) * RHYTHM.shotSpeed, vy: Math.sin(a) * RHYTHM.shotSpeed,
        life: 1.4, r: 6, bounces: 0, damage: RHYTHM.shotDamage, seek: true,
      });
    }
    this.emit({ e: 'shot', s: ship.slot, n: offsets.length, b: 0 });
  }

  pickTarget(from) {
    if (this.boss) return this.boss;
    let best = null;
    let bd = RHYTHM.seekRange;
    for (const r of this.rocks) {
      const d = Math.hypot(r.x - from.x, r.y - from.y) - (r.hunter ? 250 : 0);   // primero los que vienen por ti
      if (d < bd) { bd = d; best = r; }
    }
    return best;
  }

  steerShot(b) {
    const t = this.pickTarget(b);
    if (!t) return;
    const want = Math.atan2(t.y - b.y, t.x - b.x);
    const cur = Math.atan2(b.vy, b.vx);
    let d = want - cur;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    const a = cur + clamp(d, -7 * DT, 7 * DT);
    const sp = Math.hypot(b.vx, b.vy);
    b.vx = Math.cos(a) * sp;
    b.vy = Math.sin(a) * sp;
  }

  /** Impacto sobre una nave según las reglas del modo. */
  hitShip(target, attacker, damage, dx, dy, knock = 120, koMul = 1) {
    if (!target.alive) return;
    if (target.dashT > 0 || target.protectT > 0 || target.graceT > 0) return;
    if (target.powers.escudo > 0) {
      target.powers.escudo = 0;
      target.graceT = 0.25;
      this.emit({ e: 'shield', s: target.slot });
      return;
    }
    if (attacker) {
      target.lastHitBy = attacker.slot;
      target.lastHitT = this.time;
    }
    if (this.rules.rhythm) {
      // En Ritmo nadie muere: un golpe te empuja, corta el combo y resta puntos.
      target.vx += dx * 420;
      target.vy += dy * 420;
      target.graceT = 1.2;
      target.combo = 0;
      target.stats.hurts += 1;
      target.stats.score = Math.max(0, target.stats.score - RHYTHM.hurtPenalty);
      this.emit({ e: 'hit', s: target.slot, by: -1, d: 0 });
      this.emit({ e: 'ouch', s: target.slot });
      return;
    }
    if (this.mode === 'knockout') {
      target.pct += KNOCKOUT.perHit * koMul;
      const speed = Math.min(KNOCKOUT.max, KNOCKOUT.base + KNOCKOUT.perPct * target.pct) * (koMul > 1 ? 1.15 : 1);
      target.vx = dx * speed;
      target.vy = dy * speed;
      target.knockT = KNOCKOUT.knockTime;
      target.graceT = KNOCKOUT.grace;
      target.dashT = 0;
      this.emit({ e: 'hit', s: target.slot, by: attacker?.slot ?? -1, p: Math.round(target.pct) });
      return;
    }
    if (this.mode === 'bomba') {
      target.vx = dx * BOMB.knock * (koMul > 1 ? 1.4 : 1);
      target.vy = dy * BOMB.knock * (koMul > 1 ? 1.4 : 1);
      target.knockT = 0.3;
      target.stun = BOMB.stun;
      this.emit({ e: 'hit', s: target.slot, by: attacker?.slot ?? -1 });
      return;
    }
    target.hp -= damage;
    if (attacker) attacker.stats.damage += Math.min(damage, damage + Math.min(0, target.hp));
    target.vx += dx * knock;
    target.vy += dy * knock;
    this.emit({ e: 'hit', s: target.slot, by: attacker?.slot ?? -1, d: damage });
    if (target.hp <= 0) this.kill(target, attacker, 'shot');
  }

  kill(ship, by, cause) {
    if (!ship.alive) return;
    ship.alive = false;
    ship.hp = 0;
    ship.stats.deaths += 1;
    ship.vx = 0; ship.vy = 0;
    if (Number.isFinite(ship.lives)) ship.lives -= 1;
    if (this.rules.respawn !== null) ship.respawnT = this.rules.respawn;
    const killer = by && by !== ship && this.enemies(by, ship) ? by : null;
    if (killer) {
      killer.stats.kills += 1;
      const side = this.sideOf(killer);
      this.roundKills[side] = (this.roundKills[side] ?? 0) + 1;
    } else if (this.mode === 'caos') {
      // Autoeliminación en Caos: no da puntos a nadie, pero tampoco los quita.
    }
    if (this.bomb && this.bomb.holder === ship.slot && cause !== 'bomb') {
      // Si el portador cae por otra causa, la bomba pasa a otro.
      this.bomb = null;
      this.bombNext = 0.6;
    }
    this.bullets = this.bullets.filter((b) => b.owner !== ship.slot || this.rules.respawn !== null);
    this.emit({ e: 'death', s: ship.slot, by: killer?.slot ?? -1, c: cause, x: r1(ship.x), y: r1(ship.y) });
  }

  // ───────────────────────────────────────────────────────────── mundo
  stepWorld(live) {
    const env = this.env;
    // Balas
    const next = [];
    for (const b of this.bullets) {
      if (b.seek) this.steerShot(b);
      if (!stepBullet(b, DT, env)) {
        this.emit({ e: 'spark', x: r1(b.x), y: r1(b.y) });
        continue;
      }
      let dead = false;
      if (live && this.boss && b.owner >= 0 && Math.hypot(this.boss.x - b.x, this.boss.y - b.y) <= this.boss.r + b.r) {
        this.damageBoss(RHYTHM.boss.noteDmg, this.ships.get(b.owner) ?? null);
        this.emit({ e: 'spark', x: r1(b.x), y: r1(b.y) });
        continue;
      }
      if (live) {
        for (const t of this.ships.values()) {
          if (!t.alive || t.slot === b.owner) continue;
          const owner = this.ships.get(b.owner);
          if (owner && !this.enemies(owner, t)) continue;
          if (Math.hypot(t.x - b.x, t.y - b.y) <= SHIP_HIT_RADIUS + b.r) {
            if (t.dashT > 0) continue; // la esquiva atraviesa balas
            const l = Math.hypot(b.vx, b.vy) || 1;
            this.hitShip(t, owner, b.damage, b.vx / l, b.vy / l);
            dead = true;
            break;
          }
        }
      }
      if (!dead && b.owner >= 0) {
        for (const rock of this.rocks) {
          if (Math.hypot(rock.x - b.x, rock.y - b.y) <= rock.r + b.r) {
            this.damageRock(rock, b.damage, Math.atan2(b.vy, b.vx), this.ships.get(b.owner) ?? null);
            dead = true;
            break;
          }
        }
      }
      if (!dead) next.push(b);
    }
    this.bullets = next;
    this.stepRocks(env, live);
    if (live) this.stepCaps(env);
  }

  spawnRock(size, at, vel) {
    const spec = ROCK_SIZES[size];
    let x;
    let y;
    if (at) {
      ({ x, y } = at);
    } else {
      for (let tries = 0; tries < 40; tries++) {
        const size = mapSize(this.map);
        x = 200 + this.rng() * (size.w - 400);
        y = 150 + this.rng() * (size.h - 300);
        const clear = [...this.ships.values()].every((s) => Math.hypot(s.x - x, s.y - y) > 220)
          && this.env.walls.every((w) => !pointInRect(x, y, w, spec.r + 10))
          && this.rocks.every((r) => Math.hypot(r.x - x, r.y - y) > r.r + spec.r + 30);
        if (clear) break;
      }
    }
    const a = this.rng() * Math.PI * 2;
    const sp = 40 + this.rng() * 50;
    this.rocks.push({
      id: this.nextId++, x, y,
      vx: vel?.vx ?? Math.cos(a) * sp,
      vy: vel?.vy ?? Math.sin(a) * sp,
      r: spec.r, hp: spec.hp, size,
      seed: Math.floor(this.rng() * 1e9),
    });
  }

  damageRock(rock, damage, angle, by = null) {
    rock.hp -= damage;
    if (rock.hp > 0) return;
    if (by && this.coop) {
      const pts = ROCK_POINTS[rock.size] ?? 50;
      by.stats.score += pts;
      this.emit({ e: 'pts', s: by.slot, p: pts, x: r1(rock.x), y: r1(rock.y) });
    }
    this.rocks = this.rocks.filter((r) => r !== rock);
    this.emit({ e: 'rock', x: r1(rock.x), y: r1(rock.y), z: rock.size });
    if (rock.size < ROCK_SIZES.length - 1) {
      for (const side of [-1, 1]) {
        const a = angle + side * (0.9 + this.rng() * 0.5);
        const sp = 90 + this.rng() * 70;
        this.spawnRock(rock.size + 1, { x: rock.x + Math.cos(a) * 8, y: rock.y + Math.sin(a) * 8 }, { vx: Math.cos(a) * sp, vy: Math.sin(a) * sp });
      }
    }
  }

  /** Rocas objetivo en el mapa (en Relax siempre hay, para tener a qué disparar). */
  get rockTarget() {
    if (this.rules.rhythm) return this.game?.g === 'escucha' ? 7 : 4;
    return this.coop ? Math.max(8, this.map.rocks) : this.map.rocks;
  }

  stepRocks(env, live) {
    if (!this.rocks.length && !this.rockTarget) return;
    for (const rock of this.rocks) {
      rock.x += rock.vx * DT;
      rock.y += rock.vy * DT;
      collideSolids(rock, rock.r, env, 1);
      const sp = Math.hypot(rock.vx, rock.vy);
      if (sp > 160) { rock.vx *= 160 / sp; rock.vy *= 160 / sp; }
    }
    // Rocas contra rocas: separación elástica sencilla.
    for (let i = 0; i < this.rocks.length; i++) {
      for (let j = i + 1; j < this.rocks.length; j++) {
        const a = this.rocks[i];
        const b = this.rocks[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.hypot(dx, dy);
        const min = a.r + b.r;
        if (d >= min || d < 1e-6) continue;
        const nx = dx / d;
        const ny = dy / d;
        a.x -= nx * (min - d) / 2; a.y -= ny * (min - d) / 2;
        b.x += nx * (min - d) / 2; b.y += ny * (min - d) / 2;
        const rel = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
        if (rel < 0) { a.vx += nx * rel; a.vy += ny * rel; b.vx -= nx * rel; b.vy -= ny * rel; }
      }
    }
    // Naves contra rocas: las rocas son cobertura móvil y sólida.
    for (const ship of this.ships.values()) {
      if (!ship.alive) continue;
      for (const rock of this.rocks) {
        const dx = ship.x - rock.x;
        const dy = ship.y - rock.y;
        const d = Math.hypot(dx, dy);
        const min = rock.r + SHIP.radius;
        if (d >= min || d < 1e-6) continue;
        const nx = dx / d;
        const ny = dy / d;
        ship.x = rock.x + nx * min;
        ship.y = rock.y + ny * min;
        const vn = (ship.vx - rock.vx) * nx + (ship.vy - rock.vy) * ny;
        if (rock.hunter && live && this.rules.rhythm) {
          this.hitShip(ship, null, 0, -nx, -ny);
          rock.hp = 0;
          rock.hunter = false;
          this.rocks = this.rocks.filter((r) => r !== rock);
          this.emit({ e: 'rock', x: r1(rock.x), y: r1(rock.y), z: rock.size });
          break;
        }
        if (vn < 0) {
          if (live && this.mode === 'knockout' && ship.knockT > 0 && -vn >= KNOCKOUT.crash) {
            this.kill(ship, this.recentAttacker(ship), 'crash');
            break;
          }
          ship.vx -= 1.5 * vn * nx;
          ship.vy -= 1.5 * vn * ny;
          rock.vx += vn * nx * 0.25;
          rock.vy += vn * ny * 0.25;
        }
      }
    }
    // Mantener el campo poblado.
    if (live && this.rockTarget) {
      const mass = this.rocks.reduce((m, r) => m + [1, 0.5, 0.25][r.size], 0);
      this.rockRefill = (this.rockRefill ?? 0) + DT;
      if (mass < this.rockTarget * 0.6 && this.rockRefill > (this.coop ? 1.5 : 5)) {
        this.rockRefill = 0;
        this.spawnRock(0, null);
      }
    }
  }

  stepCaps(env) {
    const conf = this.rules.caps;
    for (const c of this.caps) c.life -= DT;
    this.caps = this.caps.filter((c) => c.life > 0);
    if (conf) {
      this.capT -= DT;
      if (this.capT <= 0) {
        this.capT = conf.every * (0.8 + this.rng() * 0.4);
        if (this.caps.length < conf.max) this.spawnCap(env);
      }
    }
    for (const ship of this.ships.values()) {
      if (!ship.alive) continue;
      for (const c of this.caps) {
        if (c.life <= 0) continue;
        if (Math.hypot(ship.x - c.x, ship.y - c.y) > SHIP.radius + CAPSULE_RADIUS) continue;
        c.life = 0;
        this.applyCap(ship, c);
      }
    }
    this.caps = this.caps.filter((c) => c.life > 0);
  }

  spawnCap(env) {
    const pool = CAPSULE_POOL[this.mode];
    if (!pool?.length) return;
    const kind = pool[Math.floor(this.rng() * pool.length)];
    for (let tries = 0; tries < 30; tries++) {
      const size = mapSize(this.map);
      const x = 90 + this.rng() * (size.w - 180);
      const y = 90 + this.rng() * (size.h - 180);
      if (env.walls.some((w) => pointInRect(x, y, w, 30))) continue;
      if (env.bumpers.some((b) => Math.hypot(b.x - x, b.y - y) < b.r + 30)) continue;
      if (env.well && Math.hypot(env.well.x - x, env.well.y - y) < env.well.core + 90) continue;
      if (this.zone && Math.hypot(this.zone.x - x, this.zone.y - y) > this.zone.r - 50) continue;
      if ([...this.ships.values()].some((s) => s.alive && Math.hypot(s.x - x, s.y - y) < 110)) continue;
      const gold = this.mode === 'caos' && this.rng() < GOLD_CHANCE;
      this.caps.push({ id: this.nextId++, x, y, kind, gold, life: CAPSULE_LIFE });
      return;
    }
  }

  applyCap(ship, cap) {
    const spec = CAPSULES[cap.kind];
    const mul = cap.gold ? 2 : 1;
    switch (cap.kind) {
      case 'triple':
      case 'rapido':
      case 'escudo':
      case 'rebote':
        ship.powers[cap.kind] = spec.seconds * mul;
        break;
      case 'laser':
        ship.laserShots = spec.shots * mul;
        break;
      case 'nova':
        this.nova(ship, cap.gold);
        break;
      case 'repara':
        ship.hp = Math.min(SHIP.maxHp, ship.hp + spec.heal * mul);
        break;
      default:
        break;
    }
    this.emit({ e: 'pickup', s: ship.slot, k: cap.kind, g: cap.gold ? 1 : 0, x: r1(cap.x), y: r1(cap.y) });
  }

  // ───────────────────────────────────────────────────────────── reglas del modo
  stepMode() {
    if (this.coop) return; // sin peligros: aquí se viene a estudiar
    const env = this.env;
    // Peligros del mapa y de la zona.
    for (const ship of this.ships.values()) {
      if (!ship.alive) continue;
      if (env.well) {
        const d = Math.hypot(ship.x - env.well.x, ship.y - env.well.y);
        if (d < env.well.core + SHIP.radius * 0.6) {
          if (this.rules.hp) this.hazard(ship, env.well.coreDps * DT, 'core');
          else { this.kill(ship, this.recentAttacker(ship), 'core'); continue; }
        }
      }
      if (this.zone) {
        const out = Math.hypot(ship.x - this.zone.x, ship.y - this.zone.y) > this.zone.r;
        if (out) {
          ship.outT += DT;
          if (this.rules.hp) this.hazard(ship, ZONE.dps * DT, 'zone');
          else if (ship.outT >= ZONE.knockoutOut) this.kill(ship, this.recentAttacker(ship), 'zone');
        } else {
          ship.outT = 0;
        }
      }
    }
    if (this.mode === 'colina') this.stepHill();
    if (this.mode === 'bomba') this.stepBomb();
  }

  hazard(ship, dmg, cause) {
    ship.hp -= dmg;
    if (ship.hp <= 0) this.kill(ship, this.recentAttacker(ship), cause);
  }

  stepHill() {
    const hill = this.hill;
    hill.t += DT;
    if (hill.t >= HILL.moveEvery && !this.sudden) {
      hill.t = 0;
      const spots = this.map.hills.filter((s) => s.x !== hill.x || s.y !== hill.y);
      const spot = spots[Math.floor(this.rng() * spots.length)] ?? hill;
      hill.x = spot.x;
      hill.y = spot.y;
      this.emit({ e: 'hillMove', x: hill.x, y: hill.y });
    }
    const sides = new Set();
    for (const s of this.ships.values()) {
      if (s.alive && Math.hypot(s.x - hill.x, s.y - hill.y) <= hill.r) sides.add(this.sideOf(s));
    }
    hill.contested = sides.size > 1;
    if (sides.size === 1) {
      const side = [...sides][0];
      const before = Math.floor(this.hillPts[side] ?? 0);
      this.hillPts[side] = (this.hillPts[side] ?? 0) + HILL.perSecond * DT;
      if (hill.owner !== side) this.emit({ e: 'capture', w: side });
      hill.owner = side;
      if (Math.floor(this.hillPts[side]) > before) this.emit({ e: 'point', w: side, p: Math.floor(this.hillPts[side]) });
    } else if (sides.size === 0) {
      hill.owner = null;
    }
  }

  stepBomb() {
    const alive = [...this.ships.values()].filter((s) => s.alive);
    if (!this.bomb) {
      this.bombNext -= DT;
      if (this.bombNext <= 0 && this.aliveSides().size > 1 && alive.length > 1) {
        const holder = alive[Math.floor(this.rng() * alive.length)];
        const fuse = BOMB.fuses[clamp(4 - alive.length, 0, BOMB.fuses.length - 1)];
        this.bomb = { holder: holder.slot, fuse, max: fuse, passCd: 0, from: null };
        this.emit({ e: 'bomb', s: holder.slot });
      }
      return;
    }
    const b = this.bomb;
    b.fuse -= DT;
    b.passCd = Math.max(0, b.passCd - DT);
    const holder = this.ships.get(b.holder);
    if (!holder?.alive) { this.bomb = null; this.bombNext = 0.6; return; }
    if (b.fuse <= 0) {
      const from = b.from !== null ? this.ships.get(b.from) : null;
      this.bomb = null;
      this.bombNext = BOMB.nextBombDelay;
      for (const s of this.ships.values()) {
        if (!s.alive || s === holder) continue;
        const dx = s.x - holder.x;
        const dy = s.y - holder.y;
        const d = Math.hypot(dx, dy);
        if (d < BOMB.blastRadius && d > 1e-6) {
          s.vx += (dx / d) * 600;
          s.vy += (dy / d) * 600;
          s.knockT = 0.4;
        }
      }
      this.emit({ e: 'boom', s: holder.slot, x: r1(holder.x), y: r1(holder.y) });
      this.kill(holder, from, 'bomb');
    }
  }

  tryPassBomb(a, b) {
    const bomb = this.bomb;
    if (!bomb || bomb.passCd > 0) return;
    let from;
    let to;
    if (bomb.holder === a.slot) { from = a; to = b; } else if (bomb.holder === b.slot) { from = b; to = a; } else return;
    if (this.teams && !this.enemies(from, to)) return;
    if (to.dashT > 0 && from.dashT <= 0) return; // esquivar al portador evita el pase
    bomb.holder = to.slot;
    bomb.from = from.slot;
    bomb.passCd = BOMB.passCooldown;
    this.emit({ e: 'pass', s: to.slot, f: from.slot });
  }

  checkRoundEnd() {
    if (this.phase !== 'play' || this.coop) return;
    const rules = this.rules;
    if (Number.isFinite(rules.lives) || this.mode === 'bomba') {
      const alive = new Set();
      for (const s of this.ships.values()) if (s.alive) alive.add(this.sideOf(s));
      if (alive.size <= 1) this.endRound(alive.size === 1 ? [...alive][0] : null);
      return;
    }
    const table = this.scoreTable();
    for (const [side, pts] of Object.entries(table)) {
      if (pts >= rules.target) { this.endRound(side); return; }
    }
    if (this.sudden) {
      const leader = uniqueLeader(table, 1);
      // Muerte súbita: el primero que se despega gana.
      if (leader !== null && this.suddenLead !== undefined && this.suddenLead !== JSON.stringify(table)) {
        this.endRound(leader);
        return;
      }
      if (this.suddenLead === undefined) this.suddenLead = JSON.stringify(table);
      // Con la zona ya cerrada y nadie desempatando en 20 s, empate.
      if (this.suddenT > ZONE.shrinkTime + 20) this.endRound(null);
    } else {
      this.suddenLead = undefined;
    }
  }

  /** Puntos enteros de la ronda (colina: segundos completos; caos: bajas). */
  scoreTable() {
    const src = this.mode === 'colina' ? this.hillPts : this.roundKills;
    return Object.fromEntries(Object.entries(src).map(([k, v]) => [k, Math.floor(v + 1e-9)]));
  }

  // ───────────────────────────────────────────────────────────── red
  snapshot() {
    const ships = [];
    for (const s of this.ships.values()) {
      ships.push({
        s: s.slot,
        x: r1(s.x), y: r1(s.y), vx: r1(s.vx), vy: r1(s.vy), a: Math.round(s.angle * 1000) / 1000,
        al: s.alive ? 1 : 0,
        hp: Math.max(0, Math.round(s.hp)),
        pc: Math.round(s.pct ?? 0),
        dt: r3(s.dashT), dc: r3(s.dashCd), dx: r3(s.dashX), dy: r3(s.dashY),
        kt: r3(s.knockT), st: r3(s.stun), sm: s.speedMul,
        pw: [r1(s.powers.triple), r1(s.powers.rapido), r1(s.powers.escudo), r1(s.powers.rebote)],
        ls: s.laserShots,
        pr: s.protectT > 0 || s.graceT > 0 ? 1 : 0,
        rs: s.alive ? 0 : r1(Math.max(0, s.respawnT ?? 0)),
        lv: Number.isFinite(s.lives) ? s.lives : -1,
        ot: r1(s.outT ?? 0),
        ak: s.ack,
        sc: Math.round(s.stats.score),
        cb: s.combo,
        lz: s.lz ? [r3(Math.max(0, s.lz.left)), r3(s.lz.full), r3(s.lz.angle), Math.round(s.lz.len)] : 0,
      });
    }
    const snap = {
      t: 's',
      k: this.tick,
      ph: this.phase,
      pt: r1(Math.max(0, this.phaseT)),
      rd: this.round,
      tm: r1(this.time),
      rt: this.roundTime,
      sd: this.sudden ? 1 : 0,
      map: this.mapId,
      ly: this.layout,
      lt: r1(this.layoutT),
      z: this.zone ? { x: r1(this.zone.x), y: r1(this.zone.y), r: r1(this.zone.r) } : null,
      h: this.hill ? { x: this.hill.x, y: this.hill.y, r: this.hill.r, o: this.hill.owner, c: this.hill.contested ? 1 : 0, t: r1(this.hill.t) } : null,
      hp: roundTable(this.hillPts),
      rk: { ...this.roundKills },
      bm: this.bomb ? { h: this.bomb.holder, f: r1(this.bomb.fuse), m: this.bomb.max } : null,
      rw: { ...this.roundWins },
      w: this.winner,
      rwn: this.roundWinner,
      sh: ships,
      b: this.bullets.map((b) => [b.id, r1(b.x), r1(b.y), r1(b.vx), r1(b.vy), b.owner, b.seq, b.k, b.bounces]),
      r: this.rocks.map((r) => [r.id, r1(r.x), r1(r.y), r.r, r.seed]),
      c: this.caps.map((c) => [c.id, Math.round(c.x), Math.round(c.y), c.kind, c.gold ? 1 : 0, r1(c.life)]),
      ev: this.events,
      so: this.song ? { id: this.song.id, t: Math.round(this.songT * 1000) / 1000, run: this.coop && this.phase === 'intro' ? 0 : 1 } : null,
      fz: this.freezeT > 0 ? 1 : 0,
      gm: this.game ? { g: this.game.g, n: this.game.n, l: this.game.label } : null,
      bo: this.boss ? [r1(this.boss.x), r1(this.boss.y), r1(this.boss.hp), this.boss.max, this.boss.r, this.bossLevel] : null,
      hr: this.rocks.filter((r) => r.hunter).map((r) => r.id),
    };
    this.events = [];
    return snap;
  }

  results() {
    return [...this.ships.values()].map((s) => ({
      slot: s.slot, name: s.name, model: s.model, team: s.team, bot: s.bot,
      side: this.sideOf(s), ...s.stats,
    }));
  }
}

function r3(v) {
  return Math.round((v ?? 0) * 1000) / 1000;
}

function roundTable(t) {
  return Object.fromEntries(Object.entries(t).map(([k, v]) => [k, Math.round(v * 10) / 10]));
}

function easeInOut(k) {
  return k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
}

/** Lado con la puntuación más alta si es único y supera `min`. */
export function uniqueLeader(table, min = 1) {
  let best = null;
  let bestV = -Infinity;
  let tie = false;
  for (const [side, v] of Object.entries(table)) {
    if (v > bestV) { best = side; bestV = v; tie = false; } else if (v === bestV) tie = true;
  }
  if (best === null || tie || bestV < min) return null;
  return best;
}

export { lineOfSight, wellPull };
