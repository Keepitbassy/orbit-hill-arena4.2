import { BULLET, DT, HILL, PILOT_COLORS, SHIP } from '../../shared/constants.js';
import { getMap, makeEnv } from '../../shared/maps.js';
import { neutralInput, sanitizeInput, stepBullet, stepShip } from '../../shared/physics.js';

const map = getMap('orbita');
const env = makeEnv(map);
const route = [
  { x: 376, y: 524, r: 54 },
  { x: 565, y: 315, r: 54 },
  { x: 780, y: 420, r: 54 },
];
const dashGate = { x: 990, y: 520, r: 43 };
const captureZone = { x: 760, y: 225, r: HILL.radius };
const captureTime = 3;
const near = (a, b, radius = b.r) => Math.hypot(a.x - b.x, a.y - b.y) <= radius;

export class FlightTraining {
  constructor(model) {
    this.model = model;
    this.ship = { x: 218, y: 520, vx: 0, vy: 0, angle: 0, dashT: 0, dashCd: 0 };
    this.stage = 'move';
    this.elapsed = 0;
    this.routeIndex = 0;
    this.fireCd = 0;
    this.bullets = [];
    this.targets = [];
    this.capture = 0;
  }

  get complete() { return this.stage === 'done'; }

  step(raw = neutralInput()) {
    if (this.complete) return [];
    const input = sanitizeInput(raw);
    if (this.elapsed === 0 && Math.hypot(input.mx, input.my) < 0.15 && !input.dash && !input.fire) return [];
    this.elapsed += DT;
    const ship = this.ship;
    const wasDashing = ship.dashT > 0;
    const { dashed } = stepShip(ship, input, DT, env);
    const events = [];
    if (dashed) events.push({ type: 'dash', x: ship.x, y: ship.y });

    this.fireCd = Math.max(0, this.fireCd - DT);
    if (input.fire && this.fireCd <= 0 && ship.dashT <= 0 && this.bullets.length < BULLET.maxLive) {
      const dx = Math.cos(ship.angle);
      const dy = Math.sin(ship.angle);
      this.bullets.push({
        x: ship.x + dx * (SHIP.radius + 6), y: ship.y + dy * (SHIP.radius + 6),
        vx: dx * BULLET.speed + ship.vx * BULLET.inherited,
        vy: dy * BULLET.speed + ship.vy * BULLET.inherited,
        r: BULLET.radius, life: BULLET.life, color: PILOT_COLORS[0],
      });
      this.fireCd = BULLET.cooldown;
      events.push({ type: 'shoot' });
    }

    for (const target of this.targets) {
      if (target.moving) target.y = target.baseY + Math.sin(this.elapsed * 1.6) * 72;
    }
    this.bullets = this.bullets.filter((bullet) => {
      if (!stepBullet(bullet, DT, env)) return false;
      const hit = this.targets.find((t) => t.hp > 0 && near(bullet, t, t.r + BULLET.radius));
      if (!hit) return true;
      hit.hp -= 1;
      events.push({ type: hit.hp > 0 ? 'hit' : 'break', x: hit.x, y: hit.y });
      return false;
    });
    this.targets = this.targets.filter((t) => t.hp > 0);

    if (this.stage === 'move' && near(ship, route[this.routeIndex])) {
      events.push({ type: 'checkpoint', ...route[this.routeIndex] });
      this.routeIndex += 1;
      if (this.routeIndex === route.length) {
        this.stage = 'shoot';
        this.targets = [
          { x: 920, y: 260, r: 30, hp: 2, max: 2 },
          { x: 1050, y: 415, baseY: 415, moving: true, r: 30, hp: 3, max: 3 },
        ];
      }
    } else if (this.stage === 'shoot' && this.targets.length === 0) {
      this.stage = 'dash';
    } else if (this.stage === 'dash' && (dashed || wasDashing) && near(ship, dashGate)) {
      this.stage = 'capture';
      events.push({ type: 'checkpoint', ...dashGate });
    } else if (this.stage === 'capture') {
      this.capture = near(ship, captureZone) ? Math.min(captureTime, this.capture + DT) : 0;
      if (this.capture + 1e-9 >= captureTime) {
        this.stage = 'done';
        events.push({ type: 'complete', ...captureZone });
      }
    }
    return events;
  }

  objective() {
    switch (this.stage) {
      case 'move': return { title: 'Cruza las balizas', detail: `${this.routeIndex} de ${route.length}`, progress: this.routeIndex / route.length };
      case 'shoot': return { title: 'Derriba los drones', detail: `${2 - this.targets.length} de 2`, progress: (2 - this.targets.length) / 2 };
      case 'dash': return { title: 'Cruza el portal con una esquiva', detail: '', progress: null };
      case 'capture': return { title: 'Mantén la zona', detail: `${Math.max(0, captureTime - this.capture).toFixed(1)} s`, progress: this.capture / captureTime };
      default: return { title: 'Entrenamiento completo', detail: '', progress: 1 };
    }
  }

  view(time) {
    const color = PILOT_COLORS[0];
    const gate = this.stage === 'move' ? route[this.routeIndex] : this.stage === 'dash' ? dashGate : null;
    const hill = this.stage === 'capture' ? { ...captureZone, o: '0', c: false, t: 0, p: this.capture / captureTime } : null;
    return {
      map: map.id, layout: 0, layoutT: 0, mode: 'training', time, localCount: 1,
      ships: [{ ...this.ship, slot: 0, name: 'TÚ', model: this.model, color, alive: true, isLocal: true }],
      bullets: this.bullets, rocks: [], caps: [], hill, sideColor: () => color,
      training: { gate, dash: this.stage === 'dash', targets: this.targets },
    };
  }
}
