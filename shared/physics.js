// Orbit Hill · Arena 4 — física compartida.
// La usan el servidor (autoridad) y el cliente (predicción de tu nave): ambos
// llaman a la MISMA función con el mismo entorno, así coinciden tick a tick.
// La arena es cerrada: los bordes son muros, nada envuelve.

import { SHIP, DASH, clamp } from './constants.js';

export const TAU = Math.PI * 2;

export function angleDelta(from, to) {
  let d = (to - from) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}

/** Punto más cercano de un rectángulo (centro x,y) a un punto. */
function closestOnRect(px, py, r) {
  return {
    x: clamp(px, r.x - r.w / 2, r.x + r.w / 2),
    y: clamp(py, r.y - r.h / 2, r.y + r.h / 2),
  };
}

/** Contacto círculo-rectángulo → { nx, ny, depth } o null. */
export function rectContact(x, y, radius, rect) {
  const c = closestOnRect(x, y, rect);
  let dx = x - c.x;
  let dy = y - c.y;
  let d = Math.hypot(dx, dy);
  if (d >= radius) return null;
  if (d < 1e-6) {
    // El centro está dentro: sal por el lado más cercano.
    const left = x - (rect.x - rect.w / 2);
    const right = rect.x + rect.w / 2 - x;
    const top = y - (rect.y - rect.h / 2);
    const bottom = rect.y + rect.h / 2 - y;
    const m = Math.min(left, right, top, bottom);
    if (m === left) return { nx: -1, ny: 0, depth: left + radius };
    if (m === right) return { nx: 1, ny: 0, depth: right + radius };
    if (m === top) return { nx: 0, ny: -1, depth: top + radius };
    return { nx: 0, ny: 1, depth: bottom + radius };
  }
  return { nx: dx / d, ny: dy / d, depth: radius - d };
}

export function pointInRect(x, y, r, pad = 0) {
  return Math.abs(x - r.x) <= r.w / 2 + pad && Math.abs(y - r.y) <= r.h / 2 + pad;
}

/**
 * Rebota un cuerpo circular contra bordes y muros del entorno.
 * Devuelve la mayor velocidad normal de impacto (para Knockout y sonidos).
 */
export function collideSolids(body, radius, env, bounce) {
  let impact = 0;
  const hit = (nx, ny, depth) => {
    body.x += nx * depth;
    body.y += ny * depth;
    const vn = body.vx * nx + body.vy * ny;
    if (vn < 0) {
      impact = Math.max(impact, -vn);
      body.vx -= (1 + bounce) * vn * nx;
      body.vy -= (1 + bounce) * vn * ny;
    }
  };
  if (body.x < radius) hit(1, 0, radius - body.x);
  if (body.x > env.w - radius) hit(-1, 0, body.x - (env.w - radius));
  if (body.y < radius) hit(0, 1, radius - body.y);
  if (body.y > env.h - radius) hit(0, -1, body.y - (env.h - radius));
  for (const wall of env.walls) {
    const c = rectContact(body.x, body.y, radius, wall);
    if (c) hit(c.nx, c.ny, c.depth);
  }
  return impact;
}

export const BUMPER_KICK = 560;

/** Pilares de rebote: empujan con fuerza. Devuelve true si hubo contacto. */
export function collideBumpers(body, radius, env, kick = BUMPER_KICK) {
  let bumped = false;
  for (const b of env.bumpers) {
    const dx = body.x - b.x;
    const dy = body.y - b.y;
    const d = Math.hypot(dx, dy);
    const min = radius + b.r;
    if (d >= min || d < 1e-6) continue;
    const nx = dx / d;
    const ny = dy / d;
    body.x = b.x + nx * min;
    body.y = b.y + ny * min;
    const vn = body.vx * nx + body.vy * ny;
    if (vn < 0) {
      body.vx -= 2 * vn * nx;
      body.vy -= 2 * vn * ny;
    }
    body.vx += nx * kick;
    body.vy += ny * kick;
    bumped = true;
  }
  return bumped;
}

/** Aceleración del pozo gravitatorio en un punto (0 si no hay pozo). */
export function wellPull(env, x, y, scale = 1) {
  const w = env.well;
  if (!w) return { ax: 0, ay: 0, d: Infinity };
  const dx = w.x - x;
  const dy = w.y - y;
  const d = Math.hypot(dx, dy);
  if (d >= w.radius || d < 1e-6) return { ax: 0, ay: 0, d };
  const k = w.pull * (0.35 + 0.65 * (1 - d / w.radius)) * scale;
  return { ax: (dx / d) * k, ay: (dy / d) * k, d };
}

/**
 * Entrada de un piloto en un tick:
 *   mx,my  stick izquierdo [-1,1] (movimiento)
 *   aim    ángulo del stick derecho (rad) o null
 *   fire   disparar
 *   dash   esquiva pulsada (flanco: el servidor la consume una vez)
 */
export function neutralInput() {
  return { mx: 0, my: 0, aim: null, fire: false, dash: false, beat: false, tap: 0, hold: false, sus: 0 };
}

export function sanitizeInput(raw) {
  const out = neutralInput();
  if (!raw || typeof raw !== 'object') return out;
  const mx = Number(raw.mx);
  const my = Number(raw.my);
  out.mx = Number.isFinite(mx) ? clamp(mx, -1, 1) : 0;
  out.my = Number.isFinite(my) ? clamp(my, -1, 1) : 0;
  const len = Math.hypot(out.mx, out.my);
  if (len > 1) { out.mx /= len; out.my /= len; }
  const aim = Number(raw.aim);
  out.aim = raw.aim === null || raw.aim === undefined || !Number.isFinite(aim) ? null : aim;
  out.fire = raw.fire === true || raw.fire === 1;
  out.dash = raw.dash === true || raw.dash === 1;
  out.beat = raw.beat === true || raw.beat === 1;
  const tap = Number(raw.tap);
  out.tap = [9, 11, 12, 21, 22].includes(tap) ? tap : 0;
  out.hold = raw.hold === true || raw.hold === 1;
  const sus = Number(raw.sus);
  out.sus = out.tap >= 21 && Number.isFinite(sus) ? clamp(sus, 0, 4) : 0;
  return out;
}

/**
 * Avanza una nave un tick. `ship` guarda { x,y,vx,vy,angle, dashT,dashCd,
 * dashX,dashY, knockT, stun, speedMul }. Devuelve { impact, bumped, dashed }.
 */
export function stepShip(ship, input, dt, env) {
  const res = { impact: 0, bumped: false, dashed: false };
  const stunned = (ship.stun ?? 0) > 0;
  if (stunned) ship.stun = Math.max(0, ship.stun - dt);
  ship.dashCd = Math.max(0, (ship.dashCd ?? 0) - dt);

  const mx = input.mx;
  const my = input.my;
  const mlen = Math.hypot(mx, my);

  // Orientación: el stick derecho manda; sin él, el morro sigue al movimiento.
  if (input.aim !== null && !stunned) {
    ship.angle = input.aim;
  } else if (mlen > 0.25 && !stunned) {
    const want = Math.atan2(my, mx);
    ship.angle += clamp(angleDelta(ship.angle, want), -12 * dt, 12 * dt);
  }
  if (ship.angle > Math.PI) ship.angle -= TAU;
  if (ship.angle < -Math.PI) ship.angle += TAU;

  if (input.dash && !stunned && ship.dashCd <= 0 && (ship.dashT ?? 0) <= 0) {
    let dx = mx;
    let dy = my;
    if (mlen < 0.2) { dx = Math.cos(ship.angle); dy = Math.sin(ship.angle); }
    const l = Math.hypot(dx, dy) || 1;
    ship.dashX = dx / l;
    ship.dashY = dy / l;
    ship.dashT = DASH.time;
    ship.dashCd = DASH.cooldown;
    ship.knockT = 0;
    res.dashed = true;
  }

  const speedMul = ship.speedMul ?? 1;
  if ((ship.dashT ?? 0) > 0) {
    ship.vx = ship.dashX * DASH.speed;
    ship.vy = ship.dashY * DASH.speed;
    ship.dashT = Math.max(0, ship.dashT - dt);
  } else {
    const knocked = (ship.knockT ?? 0) > 0;
    const tx = stunned ? 0 : mx * SHIP.maxSpeed * speedMul;
    const ty = stunned ? 0 : my * SHIP.maxSpeed * speedMul;
    const accel = (knocked || stunned ? SHIP.knockAccel : SHIP.accel) * dt;
    let dvx = tx - ship.vx;
    let dvy = ty - ship.vy;
    const dl = Math.hypot(dvx, dvy);
    if (knocked) {
      // En vuelo solo puedes corregir un poco; la inercia del golpe domina.
      const f = Math.exp(-SHIP.knockFriction * dt);
      ship.vx *= f;
      ship.vy *= f;
      dvx = tx * 0.25;
      dvy = ty * 0.25;
      const l2 = Math.hypot(dvx, dvy);
      if (l2 > accel) { dvx *= accel / l2; dvy *= accel / l2; }
      ship.vx += dvx;
      ship.vy += dvy;
      ship.knockT = Math.max(0, ship.knockT - dt);
    } else {
      if (dl > accel) { dvx *= accel / dl; dvy *= accel / dl; }
      ship.vx += dvx;
      ship.vy += dvy;
    }
  }

  const pull = wellPull(env, ship.x, ship.y);
  ship.vx += pull.ax * dt;
  ship.vy += pull.ay * dt;

  ship.x += ship.vx * dt;
  ship.y += ship.vy * dt;
  res.impact = collideSolids(ship, SHIP.radius, env, SHIP.wallBounce);
  res.bumped = collideBumpers(ship, SHIP.radius, env);
  if (res.bumped) ship.knockT = Math.max(ship.knockT ?? 0, 0.3);
  return res;
}

/** Avanza una bala. Devuelve false si muere contra un muro. */
export function stepBullet(b, dt, env) {
  const pull = wellPull(env, b.x, b.y, 0.45);
  b.vx += pull.ax * dt;
  b.vy += pull.ay * dt;
  b.x += b.vx * dt;
  b.y += b.vy * dt;
  b.life -= dt;
  if (b.life <= 0) return false;
  const r = b.r ?? 4;
  const before = { vx: b.vx, vy: b.vy };
  const impact = collideSolids(b, r, env, 1);
  if (impact > 0) {
    if ((b.bounces ?? 0) > 0) {
      b.bounces -= 1;
    } else {
      b.vx = before.vx;
      b.vy = before.vy;
      return false;
    }
  }
  // Los pilares desvían las balas (sin empujón extra).
  for (const p of env.bumpers) {
    const dx = b.x - p.x;
    const dy = b.y - p.y;
    const d = Math.hypot(dx, dy);
    if (d < p.r + r && d > 1e-6) {
      const nx = dx / d;
      const ny = dy / d;
      b.x = p.x + nx * (p.r + r);
      b.y = p.y + ny * (p.r + r);
      const vn = b.vx * nx + b.vy * ny;
      if (vn < 0) { b.vx -= 2 * vn * nx; b.vy -= 2 * vn * ny; }
    }
  }
  return true;
}

/** ¿El segmento AB atraviesa un rectángulo? (Liang–Barsky) */
export function segmentHitsRect(ax, ay, bx, by, r, pad = 0) {
  const minX = r.x - r.w / 2 - pad;
  const maxX = r.x + r.w / 2 + pad;
  const minY = r.y - r.h / 2 - pad;
  const maxY = r.y + r.h / 2 + pad;
  let t0 = 0;
  let t1 = 1;
  const dx = bx - ax;
  const dy = by - ay;
  const p = [-dx, dx, -dy, dy];
  const q = [ax - minX, maxX - ax, ay - minY, maxY - ay];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      if (q[i] < 0) return false;
    } else {
      const t = q[i] / p[i];
      if (p[i] < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
    }
  }
  return true;
}

/** Distancia de un punto a un segmento y parámetro t. */
export function pointSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy || 1;
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / len2, 0, 1);
  const cx = ax + dx * t;
  const cy = ay + dy * t;
  return { d: Math.hypot(px - cx, py - cy), t };
}

/** Línea de visión libre de muros y pilares. */
export function lineOfSight(ax, ay, bx, by, env, pad = 0) {
  for (const w of env.walls) if (segmentHitsRect(ax, ay, bx, by, w, pad)) return false;
  for (const p of env.bumpers) if (pointSegment(p.x, p.y, ax, ay, bx, by).d < p.r + pad) return false;
  return true;
}

/** Recorta un rayo (láser) contra bordes y muros. Devuelve la longitud útil. */
export function rayLength(x, y, angle, max, env) {
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  let lo = 0;
  let hi = max;
  // Bordes
  if (dx > 0) hi = Math.min(hi, (env.w - x) / dx);
  if (dx < 0) hi = Math.min(hi, -x / dx);
  if (dy > 0) hi = Math.min(hi, (env.h - y) / dy);
  if (dy < 0) hi = Math.min(hi, -y / dy);
  // Muros y pilares: búsqueda binaria simple sobre el segmento.
  const blocked = (len) => !lineOfSight(x, y, x + dx * len, y + dy * len, env);
  if (!blocked(hi)) return Math.max(0, hi);
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    if (blocked(mid)) hi = mid; else lo = mid;
  }
  return lo;
}

/** PRNG determinista. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function rnd() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function rockShape(seed, points = 11) {
  const rnd = mulberry32(seed >>> 0);
  const out = [];
  for (let i = 0; i < points; i++) out.push(0.74 + rnd() * 0.42);
  return out;
}
