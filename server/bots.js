// Orbit Hill · Arena 4 — pilotos bot.
// Cada bot "piensa" con los mismos datos que vería un jugador y produce la
// misma entrada de doble stick (mover + apuntar + disparar + esquivar).

import { ARENA, BULLET, SHIP } from '../shared/constants.js';
import { lineOfSight, neutralInput } from '../shared/physics.js';

const LEVELS = Object.freeze({
  facil: { reaction: 0.42, aimErr: 0.2, lead: 0.35, dodge: 0.25, dash: 0.15, range: 330 },
  normal: { reaction: 0.24, aimErr: 0.1, lead: 0.7, dodge: 0.55, dash: 0.4, range: 300 },
  dificil: { reaction: 0.12, aimErr: 0.045, lead: 1, dodge: 0.85, dash: 0.75, range: 280 },
});

export class BotBrain {
  constructor(level = 'normal', rng = Math.random) {
    this.p = LEVELS[level] ?? LEVELS.normal;
    this.rng = rng;
    this.target = null;
    this.seen = null;        // posición "vista" del objetivo (con retraso de reacción)
    this.react = 0;
    this.err = 0;
    this.strafe = rng() < 0.5 ? -1 : 1;
    this.strafeT = 1 + rng() * 2;
    this.mx = 0;
    this.my = 0;
    this.dodgeVec = null;
    this.dodgeT = 0;
    this.capId = null;
  }

  think(match, ship) {
    const input = neutralInput();
    if (match.phase !== 'play' || !ship.alive) return input;
    const dt = 1 / 60;
    const env = match.env;
    const p = this.p;
    const mode = match.mode;
    const bomb = match.bomb;
    const holding = bomb && bomb.holder === ship.slot;

    this.react -= dt;
    this.strafeT -= dt;
    if (this.strafeT <= 0) {
      this.strafe *= -1;
      this.strafeT = 1.2 + this.rng() * 2.2;
    }

    const enemies = [...match.ships.values()].filter((o) => o.alive && match.enemies(ship, o));
    if (this.react <= 0) {
      this.react = p.reaction * (0.7 + this.rng() * 0.6);
      this.err = (this.rng() * 2 - 1) * p.aimErr;
      // Objetivo: el rival más cercano, prefiriendo a quien se ve.
      let best = null;
      let bestScore = Infinity;
      for (const o of enemies) {
        let score = Math.hypot(o.x - ship.x, o.y - ship.y);
        if (!lineOfSight(ship.x, ship.y, o.x, o.y, env, 4)) score += 300;
        if (mode !== 'knockout' && mode !== 'bomba') score -= (SHIP.maxHp - o.hp) * 1.5;
        if (bomb && bomb.holder === o.slot) score -= holding ? 0 : 500;
        if (score < bestScore) { bestScore = score; best = o; }
      }
      this.target = best;
      this.seen = best ? { x: best.x, y: best.y, vx: best.vx, vy: best.vy } : null;
      this.planDodge(match, ship);
    }

    let mx = 0;
    let my = 0;
    const t = this.target && this.target.alive ? this.target : null;
    const tdx = t ? t.x - ship.x : 0;
    const tdy = t ? t.y - ship.y : 0;
    const tdist = Math.hypot(tdx, tdy) || 1;
    const ux = tdx / tdist;
    const uy = tdy / tdist;

    if (mode === 'bomba') {
      if (holding && t) {
        mx += ux * 1.4; my += uy * 1.4;
        if (tdist < 140 && ship.dashCd <= 0 && this.rng() < p.dash * 0.2) input.dash = true;
      } else if (bomb) {
        const h = match.ships.get(bomb.holder);
        if (h && h.alive) {
          const dx = ship.x - h.x;
          const dy = ship.y - h.y;
          const d = Math.hypot(dx, dy) || 1;
          const w = d < 420 ? 1.6 * (1 - d / 420) + 0.3 : 0.15;
          mx += (dx / d) * w - (dy / d) * this.strafe * 0.6;
          my += (dy / d) * w + (dx / d) * this.strafe * 0.6;
          if (d < 90 && ship.dashCd <= 0 && this.rng() < p.dash * 0.25) input.dash = true;
        }
      } else {
        mx += (ARENA.w / 2 - ship.x) / 600;
        my += (ARENA.h / 2 - ship.y) / 600;
      }
    } else if (mode === 'colina' && match.hill) {
      const hx = match.hill.x - ship.x;
      const hy = match.hill.y - ship.y;
      const hd = Math.hypot(hx, hy) || 1;
      if (hd > match.hill.r * 0.5) {
        mx += (hx / hd) * 1.3;
        my += (hy / hd) * 1.3;
      } else {
        mx += (-hy / hd) * this.strafe * 0.5;
        my += (hx / hd) * this.strafe * 0.5;
      }
    } else if (t) {
      const radial = Math.max(-1, Math.min(1, (tdist - p.range) / p.range));
      mx += ux * radial - uy * this.strafe * 0.85;
      my += uy * radial + ux * this.strafe * 0.85;
    } else {
      mx += (ARENA.w / 2 - ship.x) / 700;
      my += (ARENA.h / 2 - ship.y) / 700;
    }

    // Cápsulas cercanas.
    if (match.caps.length && !holding) {
      let best = null;
      let bd = 320;
      for (const c of match.caps) {
        const d = Math.hypot(c.x - ship.x, c.y - ship.y);
        if (d < bd) { bd = d; best = c; }
      }
      if (best) {
        mx += ((best.x - ship.x) / bd) * 0.9;
        my += ((best.y - ship.y) / bd) * 0.9;
      }
    }

    // Evitar muros, pilares, núcleo y salir de la zona.
    const margin = mode === 'knockout' ? 150 : 80;
    const push = (dx, dy, d, m, w) => {
      if (d < m && d > 1e-6) {
        const k = (1 - d / m) * w;
        mx += (dx / d) * k;
        my += (dy / d) * k;
      }
    };
    push(1, 0, ship.x, margin, 2.2);
    push(-1, 0, ARENA.w - ship.x, margin, 2.2);
    push(0, 1, ship.y, margin, 2.2);
    push(0, -1, ARENA.h - ship.y, margin, 2.2);
    for (const w of env.walls) {
      const cx = Math.max(w.x - w.w / 2, Math.min(ship.x, w.x + w.w / 2));
      const cy = Math.max(w.y - w.h / 2, Math.min(ship.y, w.y + w.h / 2));
      const dx = ship.x - cx;
      const dy = ship.y - cy;
      push(dx, dy, Math.hypot(dx, dy), margin * 0.8, 2);
    }
    for (const b of env.bumpers) {
      const dx = ship.x - b.x;
      const dy = ship.y - b.y;
      const d = Math.hypot(dx, dy);
      push(dx, dy, d - b.r, mode === 'knockout' ? 120 : 60, 1.6);
    }
    if (env.well) {
      const dx = ship.x - env.well.x;
      const dy = ship.y - env.well.y;
      const d = Math.hypot(dx, dy);
      push(dx, dy, d, env.well.core + 220, 3.2);
    }
    if (match.zone) {
      const dx = match.zone.x - ship.x;
      const dy = match.zone.y - ship.y;
      const d = Math.hypot(dx, dy) || 1;
      const edge = match.zone.r - d;
      if (edge < 110) {
        const k = edge < 0 ? 3 : (1 - edge / 110) * 2;
        mx += (dx / d) * k;
        my += (dy / d) * k;
      }
    }

    // Esquivar balas.
    if (this.dodgeT > 0 && this.dodgeVec) {
      this.dodgeT -= dt;
      mx += this.dodgeVec.x * 2;
      my += this.dodgeVec.y * 2;
      if (this.dodgeVec.dash && ship.dashCd <= 0) { input.dash = true; this.dodgeVec.dash = false; }
    }

    const len = Math.hypot(mx, my);
    if (len > 1) { mx /= len; my /= len; }
    this.mx += (mx - this.mx) * 0.25;
    this.my += (my - this.my) * 0.25;
    input.mx = this.mx;
    input.my = this.my;

    // Apuntar con anticipación (sobre la posición que "vio").
    if (t && this.seen) {
      const s = this.seen;
      const d = Math.hypot(s.x - ship.x, s.y - ship.y);
      const lead = (d / BULLET.speed) * p.lead;
      const ax = s.x + s.vx * lead - ship.x;
      const ay = s.y + s.vy * lead - ship.y;
      input.aim = Math.atan2(ay, ax) + this.err;
      const los = lineOfSight(ship.x, ship.y, t.x, t.y, env, 2);
      const inRange = d < (ship.laserShots > 0 ? 1300 : BULLET.speed * BULLET.life * 0.95);
      if (los && inRange && match.phase === 'play') input.fire = true;
      // En Bomba caliente quien la lleva no dispara (le conviene tocar).
      if (holding) input.fire = false;
    }
    return input;
  }

  planDodge(match, ship) {
    const p = this.p;
    for (const b of match.bullets) {
      const owner = match.ships.get(b.owner);
      if (!owner || !match.enemies(owner, ship)) continue;
      const rx = ship.x - b.x;
      const ry = ship.y - b.y;
      const v2 = b.vx * b.vx + b.vy * b.vy || 1;
      const tc = (rx * b.vx + ry * b.vy) / v2;
      if (tc < 0 || tc > 0.45) continue;
      const cx = b.x + b.vx * tc - ship.x;
      const cy = b.y + b.vy * tc - ship.y;
      const miss = Math.hypot(cx, cy);
      if (miss > 42) continue;
      if (this.rng() > p.dodge) return;
      // Sal perpendicular a la bala, hacia el lado donde ya ibas.
      const l = Math.sqrt(v2);
      let px = -b.vy / l;
      let py = b.vx / l;
      if (px * cx + py * cy > 0) { px = -px; py = -py; }
      this.dodgeVec = { x: px, y: py, dash: tc < 0.2 && this.rng() < p.dash };
      this.dodgeT = 0.3;
      return;
    }
  }
}
