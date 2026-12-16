// Orbit Hill · Arena 4 — dibujo de la arena (Canvas 2D).
// Las arenas de pelea son pequeñas y se ven enteras. El mapa grande del modo
// Relax (Cosmos) usa una cámara que sigue a tus naves, con fondo en capas
// (parallax) y minimapa. Las anotaciones de estudio van arriba, en pantalla.

import { ARENA, CAPSULES, DASH, HILL, KNOCKOUT, SHIP, BOMB, LASER } from '/shared/constants.js';
import { activeWalls, getMap } from '/shared/maps.js';
import { angleDelta, rockShape, TAU } from '/shared/physics.js';
import { drawHullThruster, drawShipHull, drawWreckHull } from './ship-models.js';
import { isDownbeat, measureAt, measureStart } from '/shared/study.js';

// Tamaño del mundo que se está dibujando (cambia con el mapa).
let W = ARENA.w;
let H = ARENA.h;
const MAP_LIGHT = {
  orbita: '#a4c686', rebote: '#d193d7', vortice: '#a99bff', deriva: '#e1b776', encoge: '#f38775',
};

/** Color con transparencia (acepta #rrggbb o hsl(...)). */
function colorA(c, a) {
  if (c.startsWith('hsl(')) return c.replace('hsl(', 'hsla(').replace(')', `, ${Math.max(0, Math.min(1, a))})`);
  return hexA(c, Math.max(0, Math.min(1, a)));
}

const PCS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
function midiOf(name) {
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(name ?? '');
  if (!m) return null;
  return (Number(m[3]) + 1) * 12 + PCS[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
}
function noteColorOf(name) {
  const m = /^([A-G])([#b]?)/.exec(name ?? '');
  if (!m) return '#3ff2ff';
  const pc = (PCS[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + 12) % 12;
  return `hsl(${((pc * 7) % 12) * 30}, 95%, 62%)`;
}
function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function hexA(hex, a) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.scale = 1;
    this.ox = 0;
    this.oy = 0;
    this.dpr = 1;
    this.staticKey = '';
    this.staticCanvas = document.createElement('canvas');
    this.particles = [];
    this.beams = [];
    this.rings = [];
    this.texts = [];
    this.trails = new Map();
    this.shakeT = 0;
    this.shakeAmp = 0;
    this.bumpFlash = new Map();
    this.insets = { top: 0, bottom: 0, left: 0, right: 0 };
    this.turn = 0;
    this.motion = matchMedia('(prefers-reduced-motion: reduce)');
    this.floor = new Image();
    this.floor.onload = () => { this.staticKey = ''; };
    this.floor.src = '/assets/piso-orbital.webp';
  }

  /** Rectángulo (en píxeles de pantalla) del panel de estudio, o null. */
  setPanel(panel) {
    this.panel = panel;
  }

  /** 'cae' = pista vertical estilo Guitar Hero dentro de la arena; 'panel' = panel arriba. */
  setStudyStyle(style) {
    this.studyStyle = style;
  }

  setInsets(insets, portrait = false) {
    const turn = portrait ? Math.PI / 2 : 0;
    if (this.turn === turn && Object.keys(insets).every((key) => insets[key] === this.insets[key]) && this.area) return;
    this.insets = { ...this.insets, ...insets };
    this.turn = turn;
    this.resize();
  }

  resize() {
    const cw = window.innerWidth;
    const ch = window.innerHeight;
    this.dpr = Math.min(2, window.devicePixelRatio || 1, Math.sqrt(4000000 / Math.max(1, cw * ch)));
    this.dpr = Math.max(1, this.dpr);
    const width = Math.round(cw * this.dpr);
    const height = Math.round(ch * this.dpr);
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    const { top, bottom, left, right } = this.insets;
    this.area = { x: left + 6, y: top + 6, w: cw - left - right - 12, h: ch - top - bottom - 12 };
    this.fitFixed();
  }

  /** Encaja el mundo entero en el área (arenas de pelea). */
  fitFixed() {
    const a = this.area;
    const width = this.turn ? H : W;
    const height = this.turn ? W : H;
    this.scale = Math.max(0.1, Math.min(a.w / width, a.h / height));
    this.ox = a.x + (a.w - width * this.scale) / 2 + (this.turn ? width * this.scale : 0);
    this.oy = a.y + (a.h - height * this.scale) / 2;
    this.fixedFor = `${W}x${H}`;
    this.setShipVisual();
    this.staticKey = '';
  }

  setShipVisual() {
    // En pantallas chicas las naves se dibujan algo más grandes para leerse.
    this.shipVisual = SHIP.radius * Math.max(1.2, 1.2 * (0.8 / this.scale) ** 0.55);
  }

  /**
   * Cámara que sigue a tus naves por el mapa grande. Si hay varios pilotos en
   * esta pantalla, se aleja para que quepan todos.
   */
  applyCamera(cam, dt) {
    const a = this.area;
    const base = Math.min(a.w / 1400, a.h / 880);
    const need = Math.min(a.w / (cam.spanX + 700), a.h / (cam.spanY + 520));
    const whole = Math.min(a.w / W, a.h / H);
    const target = Math.max(whole, Math.min(base, need));
    const k = this.cam ? 1 - Math.exp(-5 * dt) : 1;
    this.cam ??= { x: cam.x, y: cam.y, s: target };
    this.cam.s += (target - this.cam.s) * k;
    this.cam.x += (cam.x - this.cam.x) * k;
    this.cam.y += (cam.y - this.cam.y) * k;
    const s = this.cam.s;
    const halfW = a.w / s / 2;
    const halfH = a.h / s / 2;
    const cx = halfW * 2 >= W ? W / 2 : Math.max(halfW, Math.min(W - halfW, this.cam.x));
    const cy = halfH * 2 >= H ? H / 2 : Math.max(halfH, Math.min(H - halfH, this.cam.y));
    this.scale = s;
    this.ox = a.x + a.w / 2 - cx * s;
    this.oy = a.y + a.h / 2 - cy * s;
    this.camView = { x: cx - halfW, y: cy - halfH, w: halfW * 2, h: halfH * 2 };
    this.setShipVisual();
  }

  /** Fondo del espacio con tres capas de estrellas que se mueven a distinta velocidad. */
  drawSpaceBackground(ctx, m) {
    const cw = window.innerWidth;
    const ch = window.innerHeight;
    const bg = ctx.createLinearGradient(0, 0, 0, ch);
    bg.addColorStop(0, '#070b1f');
    bg.addColorStop(1, '#02030a');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, cw, ch);
    if (!this.stars) {
      let seed = 11;
      const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      this.stars = [0.15, 0.35, 0.6].map((f, li) => ({
        f,
        size: 1 + li * 0.7,
        alpha: 0.35 + li * 0.2,
        pts: Array.from({ length: 150 - li * 35 }, () => [rnd() * 1024, rnd() * 1024]),
      }));
      this.nebulas = Array.from({ length: 5 }, () => [rnd() * 2048, rnd() * 2048, 260 + rnd() * 380]);
    }
    const camX = (this.camView?.x ?? 0) * this.scale;
    const camY = (this.camView?.y ?? 0) * this.scale;
    // Nebulosas teñidas con el color de la sección
    const tint = m?.sectionColor ?? '#3f6bff';
    for (const [nx, ny, r] of this.nebulas) {
      const x = ((nx - camX * 0.08) % 2048 + 2048) % 2048 - 400;
      const y = ((ny - camY * 0.08) % 2048 + 2048) % 2048 - 400;
      const g = ctx.createRadialGradient(x, y, 10, x, y, r);
      g.addColorStop(0, colorA(tint, 0.09 + 0.05 * (m?.beatPulse ?? 0)));
      g.addColorStop(1, colorA(tint, 0));
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    for (const layer of this.stars) {
      const offX = ((-camX * layer.f) % 1024 + 1024) % 1024;
      const offY = ((-camY * layer.f) % 1024 + 1024) % 1024;
      ctx.fillStyle = `rgba(190, 215, 255, ${layer.alpha})`;
      for (let tx = -1024; tx < cw + 1024; tx += 1024) {
        for (let ty = -1024; ty < ch + 1024; ty += 1024) {
          const bx = tx + offX;
          const by = ty + offY;
          if (bx > cw || by > ch || bx + 1024 < 0 || by + 1024 < 0) continue;
          for (const [px, py] of layer.pts) ctx.fillRect(bx + px, by + py, layer.size, layer.size);
        }
      }
    }
  }

  /** Piso, rejilla, borde y muros del mapa grande (se dibujan cada cuadro). */
  drawWorldBase(ctx, map, layout) {
    ctx.fillStyle = 'rgba(6, 10, 28, 0.55)';
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(90, 140, 255, 0.07)';
    ctx.lineWidth = 1 / this.scale;
    ctx.beginPath();
    for (let x = 80; x < W; x += 80) { ctx.moveTo(x, 0); ctx.lineTo(x, H); }
    for (let y = 80; y < H; y += 80) { ctx.moveTo(0, y); ctx.lineTo(W, y); }
    ctx.stroke();
    ctx.save();
    ctx.shadowColor = '#3ff2ff';
    ctx.shadowBlur = 18;
    ctx.strokeStyle = '#3ff2ff';
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, W - 4, H - 4);
    ctx.restore();
    for (const wall of activeWalls(map, layout)) drawWall(ctx, wall, 1);
  }

  /** Minimapa del mapa grande: rocas, naves y lo que ve la cámara. */
  drawMinimap(ctx, view) {
    const a = this.area;
    const compact = window.innerHeight <= 520;
    const mw = compact ? 118 : 210;
    const mh = mw * (H / W);
    const x0 = a.x + 8;
    const y0 = a.y + a.h - mh - 8;
    const k = mw / W;
    ctx.save();
    ctx.fillStyle = 'rgba(3, 6, 16, 0.72)';
    ctx.fillRect(x0, y0, mw, mh);
    ctx.strokeStyle = 'rgba(63, 242, 255, 0.55)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x0 + 0.5, y0 + 0.5, mw - 1, mh - 1);
    ctx.fillStyle = 'rgba(169, 188, 232, 0.6)';
    for (const r of view.rocks) ctx.fillRect(x0 + r.x * k - 1.5, y0 + r.y * k - 1.5, 3, 3);
    const map = getMap(view.map);
    ctx.fillStyle = 'rgba(255, 92, 214, 0.7)';
    for (const b of map.bumpers) ctx.fillRect(x0 + b.x * k - 2, y0 + b.y * k - 2, 4, 4);
    for (const c of view.caps) {
      ctx.fillStyle = CAPSULES[c.kind]?.color ?? '#fff';
      ctx.fillRect(x0 + c.x * k - 2, y0 + c.y * k - 2, 4, 4);
    }
    for (const sh of view.ships) {
      if (!sh.alive) continue;
      ctx.fillStyle = sh.color;
      ctx.beginPath();
      ctx.arc(x0 + sh.x * k, y0 + sh.y * k, sh.isLocal ? 4 : 3, 0, TAU);
      ctx.fill();
    }
    if (this.camView) {
      ctx.strokeStyle = 'rgba(255,255,255,0.6)';
      ctx.strokeRect(x0 + Math.max(0, this.camView.x) * k, y0 + Math.max(0, this.camView.y) * k, Math.min(W, this.camView.w) * k, Math.min(H, this.camView.h) * k);
    }
    ctx.restore();
  }

  toScreen(x, y) {
    if (this.turn) return { x: this.ox - y * this.scale, y: this.oy + x * this.scale };
    return { x: this.ox + x * this.scale, y: this.oy + y * this.scale };
  }

  worldInput(input) {
    if (!this.turn) return input;
    return { ...input, mx: input.my, my: -input.mx, aim: input.aim === null ? null : angleDelta(this.turn, input.aim) };
  }

  // ───────────────────────────────────────────── efectos
  shake(amount) {
    if (this.motion.matches) return;
    this.shakeAmp = Math.max(this.shakeAmp, amount);
    this.shakeT = 0.3;
  }

  burst(x, y, color, n = 18, speed = 260, life = 0.6) {
    if (this.motion.matches) n = Math.ceil(n * 0.35);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * TAU;
      const s = speed * (0.3 + Math.random() * 0.9);
      this.particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: life * (0.5 + Math.random() * 0.7), max: life, color, size: 1.5 + Math.random() * 2.5 });
    }
    if (this.particles.length > 700) this.particles.splice(0, this.particles.length - 700);
  }

  ring(x, y, color, radius = 60, life = 0.45, width = 3) {
    this.rings.push({ x, y, color, radius, life, max: life, width });
  }

  beam(x, y, a, l, color) {
    this.beams.push({ x, y, a, l, color, life: 0.28, max: 0.28 });
  }

  floatText(x, y, text, color) {
    this.texts.push({ x, y, text, color, life: 1, max: 1 });
  }

  bump(index) {
    this.bumpFlash.set(index, 0.3);
  }

  clearEffects() {
    this.particles.length = this.rings.length = this.beams.length = this.texts.length = 0;
    this.trails.clear();
    this.bumpFlash.clear();
    this.shakeT = this.shakeAmp = 0;
  }

  // ───────────────────────────────────────────── capa estática
  buildStatic(mapId, layout) {
    const key = `${mapId}|${layout}|${this.canvas.width}x${this.canvas.height}`;
    if (key === this.staticKey) return;
    this.staticKey = key;
    const c = this.staticCanvas;
    c.width = this.canvas.width;
    c.height = this.canvas.height;
    const g = c.getContext('2d');
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const bg = g.createRadialGradient(window.innerWidth / 2, window.innerHeight / 2, 50, window.innerWidth / 2, window.innerHeight / 2, Math.max(window.innerWidth, window.innerHeight));
    bg.addColorStop(0, '#202e27');
    bg.addColorStop(1, '#080c0b');
    g.fillStyle = bg;
    g.fillRect(0, 0, window.innerWidth, window.innerHeight);
    g.translate(this.ox, this.oy);
    g.rotate(this.turn);
    g.scale(this.scale, this.scale);
    const light = MAP_LIGHT[mapId] ?? '#a4c686';
    g.fillStyle = '#151f1a';
    g.fillRect(0, 0, W, H);
    if (this.floor.naturalWidth) g.drawImage(this.floor, 0, 0, W, H);
    const pool = g.createRadialGradient(W / 2, H / 2, 60, W / 2, H / 2, Math.max(W, H) * 0.61);
    pool.addColorStop(0, hexA(light, 0.105));
    pool.addColorStop(0.7, hexA(light, 0.035));
    pool.addColorStop(1, '#00000065');
    g.fillStyle = pool;
    g.fillRect(0, 0, W, H);

    // El borde iluminado coincide con el límite físico de la arena.
    g.save();
    g.shadowColor = light;
    g.shadowBlur = 12;
    g.strokeStyle = hexA(light, 0.7);
    g.lineWidth = 2 / this.scale;
    g.strokeRect(0, 0, W, H);
    g.lineWidth = 5 / this.scale;
    for (const [x, y, dx, dy] of [[0, 0, 1, 1], [W, 0, -1, 1], [0, H, 1, -1], [W, H, -1, -1]]) {
      g.beginPath();
      g.moveTo(x, y + dy * 35);
      g.lineTo(x, y);
      g.lineTo(x + dx * 35, y);
      g.stroke();
    }
    g.restore();
    const map = getMap(mapId);
    for (const wall of activeWalls(map, layout)) drawWall(g, wall, 1);
  }

  // ───────────────────────────────────────────── cuadro
  draw(view, dt) {
    const ctx = this.ctx;
    this.frameNo = (this.frameNo ?? 0) + 1;
    const map = getMap(view.map);
    const world = view.world ?? ARENA;
    W = world.w;
    H = world.h;
    if (view.camera) {
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.applyCamera(view.camera, dt);
      this.drawSpaceBackground(ctx, view.music);
    } else {
      this.cam = null;
      this.camView = null;
      if (this.fixedFor !== `${W}x${H}` || this.scale === undefined) this.fitFixed();
      this.buildStatic(view.map, view.layout);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(this.staticCanvas, 0, 0);
    }
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const studyOn = view.music && view.annot;
    if (studyOn) this.drawWatermark(ctx, view.music);
    // Estilo «fondo»: pista gigante detrás de todo lo que pasa en la arena
    if (studyOn && this.studyStyle === 'fondo') {
      const a = this.area;
      const w = Math.min(a.w * 0.8, a.h * 1.5);
      this.drawFallingLane(ctx, view.music, dt, { x: a.x + (a.w - w) / 2, y: a.y + 60, w, h: a.h - 66 }, a.h < 460 ? 0.8 : 1.15, 0.55);
    }
    let sx = 0;
    let sy = 0;
    if (this.shakeT > 0) {
      this.shakeT -= dt;
      const k = this.shakeAmp * (this.shakeT / 0.3);
      sx = (Math.random() * 2 - 1) * k;
      sy = (Math.random() * 2 - 1) * k;
      if (this.shakeT <= 0) this.shakeAmp = 0;
    }
    ctx.translate(this.ox + sx, this.oy + sy);
    ctx.rotate(this.turn);
    ctx.scale(this.scale, this.scale);
    const animate = !this.motion.matches;
    const t = animate ? view.time : 0;
    if (view.camera) this.drawWorldBase(ctx, map, view.layout);

    // Aviso de cambio de muros (Campo a la deriva)
    if (map.shift && view.layoutT > map.shift.every - map.shift.warn) {
      const blink = 0.35 + 0.35 * Math.sin(t * 18);
      ctx.save();
      ctx.setLineDash([10, 8]);
      ctx.strokeStyle = `rgba(255, 210, 90, ${blink})`;
      ctx.lineWidth = 2.5;
      for (const w of activeWalls(map, view.layout + 1)) ctx.strokeRect(w.x - w.w / 2, w.y - w.h / 2, w.w, w.h);
      ctx.restore();
    }

    // Pozo gravitatorio
    if (map.well) drawWell(ctx, map.well, t);

    // Pilares de rebote
    map.bumpers.forEach((b, i) => {
      const flash = this.bumpFlash.get(i) ?? 0;
      if (flash > 0) this.bumpFlash.set(i, flash - dt);
      drawBumper(ctx, b, t, flash > 0 ? flash / 0.3 : 0);
    });

    // Música: piso que respira con el bajo y anotaciones de fondo
    if (view.music) this.drawMusicFloor(ctx, view.music);

    // Colina
    if (view.hill) drawHill(ctx, view.hill, t, view.sideColor, this.scale, this.turn);
    if (view.training) drawTrainingMarkers(ctx, view.training, view.ships[0], t, this.scale, this.turn);

    // Rocas (los cazadores del modo Ritmo brillan en rojo)
    for (const r of view.rocks) {
      if (r.hunter) {
        ctx.save();
        ctx.shadowColor = '#ff5a6e';
        ctx.shadowBlur = 18;
        ctx.strokeStyle = `rgba(255, 90, 110, ${0.5 + 0.3 * Math.sin(t * 8)})`;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(r.x, r.y, r.r + 8, 0, TAU);
        ctx.stroke();
        ctx.restore();
      }
      drawRock(ctx, r);
    }

    // Jefe
    if (view.boss) drawBoss(ctx, view.boss, t, view.music);

    // Cápsulas
    for (const c of view.caps) drawCapsule(ctx, c, t, this.turn, animate);

    // Láser del golpe (modo Ritmo, contra el jefe)
    for (const s of view.ships) if (s.lz && s.alive) drawGolpeLaser(ctx, s, t, view.music);

    // Estelas de esquiva y naves
    for (const s of view.ships) this.drawShip(ctx, s, view, t, dt);

    // Estilo «órbita»: las notas llegan volando hacia tu nave
    if (studyOn && this.studyStyle === 'orbita') {
      const me = view.ships.find((sh) => sh.isLocal && sh.slot === view.musicSlot && sh.alive)
        ?? view.ships.find((sh) => sh.isLocal && sh.alive);
      if (me) this.drawOrbitNotes(ctx, view.music, me, dt);
    }

    // Balas
    for (const b of view.bullets) drawBullet(ctx, b, this.scale);

    // Láseres
    this.beams = this.beams.filter((bm) => (bm.life -= dt) > 0);
    for (const bm of this.beams) {
      const k = bm.life / bm.max;
      ctx.save();
      ctx.translate(bm.x, bm.y);
      ctx.rotate(bm.a);
      ctx.shadowColor = bm.color;
      ctx.shadowBlur = 20;
      ctx.fillStyle = hexA(bm.color, 0.85 * k);
      ctx.fillRect(0, -LASER.width / 2 * k, bm.l, LASER.width * k);
      ctx.fillStyle = `rgba(255,255,255,${0.9 * k})`;
      ctx.fillRect(0, -1.5 * k, bm.l, 3 * k);
      ctx.restore();
    }


    // Zona segura
    if (view.zone) drawZone(ctx, view.zone, t);

    // Partículas
    this.particles = this.particles.filter((p) => (p.life -= dt) > 0);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const p of this.particles) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 1 - 2.2 * dt;
      p.vy *= 1 - 2.2 * dt;
      ctx.fillStyle = hexA(p.color, Math.max(0, p.life / p.max));
      ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
    }
    ctx.restore();
    this.rings = this.rings.filter((r) => (r.life -= dt) > 0);
    for (const r of this.rings) {
      const k = 1 - r.life / r.max;
      ctx.strokeStyle = hexA(r.color, 1 - k);
      ctx.lineWidth = r.width * (1 - k) + 0.5;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.radius * (0.3 + 0.7 * k), 0, TAU);
      ctx.stroke();
    }
    if (view.music) this.drawMusicOverlay(ctx, view.music);
    this.texts = this.texts.filter((x) => (x.life -= dt) > 0);
    ctx.textAlign = 'center';
    for (const x of this.texts) {
      ctx.save();
      ctx.translate(x.x, x.y);
      ctx.rotate(-this.turn);
      ctx.font = `800 ${18}px "Chakra Petch", system-ui, sans-serif`;
      ctx.fillStyle = hexA(x.color, Math.min(1, x.life * 2));
      ctx.fillText(x.text, 0, -(1 - x.life / x.max) * 40);
      ctx.restore();
    }
    // Capa de pantalla: minimapa y panel de estudio (arriba)
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    if (view.camera) this.drawMinimap(ctx, view);
    if (view.music && view.annot) {
      if (this.studyStyle === 'cae') this.drawFallingStudy(ctx, view.music, dt, !!view.camera, true);
      else if (this.studyStyle === 'fondo' || this.studyStyle === 'orbita') this.drawFallingStudy(ctx, view.music, dt, !!view.camera, false);
      else if (this.panel) this.drawStudyPanel(ctx, view.music, dt);
    }
  }

  /**
   * Estudio dentro de la arena, estilo Guitar Hero:
   *  - pista en perspectiva a la derecha: las notas bajan hacia la línea de toque
   *    (izquierda = grave, derecha = agudo; largo = duración); golpes = barras.
   *  - arriba a la izquierda: sección, progresión y posición.
   *  - arriba al centro: acorde → siguiente (en N tiempos).
   *  - arriba de la pista: próximo aviso con cuenta regresiva.
   *  - abajo al centro: letra (y la siguiente línea).
   */
  drawFallingStudy(ctx, m, dt, minimap, withLane = true) {
    const a = this.area;
    const small = a.h < 460 || a.w < 700;
    const f = small ? 0.72 : 1;
    const font = (w, px, fam = '"Chakra Petch", system-ui, sans-serif') => `${w} ${Math.round(px * f)}px ${fam}`;
    ctx.save();
    ctx.textBaseline = 'middle';
    const shadowText = (txt, x, y, maxW) => {
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.9)';
      ctx.shadowBlur = 8;
      ctx.fillText(txt, x, y, maxW);
      ctx.restore();
    };

    // ── Pista (rectángulo en pantalla)
    const hw = Math.round(Math.min(small ? 210 : 320, a.w * (small ? 0.3 : 0.26)));
    const lane = withLane
      ? { x: a.x + a.w - hw - 8, y: a.y + (small ? 34 : 54), w: hw, h: a.h - (small ? 40 : 62) }
      : { x: a.x + a.w - 8, y: a.y, w: 0, h: 0 };
    const leftW = lane.x - a.x - 16;

    // ── 1) Sección (arriba a la izquierda)
    const sec = m.section;
    let y = a.y + 14 * f;
    ctx.textAlign = 'left';
    if (sec) {
      ctx.fillStyle = m.sectionColor;
      ctx.fillRect(a.x + 8, a.y + 4, 4 * f, 34 * f);
      ctx.font = font(800, 18);
      ctx.fillStyle = '#fff';
      shadowText(sec.label, a.x + 18, y, leftW * 0.42);
      ctx.font = font(700, 13);
      ctx.fillStyle = '#ffc23d';
      shadowText(`${sec.prog ?? ''}`, a.x + 18, y + 19 * f, leftW * 0.42);
      ctx.font = font(600, 12);
      ctx.fillStyle = 'rgba(200,210,240,0.75)';
      shadowText(m.posLabel, a.x + 18, y + 36 * f, leftW * 0.45);
    }

    // ── Tu bajo: lo que suena ahora
    const B = this.bassInfo;
    if (B) {
      const by = y + 58 * f;
      ctx.textAlign = 'left';
      const k = Math.max(0, Math.min(1, (B.level + 70) / 60));
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(a.x + 18, by + 12 * f, 90 * f, 4);
      ctx.fillStyle = B.sounding ? '#d4ff3a' : '#3ff2ff';
      ctx.fillRect(a.x + 18, by + 12 * f, 90 * f * k, 4);
      ctx.font = font(800, 15);
      ctx.fillStyle = B.sounding ? '#d4ff3a' : 'rgba(200,210,240,0.7)';
      shadowText(`🎸 ${B.tuner ? B.tuner.name.replace(/-?\d+$/, '') : '—'}`, a.x + 18, by);
    }

    // ── 2) Acorde → siguiente (arriba al centro de la zona libre)
    ctx.font = font(800, 18);
    const secW = sec ? Math.min(leftW * 0.42, Math.max(ctx.measureText(sec.label).width, (ctx.font = font(700, 13), ctx.measureText(sec.prog ?? '').width))) : 0;
    ctx.textAlign = 'left';
    ctx.font = font(800, 42 * (1 + 0.05 * m.beatPulse));
    ctx.fillStyle = '#fff';
    const chordX = Math.max(a.x + 18 + secW + 24 * f, a.x + leftW * 0.38);
    shadowText(m.chord || '—', chordX, y + 10 * f);
    const cx = chordX + ctx.measureText(m.chord || '—').width;
    if (m.nextChord) {
      const left = m.beatsToChord !== null ? Math.ceil(m.beatsToChord - 0.01) : '';
      ctx.textAlign = 'left';
      ctx.font = font(700, 16);
      ctx.fillStyle = 'rgba(210,220,245,0.9)';
      shadowText(`→ ${m.nextChord}`, cx + 10, y + 2 * f);
      ctx.font = font(700, 13);
      ctx.fillStyle = '#ffc23d';
      shadowText(`en ${left}`, cx + 10, y + 20 * f);
    }

    // ── 3) Letra (abajo, zona libre)
    const ly = a.y + a.h - (small ? 18 : 30);
    ctx.textAlign = 'center';
    const lx = a.x + (minimap ? 230 * f : 0) + (leftW - (minimap ? 230 * f : 0)) / 2 + 8;
    const lw = leftW - (minimap ? 230 * f : 0);
    if (m.lyric) {
      ctx.font = font(700, 22, 'Inter, system-ui, sans-serif');
      ctx.fillStyle = '#fff';
      shadowText(m.lyric, lx, ly - (m.lyricNext ? 20 * f : 0), lw);
      if (m.lyricNext) {
        ctx.font = font(500, 15, 'Inter, system-ui, sans-serif');
        ctx.fillStyle = 'rgba(200,210,240,0.55)';
        shadowText(m.lyricNext, lx, ly + 4 * f, lw);
      }
    } else if (m.lyricNext) {
      ctx.font = font(500, 17, 'Inter, system-ui, sans-serif');
      ctx.fillStyle = 'rgba(200,210,240,0.6)';
      shadowText(`… ${m.lyricNext}`, lx, ly, lw);
    }

    // ── 4) Aviso con cuenta regresiva (encima de la pista)
    const cue = m.cue;
    if (cue) {
      const color = cue.type === 'corte' ? '#ff5a6e' : cue.type === 'atencion' ? '#ff8a2a' : '#7fa6ff';
      const near = cue.left <= 8.05;
      const left = Math.ceil(cue.left - 0.01);
      ctx.textAlign = 'right';
      if (near) {
        ctx.font = font(800, 30);
        ctx.fillStyle = left <= 4 ? color : 'rgba(255,255,255,0.8)';
        const num = left > 0 ? String(left) : '¡YA!';
        shadowText(num, lane.x + lane.w, a.y + 14 * f);
        const nw = ctx.measureText(num).width;
        ctx.font = font(700, 13);
        ctx.fillStyle = color;
        shadowText(cue.text, lane.x + lane.w - nw - 8, a.y + 14 * f, Math.max(lane.w + 40, 300 * f));
      } else {
        ctx.font = font(600, 12);
        ctx.fillStyle = 'rgba(200,210,240,0.6)';
        shadowText(`Próximo: ${cue.text}`, lane.x + lane.w, a.y + 14 * f, Math.max(lane.w + 60, 320 * f));
      }
    }
    ctx.restore();

    if (withLane) this.drawFallingLane(ctx, m, dt, lane, f);
  }

  /** Avanza el destello del último toque (una vez por cuadro). */
  stepTapFx(dt) {
    if (this.tapFx && this.tapFxFrame !== this.frameNo) {
      this.tapFxFrame = this.frameNo;
      this.tapFx.life -= dt;
      if (this.tapFx.life <= 0) this.tapFx = null;
    }
    return this.tapFx;
  }

  tapFlashColor(fx) {
    return !fx ? null : fx.code >= 20 ? '#ff8a2a' : fx.code >= 10 ? (fx.code % 10 === 2 ? '#d4ff3a' : '#3ff2ff') : '#ff5a6e';
  }

  /**
   * Estilo «órbita», dentro del mundo: las notas vuelan hacia tu nave y se
   * tocan cuando tocan el anillo que la rodea. El ángulo dice la altura
   * (izquierda = grave, arriba = medio, derecha = agudo); la cola, la duración.
   * Los golpes son anillos que se cierran sobre la nave.
   */
  drawOrbitNotes(ctx, m, ship, dt) {
    const LOOK = 2.6;
    const s = 1 / Math.max(0.35, this.scale);        // compensa el zoom: mismo tamaño en pantalla
    const R0 = 62 * Math.min(1.3, s);                // anillo de toque
    const SPEED = 150 * Math.min(1.3, s);            // unidades por segundo
    const rAt = (tt) => R0 + Math.max(-0.25, tt - m.t) * SPEED;
    const { x: sx, y: sy } = ship;
    const fx = this.stepTapFx(dt);
    const flash = this.tapFlashColor(fx);
    ctx.save();
    // Rango de alturas suavizado
    const vis = m.notes.filter((n) => n.t + n.dur > m.t - 0.25 && n.t < m.t + LOOK);
    const mids = vis.map((n) => midiOf(n.n)).filter((v) => v !== null);
    const lo = mids.length ? Math.min(...mids) : 40;
    const hi = mids.length ? Math.max(...mids) : 52;
    this.orbitRange ??= { lo, hi };
    const k = 1 - Math.exp(-3 * dt);
    this.orbitRange.lo += (Math.min(lo, hi - 7) - this.orbitRange.lo) * k;
    this.orbitRange.hi += (Math.max(hi, lo + 7) - this.orbitRange.hi) * k;
    const OR = this.orbitRange;
    // Las notas llegan desde arriba; si la nave está muy arriba en pantalla, desde abajo.
    const screenY = this.oy + sy * this.scale;
    const wantDown = screenY < this.area.y + this.area.h * 0.42 ? 1 : 0;
    this.orbitFlip = (this.orbitFlip ?? wantDown) + (wantDown - (this.orbitFlip ?? wantDown)) * (1 - Math.exp(-4 * dt));
    const flipA = this.orbitFlip * Math.PI;
    const angOf = (midi) => {
      const u = Math.min(1, Math.max(0, (midi - OR.lo) / Math.max(1, OR.hi - OR.lo)));
      // de la izquierda (grave), por arriba, a la derecha (agudo); volteado: por abajo
      return this.orbitFlip > 0.5 ? Math.PI - u * Math.PI : Math.PI + u * Math.PI;
    };
    // Abanico guía (zona por donde llegan las notas)
    const far = rAt(m.t + LOOK);
    const fan = ctx.createRadialGradient(sx, sy, R0, sx, sy, far);
    fan.addColorStop(0, colorA(m.sectionColor, 0.16 + 0.1 * m.beatPulse));
    fan.addColorStop(1, colorA(m.sectionColor, 0));
    ctx.fillStyle = fan;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.arc(sx, sy, far, Math.PI - 0.12 - flipA, TAU + 0.12 - flipA);
    ctx.closePath();
    ctx.fill();
    // Tiempos: arcos que se acercan
    const g = m.grid;
    const bd = 60 / g.bpm;
    for (let kb = Math.ceil((m.t - g.t1) / bd); ; kb++) {
      const tt = g.t1 + kb * bd;
      if (tt > m.t + LOOK) break;
      const abs = kb + measureStart(g, g.first ?? 1);
      const bar = isDownbeat(g, abs);
      ctx.strokeStyle = bar ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.07)';
      ctx.lineWidth = (bar ? 2 : 1) * s;
      ctx.beginPath();
      ctx.arc(sx, sy, rAt(tt), Math.PI - 0.12 - flipA, TAU + 0.12 - flipA);
      ctx.stroke();
    }
    // Golpes: anillos completos que se cierran
    for (const h of m.hits) {
      if (h.t < m.t - 0.2 || h.t > m.t + LOOK) continue;
      const done = m.usedHits?.has(h.i);
      const color = h.type === 'corte' ? '#ff5a6e' : '#ff8a2a';
      ctx.strokeStyle = done ? 'rgba(255,255,255,0.35)' : color;
      ctx.lineWidth = 6 * s;
      ctx.shadowColor = color;
      ctx.shadowBlur = done ? 0 : 12;
      ctx.beginPath();
      ctx.arc(sx, sy, Math.max(4, rAt(h.t)), 0, TAU);
      ctx.stroke();
      ctx.shadowBlur = 0;
    }
    // Notas
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const gem = 15 * s;
    for (const n of vis) {
      const a = angOf(midiOf(n.n) ?? OR.lo);
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const r0 = rAt(n.t);
      const r1 = rAt(n.t + n.dur);
      const done = m.usedNotes?.has(n.i);
      const past = n.t < m.t - 0.12;
      const color = noteColorOf(n.n);
      if (r1 > r0 + 4) {
        ctx.strokeStyle = colorA(color, done ? 0.2 : 0.4);
        ctx.lineWidth = gem * 0.7;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(sx + ca * r0, sy + sa * r0);
        ctx.lineTo(sx + ca * r1, sy + sa * r1);
        ctx.stroke();
      }
      if (r0 < R0 - 20 && done) continue;
      const px = sx + ca * Math.max(r0, R0 * 0.6);
      const py = sy + sa * Math.max(r0, R0 * 0.6);
      ctx.globalAlpha = done ? 0.4 : past ? 0.45 : 1;
      ctx.fillStyle = color;
      ctx.shadowColor = color;
      ctx.shadowBlur = done ? 0 : 10;
      ctx.beginPath();
      ctx.arc(px, py, gem, 0, TAU);
      ctx.fill();
      ctx.shadowBlur = 0;
      if (done) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 2 * s; ctx.stroke(); }
      ctx.fillStyle = '#04121a';
      ctx.font = `800 ${Math.round(13 * s)}px system-ui, sans-serif`;
      ctx.fillText(n.n.replace(/\d+$/, ''), px, py + 0.5 * s);
      ctx.globalAlpha = 1;
    }
    // Anillo de toque
    ctx.shadowColor = flash ?? '#ffffff';
    ctx.shadowBlur = fx ? 22 : 4 + 10 * m.beatPulse;
    ctx.strokeStyle = flash ?? `rgba(255,255,255,${0.45 + 0.4 * m.beatPulse})`;
    ctx.lineWidth = (fx ? 5 : 3) * s;
    ctx.beginPath();
    ctx.arc(sx, sy, R0, 0, TAU);
    ctx.stroke();
    ctx.shadowBlur = 0;
    if (fx) {
      ctx.fillStyle = flash;
      ctx.font = `800 ${Math.round(16 * s)}px "Chakra Petch", system-ui, sans-serif`;
      const label = fx.code === 22 || fx.code === 12 ? '¡PERFECTO!' : fx.code >= 10 ? 'BIEN' : 'FUERA';
      ctx.fillText(label, sx, sy + R0 + 18 * s);
    }
    ctx.restore();
  }

  /** Pista vertical en perspectiva: las notas bajan hasta la línea de toque. */
  drawFallingLane(ctx, m, dt, r, f, alpha = 1) {
    const LOOK = 3.2;                 // segundos de anticipación
    const Z = 2.3;                    // profundidad (perspectiva)
    const topY = r.y;
    const hitY = r.y + r.h - 46 * f;
    const botY = r.y + r.h;
    const hY = (Z * topY - hitY) / (Z - 1);   // horizonte
    const cx = r.x + r.w / 2;
    const half = r.w / 2;
    const zOf = (tt) => 1 + Math.max(-0.12, (tt - m.t) / LOOK) * (Z - 1);
    const yAt = (z) => hY + (hitY - hY) / z;
    const xAt = (u, z) => cx + (u * half) / z;   // u en [-1, 1]
    const zBot = (hitY - hY) / (botY - hY);
    const quad = (u0, u1, z0, z1) => {
      ctx.beginPath();
      ctx.moveTo(xAt(u0, z0), yAt(z0));
      ctx.lineTo(xAt(u1, z0), yAt(z0));
      ctx.lineTo(xAt(u1, z1), yAt(z1));
      ctx.lineTo(xAt(u0, z1), yAt(z1));
      ctx.closePath();
    };
    ctx.save();
    ctx.globalAlpha = alpha;
    // Fondo de la pista
    quad(-1, 1, zBot, Z);
    const bg = ctx.createLinearGradient(0, topY, 0, botY);
    bg.addColorStop(0, 'rgba(3,6,16,0.15)');
    bg.addColorStop(1, 'rgba(3,6,16,0.62)');
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.strokeStyle = colorA(m.sectionColor, 0.55 + 0.3 * m.beatPulse);
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.clip();

    // Notas visibles (rango de altura → posición lateral)
    const vis = m.notes.filter((n) => n.t + n.dur > m.t - 0.4 && n.t < m.t + LOOK);
    const mids = vis.map((n) => midiOf(n.n)).filter((v) => v !== null);
    const lo = mids.length ? Math.min(...mids) : 40;
    const hi = mids.length ? Math.max(...mids) : 52;
    // rango suavizado para que las notas no salten de lado
    this.laneRange ??= { lo, hi };
    const k = 1 - Math.exp(-3 * dt);
    this.laneRange.lo += (Math.min(lo, hi - 7) - this.laneRange.lo) * k;
    this.laneRange.hi += (Math.max(hi, lo + 7) - this.laneRange.hi) * k;
    const LR = this.laneRange;
    const uOf = (midi) => -0.78 + 1.56 * Math.min(1, Math.max(0, (midi - LR.lo) / Math.max(1, LR.hi - LR.lo)));

    // Tiempos y compases (líneas horizontales)
    const g = m.grid;
    const bd = 60 / g.bpm;
    let kb = Math.ceil((m.t - 0.4 - g.t1) / bd);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.font = `700 ${Math.round(11 * f)}px "Chakra Petch", system-ui, sans-serif`;
    for (;; kb++) {
      const tt = g.t1 + kb * bd;
      if (tt > m.t + LOOK) break;
      const z = zOf(tt);
      const abs = kb + measureStart(g, g.first ?? 1);
      const bar = isDownbeat(g, abs);
      ctx.strokeStyle = bar ? 'rgba(255,255,255,0.35)' : 'rgba(255,255,255,0.1)';
      ctx.lineWidth = (bar ? 2.2 : 1) / Math.sqrt(z);
      ctx.beginPath();
      ctx.moveTo(xAt(-1, z), yAt(z));
      ctx.lineTo(xAt(1, z), yAt(z));
      ctx.stroke();
      if (bar) {
        ctx.fillStyle = 'rgba(200,210,240,0.55)';
        ctx.fillText(String(measureAt(g, abs).m), xAt(-1, z) + 4, yAt(z) - 1);
      }
    }

    // Golpes: barra de lado a lado
    for (const h of m.hits) {
      if (h.t < m.t - 0.4 || h.t > m.t + LOOK) continue;
      const z = zOf(h.t);
      const done = m.usedHits?.has(h.i);
      const color = h.type === 'corte' ? '#ff5a6e' : '#ff8a2a';
      const th = 9 * f;
      const z1 = (hitY - hY) / (yAt(z) - th - hY);
      quad(-0.97, 0.97, z, Math.max(z, z1));
      ctx.fillStyle = done ? 'rgba(255,255,255,0.35)' : colorA(color, 0.9);
      ctx.fill();
    }

    // Notas del bajo: cabeza (gema) + cola con la duración
    const gemH = 20 * f;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const n of vis.sort((p, q) => q.t - p.t)) {
      const midi = midiOf(n.n) ?? LR.lo;
      const u = uOf(midi);
      const color = noteColorOf(n.n);
      const done = m.usedNotes?.has(n.i);
      const past = n.t < m.t - 0.12;
      const z0 = zOf(n.t);
      const z1 = zOf(n.t + n.dur);
      const wU = 0.25;
      // cola
      if (z1 > z0 + 0.02) {
        quad(u - wU * 0.35, u + wU * 0.35, z0, z1);
        ctx.fillStyle = colorA(color, done ? 0.2 : past ? 0.3 : 0.45);
        ctx.fill();
      }
      // gema
      const y0 = yAt(z0);
      const zg = (hitY - hY) / (y0 - gemH / z0 - hY);
      quad(u - wU, u + wU, z0, Math.max(z0 + 0.001, zg));
      ctx.globalAlpha = alpha * (done ? 0.35 : past ? 0.45 : 1);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = done ? '#fff' : 'rgba(0,0,0,0.5)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.globalAlpha = alpha;
      const sz = Math.round(Math.max(9, (15 * f) / Math.sqrt(z0)));
      if (sz >= 8 && z0 < Z * 0.92) {
        ctx.font = `800 ${sz}px system-ui, sans-serif`;
        ctx.fillStyle = done ? 'rgba(255,255,255,0.6)' : '#04121a';
        ctx.fillText(n.n.replace(/\d+$/, ''), xAt(u, z0), y0 - gemH / z0 / 2);
      }
    }
    ctx.restore();

    // Línea de toque
    const fx = this.stepTapFx(dt);
    const flash = this.tapFlashColor(fx);
    ctx.save();
    ctx.globalAlpha = Math.min(1, alpha + 0.3);
    ctx.shadowColor = flash ?? '#ffffff';
    ctx.shadowBlur = fx ? 24 : 6 + 10 * m.beatPulse;
    ctx.strokeStyle = flash ?? `rgba(255,255,255,${0.65 + 0.35 * m.beatPulse})`;
    ctx.lineWidth = fx ? 6 : 3.5;
    ctx.beginPath();
    ctx.moveTo(xAt(-1, 1) - 4, hitY);
    ctx.lineTo(xAt(1, 1) + 4, hitY);
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.font = `800 ${Math.round(13 * f)}px "Chakra Petch", system-ui, sans-serif`;
    if (fx) {
      ctx.fillStyle = flash;
      ctx.font = `800 ${Math.round(18 * f)}px "Chakra Petch", system-ui, sans-serif`;
      const label = fx.code === 22 || fx.code === 12 ? '¡PERFECTO!' : fx.code >= 10 ? 'BIEN' : 'FUERA';
      ctx.fillText(label, cx, hitY + 8 * f);
    } else if (alpha >= 1) {
      ctx.fillStyle = 'rgba(255,255,255,0.6)';
      ctx.fillText(matchMedia('(pointer: coarse)').matches ? '♪ TOCA' : '♪ TOCA (A B X Y · RT)', cx, hitY + 10 * f);
    }
    ctx.restore();
  }

  /** Respuesta al toque en la pista del bajo (destello de la línea). */
  tapFeedback(code) {
    this.tapFx = { code, life: 0.45 };
  }

  /** Tamaño de letra en unidades de mundo para que se lea en cualquier pantalla. */
  fs(px) {
    return Math.max(px, (px * 0.85) / Math.max(0.3, this.scale));
  }

  drawMusicFloor(ctx, m) {
    const bass = m.bass;
    // Brillo del piso: color de la nota del bajo que suena, con su ataque.
    if (bass) {
      const g = ctx.createRadialGradient(W / 2, H / 2, 40, W / 2, H / 2, W * 0.62);
      g.addColorStop(0, colorA(bass.color, 0.05 + 0.16 * bass.flash));
      g.addColorStop(1, colorA(bass.color, 0));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }
    // Rejilla que late con el pulso
    ctx.strokeStyle = colorA(m.sectionColor, 0.04 + 0.08 * m.beatPulse * (m.downbeat ? 1.4 : 1));
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let x = 160; x < W; x += 160) { ctx.moveTo(x, 0); ctx.lineTo(x, H); }
    for (let y = 160; y < H; y += 160) { ctx.moveTo(0, y); ctx.lineTo(W, y); }
    ctx.stroke();
  }

  /** Acorde gigante, de fondo, en el centro del área de juego (pantalla). */
  drawWatermark(ctx, m) {
    const a = this.area;
    const cx = a.x + a.w / 2;
    const cy = a.y + a.h / 2;
    const big = Math.min(a.w, a.h) * 0.3;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `800 ${Math.round(big * (1 + 0.04 * m.beatPulse))}px "Chakra Petch", system-ui, sans-serif`;
    ctx.fillStyle = `rgba(255, 255, 255, ${0.06 + 0.03 * m.beatPulse})`;
    ctx.fillText(m.chord, cx, cy - big * 0.12);
    ctx.restore();
  }

  /**
   * Panel de estudio arriba de la arena, en orden de lectura:
   *   1) sección y progresión · acorde → siguiente · próximo aviso
   *   2) pista del bajo (las notas llegan a la línea y se tocan)
   *   3) letra
   */
  drawStudyPanel(ctx, m, dt) {
    const P = this.panel;
    const compact = P.h < 130;
    const rowA = compact ? 30 : 46;
    const rowC = compact ? 18 : 28;
    const rowB = P.h - rowA - rowC - (compact ? 4 : 8);
    ctx.save();
    ctx.fillStyle = 'rgba(3, 6, 16, 0.86)';
    roundRectPath(ctx, P.x, P.y, P.w, P.h, 10);
    ctx.fill();
    ctx.strokeStyle = colorA(m.sectionColor, 0.55);
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.textBaseline = 'middle';

    // ── 1) sección · acorde · aviso
    const yA = P.y + rowA / 2 + (compact ? 1 : 2);
    const sec = m.section;
    ctx.fillStyle = m.sectionColor;
    ctx.fillRect(P.x + 8, P.y + 6, 4, rowA - 8);
    ctx.textAlign = 'left';
    const leftW = P.w * 0.38;
    if (sec) {
      if (compact) {
        ctx.font = '700 12px "Chakra Petch", system-ui, sans-serif';
        ctx.fillStyle = '#fff';
        ctx.fillText(sec.label, P.x + 18, yA - 6, leftW - 20);
        ctx.font = '600 10px "Chakra Petch", system-ui, sans-serif';
        ctx.fillStyle = '#ffc23d';
        ctx.fillText(sec.prog ?? '', P.x + 18, yA + 7, leftW - 20);
      } else {
        ctx.font = '800 16px "Chakra Petch", system-ui, sans-serif';
        ctx.fillStyle = '#fff';
        ctx.fillText(sec.label, P.x + 20, yA - 9, leftW - 24);
        ctx.font = '700 13px "Chakra Petch", system-ui, sans-serif';
        ctx.fillStyle = '#ffc23d';
        ctx.fillText(`${sec.prog ?? ''}  ·  ${m.posLabel}`, P.x + 20, yA + 10, leftW - 24);
      }
    }
    // Acorde actual → siguiente
    const cx = P.x + P.w * 0.5;
    ctx.textAlign = 'right';
    ctx.font = `800 ${compact ? 22 : 34}px "Chakra Petch", system-ui, sans-serif`;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(m.chord || '—', cx + (compact ? 10 : 20), yA + 1);
    ctx.textAlign = 'left';
    ctx.font = `700 ${compact ? 11 : 15}px "Chakra Petch", system-ui, sans-serif`;
    ctx.fillStyle = 'rgba(200, 210, 240, 0.85)';
    if (m.nextChord) {
      const left = m.beatsToChord !== null ? Math.ceil(m.beatsToChord - 0.01) : '';
      ctx.fillText(`→ ${m.nextChord}`, cx + (compact ? 16 : 30), yA - (compact ? 0 : 6));
      if (!compact) {
        ctx.fillStyle = '#ffc23d';
        ctx.fillText(`en ${left}`, cx + 30, yA + 12);
      } else {
        ctx.fillStyle = '#ffc23d';
        ctx.fillText(` ${left}`, cx + 16 + ctx.measureText(`→ ${m.nextChord}`).width, yA);
      }
    }
    // Próximo aviso con cuenta regresiva
    const cue = m.cue;
    ctx.textAlign = 'right';
    const rx = P.x + P.w - 12;
    if (cue && cue.left <= 8.05) {
      const left = Math.ceil(cue.left - 0.01);
      const color = cue.type === 'corte' ? '#ff5a6e' : cue.type === 'atencion' ? '#ff8a2a' : '#7fa6ff';
      ctx.font = `800 ${compact ? 22 : 34}px "Chakra Petch", system-ui, sans-serif`;
      ctx.fillStyle = left <= 4 ? color : 'rgba(255,255,255,0.7)';
      const num = left > 0 ? String(left) : '¡YA!';
      ctx.fillText(num, rx, yA + 1);
      const nw = ctx.measureText(num).width;
      ctx.font = `700 ${compact ? 11 : 14}px "Chakra Petch", system-ui, sans-serif`;
      ctx.fillStyle = color;
      ctx.fillText(cue.text, rx - nw - 10, yA, P.w * 0.3);
    } else if (cue) {
      ctx.font = `600 ${compact ? 10 : 12}px "Chakra Petch", system-ui, sans-serif`;
      ctx.fillStyle = 'rgba(200, 210, 240, 0.55)';
      ctx.fillText(`Próximo: ${cue.text}`, rx, yA, P.w * 0.3);
    }

    // ── 2) pista del bajo
    const hb = { x: P.x + 6, y: P.y + rowA + 2, w: P.w - 12, h: rowB };
    this.drawHighwayRect(ctx, m, dt, hb, compact);

    // ── 3) letra
    const yC = hb.y + hb.h + rowC / 2 + 2;
    ctx.textAlign = 'center';
    if (m.lyric) {
      ctx.font = `600 ${compact ? 12 : 18}px Inter, system-ui, sans-serif`;
      ctx.fillStyle = '#ffffff';
      ctx.fillText(m.lyric, P.x + P.w / 2, yC, P.w - 20);
    } else if (m.lyricNext) {
      ctx.font = `500 ${compact ? 11 : 15}px Inter, system-ui, sans-serif`;
      ctx.fillStyle = 'rgba(200, 210, 240, 0.5)';
      ctx.fillText(`… ${m.lyricNext}`, P.x + P.w / 2, yC, P.w - 20);
    }
    ctx.restore();
  }

  drawHighwayRect(ctx, m, dt, r, compact) {
    const hitX = r.x + (compact ? 56 : 120);
    const speed = (r.x + r.w - hitX) / 3.4;    // píxeles por segundo: ~3,4 s de anticipación
    const xAt = (tt) => hitX + (tt - m.t) * speed;
    ctx.save();
    ctx.fillStyle = 'rgba(255,255,255,0.03)';
    ctx.fillRect(r.x, r.y, r.w, r.h);
    ctx.beginPath();
    ctx.rect(r.x, r.y, r.w, r.h);
    ctx.clip();
    // Tiempos y compases
    const g = m.grid;
    const bd = 60 / g.bpm;
    let k = Math.ceil((m.t + (r.x - hitX) / speed - g.t1) / bd);
    ctx.font = `700 ${compact ? 9 : 11}px "Chakra Petch", system-ui, sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    for (;; k++) {
      const x = xAt(g.t1 + k * bd);
      if (x > r.x + r.w) break;
      const abs = k + measureStart(g, g.first ?? 1);
      const bar = isDownbeat(g, abs);
      ctx.strokeStyle = bar ? 'rgba(255,255,255,0.3)' : 'rgba(255,255,255,0.09)';
      ctx.lineWidth = bar ? 2 : 1;
      ctx.beginPath();
      ctx.moveTo(x, r.y);
      ctx.lineTo(x, r.y + r.h);
      ctx.stroke();
      if (bar) {
        ctx.fillStyle = 'rgba(200, 210, 240, 0.5)';
        ctx.fillText(String(measureAt(g, abs).m), x + 3, r.y + 2);
      }
    }
    // Notas del bajo: altura según la nota, color por nota
    const mids = m.notes.map((n) => midiOf(n.n)).filter((v) => v !== null);
    const lo = mids.length ? Math.min(...mids) : 40;
    const hi = mids.length ? Math.max(...mids) : 52;
    const span = Math.max(5, hi - lo);
    const top = r.y + (compact ? 10 : 14);
    const laneH = r.h - (compact ? 12 : 18);
    const bh = Math.max(compact ? 10 : 14, Math.min(compact ? 14 : 20, laneH / 3));
    ctx.textBaseline = 'middle';
    for (const n of m.notes) {
      const x = xAt(n.t);
      const w = Math.max(compact ? 6 : 9, n.dur * speed - 2);
      if (x > r.x + r.w || x + w < r.x) continue;
      const midi = midiOf(n.n) ?? lo;
      const y = top + (laneH - bh) - ((midi - lo) / span) * (laneH - bh);
      const done = m.usedNotes?.has(n.i);
      const color = noteColorOf(n.n);
      ctx.globalAlpha = done ? 0.3 : x < hitX - 4 ? 0.5 : 1;
      ctx.fillStyle = color;
      roundRectPath(ctx, x, y, w, bh, 4);
      ctx.fill();
      if (done) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke(); }
      ctx.globalAlpha = 1;
      const label = n.n.replace(/\d+$/, '');
      ctx.font = `800 ${Math.min(bh - 3, compact ? 10 : 13)}px system-ui, sans-serif`;
      if (w > ctx.measureText(label).width + 7) {
        ctx.fillStyle = '#04121a';
        ctx.fillText(label, x + 3, y + bh / 2 + 0.5);
      } else {
        ctx.fillStyle = color;
        ctx.fillText(label, x + w + 2, y + bh / 2 + 0.5);
      }
    }
    // Golpes
    for (const h of m.hits) {
      const x = xAt(h.t);
      if (x < r.x - 20 || x > r.x + r.w) continue;
      const done = m.usedHits?.has(h.i);
      const color = h.type === 'corte' ? '#ff5a6e' : '#ff8a2a';
      ctx.fillStyle = done ? 'rgba(255,255,255,0.5)' : color;
      const half = compact ? 7 : 10;
      ctx.beginPath();
      ctx.moveTo(x, r.y + 3);
      ctx.lineTo(x + half, r.y + r.h / 2);
      ctx.lineTo(x, r.y + r.h - 3);
      ctx.lineTo(x - half, r.y + r.h / 2);
      ctx.closePath();
      ctx.fill();
      if (!compact) {
        ctx.font = '700 11px system-ui, sans-serif';
        ctx.fillStyle = color;
        ctx.textBaseline = 'bottom';
        ctx.fillText(h.text.slice(0, 28), x + 12, r.y + r.h - 2);
        ctx.textBaseline = 'middle';
      }
    }
    ctx.restore();
    // Línea de toque
    let fx = this.tapFx;
    if (fx) { fx.life -= dt; if (fx.life <= 0) fx = this.tapFx = null; }
    const flash = !fx ? null : fx.code >= 20 ? '#ff8a2a' : fx.code >= 10 ? (fx.code % 10 === 2 ? '#d4ff3a' : '#3ff2ff') : '#ff5a6e';
    ctx.save();
    ctx.shadowColor = flash ?? '#ffffff';
    ctx.shadowBlur = fx ? 22 : 6 + 10 * m.beatPulse;
    ctx.strokeStyle = flash ?? `rgba(255,255,255,${0.6 + 0.4 * m.beatPulse})`;
    ctx.lineWidth = fx ? 5 : 3;
    ctx.beginPath();
    ctx.moveTo(hitX, r.y - 2);
    ctx.lineTo(hitX, r.y + r.h + 2);
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.font = `800 ${compact ? 11 : 14}px "Chakra Petch", system-ui, sans-serif`;
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.fillText(compact ? '♪' : '♪ TOCA', hitX - 8, r.y + r.h / 2);
    if (fx) {
      const label = fx.code === 22 || fx.code === 12 ? '¡PERFECTO!' : fx.code >= 10 ? 'BIEN' : 'FUERA';
      ctx.textAlign = 'left';
      ctx.fillStyle = flash;
      ctx.font = `800 ${compact ? 12 : 16}px "Chakra Petch", system-ui, sans-serif`;
      ctx.fillText(label, hitX + 8, r.y + r.h / 2);
    }
    ctx.restore();
  }

  /** Borde de la arena: color de la sección, latido con el pulso y brillo del bajo. */
  drawMusicOverlay(ctx, m) {
    ctx.save();
    ctx.shadowColor = m.sectionColor;
    ctx.shadowBlur = 10 + 26 * m.beatPulse * (m.downbeat ? 1.3 : 0.8);
    ctx.strokeStyle = colorA(m.sectionColor, 0.45 + 0.5 * m.beatPulse);
    ctx.lineWidth = 3 + 4 * m.beatPulse * (m.downbeat ? 1 : 0.6);
    ctx.strokeRect(3, 3, W - 6, H - 6);
    if (m.bass) {
      ctx.shadowColor = m.bass.color;
      ctx.shadowBlur = 20 * m.bass.flash;
      ctx.strokeStyle = colorA(m.bass.color, 0.5 * m.bass.flash);
      ctx.lineWidth = 8 * m.bass.flash;
      ctx.strokeRect(9, 9, W - 18, H - 18);
    }
    ctx.restore();
  }

  drawShip(ctx, s, view, t, dt) {
    const R = this.shipVisual;
    if (!s.alive) {
      if (s.wreck) {
        ctx.save();
        ctx.translate(s.x, s.y);
        ctx.rotate(s.angle);
        ctx.globalAlpha = 0.5;
        drawWreckHull(ctx, s.model, { radius: R, color: s.color });
        ctx.restore();
      }
      return;
    }
    // Estela de esquiva
    let trail = this.trails.get(s.slot);
    if (!trail) { trail = []; this.trails.set(s.slot, trail); }
    if (s.dashT > 0 && !this.motion.matches) trail.push({ x: s.x, y: s.y, a: s.angle, life: 0.22 });
    for (const p of trail) p.life -= dt;
    while (trail.length && trail[0].life <= 0) trail.shift();
    for (const p of trail) {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.a);
      ctx.globalAlpha = (p.life / 0.22) * 0.35;
      drawShipHull(ctx, s.model, { color: s.color, radius: R, time: t });
      ctx.restore();
    }

    const blink = s.protect && !this.motion.matches && Math.floor(t * 12) % 2 === 0;
    ctx.save();
    ctx.translate(s.x, s.y);

    // Aro de identificación (pilotos de este dispositivo: aro blanco)
    ctx.strokeStyle = s.isLocal ? hexA(s.color, 0.94) : hexA(s.color, 0.64);
    ctx.lineWidth = Math.max(1.1, (s.isLocal ? 1.55 : 1) / this.scale);
    ctx.beginPath();
    ctx.arc(0, 0, R * 1.66, 0, TAU);
    ctx.stroke();
    if (s.team) {
      ctx.strokeStyle = hexA(s.teamColor, 0.9);
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, R * 1.75, -Math.PI * 0.85, -Math.PI * 0.15);
      ctx.stroke();
    }

    // Guía de puntería para tus naves
    if (s.isLocal) {
      ctx.save();
      ctx.rotate(s.angle);
      ctx.setLineDash([5, 8]);
      ctx.strokeStyle = hexA(s.color, 0.55);
      ctx.lineWidth = Math.max(1, 1 / this.scale);
      ctx.beginPath();
      ctx.moveTo(R * 2.1, 0);
      ctx.lineTo(R * 2.1 + 85, 0);
      ctx.stroke();
      ctx.restore();
    }

    // Aura de poderes
    if (s.powers?.some((p) => p > 0)) {
      const colors = ['triple', 'rapido', 'escudo', 'rebote'];
      let k = 0;
      s.powers.forEach((v, i) => {
        if (v <= 0 || i === 2) return;
        ctx.strokeStyle = hexA(CAPSULES[colors[i]].color, 0.55 + 0.25 * Math.sin(t * 8 + i));
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 0, R * 1.35 + k * 4, t * 3 + i, t * 3 + i + Math.PI * 1.2);
        ctx.stroke();
        k += 1;
      });
    }

    ctx.save();
    ctx.rotate(s.angle);
    if (!blink) {
      const moving = Math.hypot(s.vx, s.vy) > 60;
      if (moving || s.dashT > 0) drawHullThruster(ctx, s.model, { radius: R, color: s.color, boosting: s.dashT > 0 });
      drawShipHull(ctx, s.model, { color: s.color, isSelf: s.isLocal, radius: R, time: t });
    } else {
      ctx.globalAlpha = 0.35;
      drawShipHull(ctx, s.model, { color: s.color, radius: R, time: t });
    }
    ctx.restore();

    // Escudo
    if (s.powers?.[2] > 0) {
      ctx.strokeStyle = hexA(CAPSULES.escudo.color, 0.8);
      ctx.fillStyle = hexA(CAPSULES.escudo.color, 0.1);
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(0, 0, R * 1.5, 0, TAU);
      ctx.fill();
      ctx.stroke();
    }
    // Aturdido (Bomba caliente)
    if (s.stun > 0) {
      ctx.fillStyle = '#ffffff';
      for (let i = 0; i < 3; i++) {
        const a = t * 9 + (i * TAU) / 3;
        ctx.fillRect(Math.cos(a) * R * 1.2 - 1.5, -R * 1.6 + Math.sin(a) * 4 - 1.5, 3, 3);
      }
    }
    ctx.restore();

    // Etiquetas bajo/encima de la nave
    ctx.save();
    ctx.translate(s.x, s.y);
    ctx.rotate(-this.turn);
    ctx.textAlign = 'center';
    const nearTop = this.toScreen(s.x, s.y).y - R * 2.2 * this.scale < this.area.y + 14;
    const labelY = nearTop ? R * 3.4 + 10 : -R * 2.2;
    const fontPx = Math.max(11, 10.5 / this.scale);
    if (view.mode === 'knockout') {
      const pct = s.pct ?? 0;
      const heat = Math.min(1, pct / 100);
      ctx.font = `800 ${fontPx * 1.15}px "Chakra Petch", system-ui, sans-serif`;
      ctx.fillStyle = `rgb(255, ${Math.round(255 - heat * 170)}, ${Math.round(255 - heat * 200)})`;
      ctx.fillText(`${pct}%`, 0, R * 3.1);
      // Peligro: con esta carga, un golpe te lanza por encima del umbral de choque.
      if (KNOCKOUT.base + KNOCKOUT.perPct * (pct + KNOCKOUT.perHit) >= KNOCKOUT.crash) {
        ctx.strokeStyle = `rgba(255, 70, 70, ${0.4 + 0.3 * Math.sin(t * 10)})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 0, R * 2.05, 0, TAU);
        ctx.stroke();
      }
    } else if (view.hpMode) {
      const w = R * 2.6;
      const k = Math.max(0, Math.min(1, s.hp / SHIP.maxHp));
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      const height = Math.max(3, 2 / this.scale);
      ctx.fillRect(-w / 2, R * 2.2, w, height);
      ctx.fillStyle = k > 0.5 ? '#7dff7a' : k > 0.25 ? '#ffc23d' : '#ff5a4e';
      ctx.fillRect(-w / 2, R * 2.2, w * k, height);
    }
    ctx.font = `750 ${fontPx}px system-ui, sans-serif`;
    ctx.strokeStyle = '#080c0b';
    ctx.lineWidth = 2.6 / this.scale;
    const name = s.isLocal && view.localCount === 1 ? 'TÚ' : s.name;
    ctx.strokeText(name, 0, labelY);
    ctx.fillStyle = s.isLocal ? '#f5ffd9' : s.color;
    ctx.fillText(name, 0, labelY);
    if (s.isLocal && s.dashCd > 0) {
      ctx.beginPath();
      ctx.strokeStyle = '#f2ffb2';
      ctx.lineWidth = 1.5 / this.scale;
      const charge = 1 - Math.min(1, s.dashCd / DASH.cooldown);
      ctx.arc(0, 0, R * 1.95, -Math.PI / 2, -Math.PI / 2 + TAU * charge);
      ctx.stroke();
    }
    if (s.laserShots > 0) {
      ctx.font = `700 ${fontPx}px system-ui, sans-serif`;
      ctx.fillStyle = CAPSULES.laser.color;
      ctx.fillText(`═ ${s.laserShots}`, 0, labelY - fontPx - 2);
    }
    // Bomba
    if (view.bomb && view.bomb.h === s.slot) drawBomb(ctx, 0, labelY - 17, view.bomb, t);
    ctx.restore();
  }
}

function drawWall(g, w, alpha) {
  g.save();
  g.fillStyle = `rgba(30, 60, 110, ${0.55 * alpha})`;
  g.fillRect(w.x - w.w / 2, w.y - w.h / 2, w.w, w.h);
  g.save();
  g.beginPath();
  g.rect(w.x - w.w / 2, w.y - w.h / 2, w.w, w.h);
  g.clip();
  g.strokeStyle = 'rgba(120, 200, 255, 0.16)';
  g.lineWidth = 2;
  for (let k = -w.h; k < w.w + w.h; k += 10) {
    g.beginPath();
    g.moveTo(w.x - w.w / 2 + k, w.y - w.h / 2);
    g.lineTo(w.x - w.w / 2 + k - w.h, w.y + w.h / 2);
    g.stroke();
  }
  g.restore();
  g.shadowColor = '#7fd8ff';
  g.shadowBlur = 12;
  g.strokeStyle = `rgba(127, 216, 255, ${alpha})`;
  g.lineWidth = 2.5;
  g.strokeRect(w.x - w.w / 2, w.y - w.h / 2, w.w, w.h);
  g.restore();
}

function drawBumper(ctx, b, t, flash) {
  ctx.save();
  const pulse = 0.5 + 0.5 * Math.sin(t * 4 + b.x);
  ctx.shadowColor = '#ff5cd6';
  ctx.shadowBlur = 16 + flash * 20;
  ctx.fillStyle = `rgba(255, 92, 214, ${0.12 + flash * 0.3})`;
  ctx.beginPath();
  ctx.arc(b.x, b.y, b.r, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = flash > 0 ? '#ffffff' : '#ff5cd6';
  ctx.lineWidth = 3 + flash * 3;
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = `rgba(255, 180, 240, ${0.25 + pulse * 0.3})`;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(b.x, b.y, b.r * (0.55 + pulse * 0.15), 0, TAU);
  ctx.stroke();
  ctx.restore();
}

function drawWell(ctx, w, t) {
  ctx.save();
  const g = ctx.createRadialGradient(w.x, w.y, w.core, w.x, w.y, w.radius);
  g.addColorStop(0, 'rgba(160, 80, 255, 0.22)');
  g.addColorStop(1, 'rgba(160, 80, 255, 0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(w.x, w.y, w.radius, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = 'rgba(190, 140, 255, 0.28)';
  ctx.lineWidth = 2;
  for (let i = 0; i < 6; i++) {
    const a0 = -t * 1.4 + (i * TAU) / 6;
    ctx.beginPath();
    for (let k = 0; k <= 24; k++) {
      const f = k / 24;
      const r = w.radius * (1 - f) + w.core * f;
      const a = a0 + f * 2.6;
      const x = w.x + Math.cos(a) * r;
      const y = w.y + Math.sin(a) * r;
      if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(190, 140, 255, 0.18)';
  ctx.setLineDash([6, 10]);
  ctx.beginPath();
  ctx.arc(w.x, w.y, w.radius, 0, TAU);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.shadowColor = '#ff4fd8';
  ctx.shadowBlur = 30;
  const core = ctx.createRadialGradient(w.x, w.y, 2, w.x, w.y, w.core);
  core.addColorStop(0, '#ffffff');
  core.addColorStop(0.4, '#ff7ae6');
  core.addColorStop(1, 'rgba(120, 30, 200, 0.9)');
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(w.x, w.y, w.core * (1 + 0.06 * Math.sin(t * 9)), 0, TAU);
  ctx.fill();
  ctx.restore();
}

function drawHill(ctx, hill, t, sideColor, scale, turn) {
  const color = hill.c ? '#ffc886' : hill.o != null ? sideColor(hill.o) : '#a8e8df';
  ctx.save();
  const fill = ctx.createRadialGradient(hill.x, hill.y, 0, hill.x, hill.y, hill.r);
  fill.addColorStop(0, hexA(color, 0.03));
  fill.addColorStop(1, hexA(color, hill.c ? 0.17 + 0.04 * Math.sin(t * 8) : 0.29));
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.arc(hill.x, hill.y, hill.r, 0, TAU);
  ctx.fill();
  ctx.shadowColor = color;
  ctx.shadowBlur = 14;
  ctx.strokeStyle = hexA(color, 0.94);
  ctx.lineWidth = Math.max(2.5, 1.5 / scale);
  if (hill.c || hill.o == null) ctx.setLineDash([16, 8]);
  ctx.lineDashOffset = -t * 30;
  ctx.beginPath();
  ctx.arc(hill.x, hill.y, hill.r, 0, TAU);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.shadowBlur = 0;
  if (hill.p !== undefined) {
    ctx.beginPath();
    ctx.arc(hill.x, hill.y, hill.r + 8, -Math.PI / 2, -Math.PI / 2 + TAU * hill.p);
    ctx.stroke();
  } else if (hill.t > HILL.moveEvery - 3) {
    ctx.strokeStyle = `rgba(255,255,255,${0.3 + 0.3 * Math.sin(t * 16)})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(hill.x, hill.y, hill.r * (1 - (hill.t - (HILL.moveEvery - 3)) / 3), 0, TAU);
    ctx.stroke();
  }
  ctx.font = `750 ${Math.max(14, 10 / scale)}px system-ui`;
  ctx.textAlign = 'center';
  ctx.fillStyle = hexA(color, 0.85);
  ctx.translate(hill.x, hill.y);
  ctx.rotate(-turn);
  ctx.fillText(hill.c ? 'DISPUTADA' : 'COLINA', 0, -hill.r * 0.43);
  ctx.restore();
}

function drawTrainingMarkers(ctx, { gate, dash, targets }, ship, t, scale, turn) {
  ctx.save();
  if (gate) {
    const color = dash ? '#8be6ff' : '#d6fb59';
    ctx.lineWidth = Math.max(2.5, 1.5 / scale);
    ctx.strokeStyle = hexA(color, 0.4);
    ctx.setLineDash([6, 13]);
    ctx.beginPath();
    ctx.moveTo(ship.x, ship.y);
    ctx.lineTo(gate.x, gate.y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = hexA(color, 0.17);
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.arc(gate.x, gate.y, gate.r, 0, TAU);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = hexA(color, 0.35);
    ctx.beginPath();
    ctx.arc(gate.x, gate.y, gate.r + 9 + 5 * Math.sin(t * 4), 0, TAU);
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.font = `800 ${Math.max(15, 11 / scale)}px system-ui`;
    ctx.fillStyle = color;
    ctx.save();
    ctx.translate(gate.x, gate.y);
    ctx.rotate(-turn);
    ctx.fillText(dash ? '»' : '◇', 0, Math.max(5, 3 / scale));
    ctx.restore();
  }
  for (const target of targets) {
    const color = '#ff9f84';
    ctx.save();
    ctx.translate(target.x, target.y);
    ctx.rotate(t * .4);
    ctx.strokeStyle = color;
    ctx.fillStyle = '#41271f';
    ctx.lineWidth = Math.max(2.5, 1.5 / scale);
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = i * TAU / 6;
      const x = Math.cos(a) * target.r;
      const y = Math.sin(a) * target.r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#ffe0d5';
    ctx.fillRect(-6, -6, 12, 12);
    ctx.restore();
    ctx.save();
    ctx.translate(target.x, target.y);
    ctx.rotate(-turn);
    for (let i = 0; i < target.max; i++) {
      ctx.fillStyle = i < target.hp ? color : '#5b3731';
      ctx.fillRect(-target.max * 7 + i * 14, -target.r - 14, 10, Math.max(4, 1.5 / scale));
    }
    ctx.restore();
  }
  ctx.restore();
}

function drawRock(ctx, r) {
  const shape = rockShape(r.seed);
  ctx.save();
  ctx.translate(r.x, r.y);
  ctx.rotate((r.seed % 628) / 100);
  const vertices = shape.map((k, i) => {
    const a = (i / shape.length) * TAU;
    return [Math.cos(a) * r.r * k, Math.sin(a) * r.r * k];
  });
  ctx.beginPath();
  vertices.forEach(([x, y], i) => {
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.closePath();
  const mineral = ctx.createLinearGradient(-r.r, -r.r, r.r, r.r);
  mineral.addColorStop(0, '#85938f');
  mineral.addColorStop(0.48, '#536264');
  mineral.addColorStop(1, '#202b30');
  ctx.fillStyle = mineral;
  ctx.fill();
  ctx.strokeStyle = '#a8b9ba';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  for (let i = 0; i < vertices.length; i += 2) {
    const [x1, y1] = vertices[i];
    const [x2, y2] = vertices[(i + 1) % vertices.length];
    ctx.beginPath();
    ctx.moveTo(x1 * .98, y1 * .98);
    ctx.lineTo(x2 * .98, y2 * .98);
    ctx.lineTo(r.r * .19, r.r * -.15);
    ctx.closePath();
    ctx.fillStyle = i % 3 === 0 ? '#c8dcce35' : '#131c2355';
    ctx.fill();
  }
  ctx.restore();
}

function drawCapsule(ctx, c, t, turn, animate) {
  const spec = CAPSULES[c.kind];
  if (!spec) return;
  if (animate && c.life < 3 && Math.floor(t * 8) % 2 === 0) return;
  const bob = Math.sin(t * 3 + c.id) * 3;
  ctx.save();
  ctx.translate(c.x, c.y + bob);
  ctx.rotate(-turn);
  ctx.shadowColor = c.gold ? '#ffd65a' : spec.color;
  ctx.shadowBlur = 18;
  ctx.fillStyle = 'rgba(5, 10, 25, 0.85)';
  ctx.strokeStyle = c.gold ? '#ffd65a' : spec.color;
  ctx.lineWidth = c.gold ? 3.5 : 2.5;
  ctx.beginPath();
  ctx.arc(0, 0, 16, 0, TAU);
  ctx.fill();
  ctx.stroke();
  if (c.gold) {
    ctx.strokeStyle = 'rgba(255, 214, 90, 0.6)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(0, 0, 22, t * 4, t * 4 + Math.PI);
    ctx.stroke();
  }
  ctx.shadowBlur = 0;
  ctx.fillStyle = spec.color;
  ctx.font = '800 17px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(spec.icon, 0, 1);
  ctx.restore();
}

function drawGolpeLaser(ctx, s, t, m) {
  const [left, full, angle, len] = s.lz;
  const k = full > 0 ? Math.max(0, left / full) : 0;
  const w = 30 * (0.55 + 0.45 * k) * (1 + 0.12 * Math.sin(t * 40)) * (1 + 0.15 * (m?.beatPulse ?? 0));
  ctx.save();
  ctx.translate(s.x, s.y);
  ctx.rotate(angle);
  ctx.globalCompositeOperation = 'lighter';
  ctx.shadowColor = '#ff8a2a';
  ctx.shadowBlur = 40;
  const g = ctx.createLinearGradient(0, -w, 0, w);
  g.addColorStop(0, 'rgba(255,90,40,0)');
  g.addColorStop(0.3, 'rgba(255,138,42,0.75)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.95)');
  g.addColorStop(0.7, 'rgba(255,138,42,0.75)');
  g.addColorStop(1, 'rgba(255,90,40,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, -w, len, w * 2);
  // chispas a lo largo
  ctx.fillStyle = '#fff6d0';
  for (let i = 0; i < 10; i++) {
    const x = ((t * 1400 + i * 137) % Math.max(1, len));
    ctx.fillRect(x, (Math.sin(i * 7 + t * 30) * w) / 2, 10, 2);
  }
  // impacto
  ctx.beginPath();
  ctx.arc(len, 0, w * 1.3, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,220,160,0.6)';
  ctx.fill();
  ctx.restore();
  // Cuánto queda de la nota: arco alrededor de la nave
  ctx.save();
  ctx.strokeStyle = '#d4ff3a';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(s.x, s.y, 34, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * k);
  ctx.stroke();
  ctx.restore();
}

function drawBoss(ctx, b, t, m) {
  const pulse = m?.beatPulse ?? 0;
  ctx.save();
  ctx.translate(b.x, b.y);
  ctx.shadowColor = '#ff5cd6';
  ctx.shadowBlur = 30 + 20 * pulse;
  // Cuerpo: estrella que gira y late con el pulso
  const n = 8;
  const R = b.r * (1 + 0.07 * pulse);
  ctx.rotate(t * 0.5);
  ctx.beginPath();
  for (let i = 0; i < n * 2; i++) {
    const rr = i % 2 ? R * 0.62 : R;
    const a = (i / (n * 2)) * TAU;
    if (i === 0) ctx.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
    else ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  ctx.closePath();
  const g = ctx.createRadialGradient(0, 0, 4, 0, 0, R);
  g.addColorStop(0, '#ffffff');
  g.addColorStop(0.35, '#ff9be8');
  g.addColorStop(1, '#7a1a8c');
  ctx.fillStyle = g;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#ffd1f4';
  ctx.stroke();
  ctx.rotate(-t * 0.5);
  // Ojo
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#1a0420';
  ctx.beginPath();
  ctx.arc(0, 0, R * 0.26, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#ff5cd6';
  ctx.beginPath();
  ctx.arc(Math.cos(t * 1.3) * R * 0.08, Math.sin(t * 1.7) * R * 0.08, R * 0.12, 0, TAU);
  ctx.fill();
  // Barra de vida
  const w = b.r * 2.4;
  const k = Math.max(0, b.hp / b.max);
  ctx.fillStyle = 'rgba(0,0,0,0.6)';
  ctx.fillRect(-w / 2, -b.r - 30, w, 9);
  ctx.fillStyle = '#ff5cd6';
  ctx.fillRect(-w / 2, -b.r - 30, w * k, 9);
  ctx.strokeStyle = 'rgba(255,255,255,0.6)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(-w / 2, -b.r - 30, w, 9);
  ctx.font = '800 15px "Chakra Petch", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd1f4';
  ctx.fillText(`JEFE · NIVEL ${b.level + 1}`, 0, -b.r - 38);
  ctx.restore();
}

function drawBullet(ctx, b, scale) {
  if (b.enemy) {
    ctx.save();
    ctx.shadowColor = '#ff5cd6';
    ctx.shadowBlur = 14;
    ctx.fillStyle = '#ff5cd6';
    ctx.beginPath();
    ctx.arc(b.x, b.y, 8, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(b.x, b.y, 3.5, 0, TAU);
    ctx.fill();
    ctx.restore();
    return;
  }
  if (b.note) {
    // Disparo de nota: cabeza de nota con su plica y estela
    const sp = Math.hypot(b.vx, b.vy) || 1;
    ctx.save();
    ctx.strokeStyle = hexA(b.color, 0.5);
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(b.x, b.y);
    ctx.lineTo(b.x - (b.vx / sp) * 28, b.y - (b.vy / sp) * 28);
    ctx.stroke();
    ctx.shadowColor = b.color;
    ctx.shadowBlur = 16;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.ellipse(b.x, b.y, 7, 5, -0.4, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(b.x + 6, b.y - 1);
    ctx.lineTo(b.x + 6, b.y - 17);
    ctx.stroke();
    ctx.restore();
    return;
  }
  const sp = Math.hypot(b.vx, b.vy) || 1;
  const tail = Math.max(19, 7 / scale);
  ctx.save();
  ctx.strokeStyle = hexA(b.color, 0.8);
  ctx.lineWidth = Math.max(3, 1.45 / scale);
  ctx.beginPath();
  ctx.moveTo(b.x, b.y);
  ctx.lineTo(b.x - (b.vx / sp) * tail, b.y - (b.vy / sp) * tail);
  ctx.stroke();
  ctx.shadowColor = b.color;
  ctx.shadowBlur = 10;
  ctx.fillStyle = b.bounces > 0 ? '#3dffb0' : '#ffffff';
  ctx.beginPath();
  ctx.arc(b.x, b.y, Math.max(3.6, 1.25 / scale), 0, TAU);
  ctx.fill();
  ctx.restore();
}

function drawZone(ctx, z, t) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(-50, -50, W + 100, H + 100);
  ctx.arc(z.x, z.y, z.r, 0, TAU, true);
  ctx.fillStyle = 'rgba(255, 30, 60, 0.16)';
  ctx.fill('evenodd');
  ctx.strokeStyle = `rgba(255, 70, 90, ${0.7 + 0.2 * Math.sin(t * 6)})`;
  ctx.lineWidth = 3;
  ctx.setLineDash([14, 8]);
  ctx.lineDashOffset = t * 40;
  ctx.beginPath();
  ctx.arc(z.x, z.y, z.r, 0, TAU);
  ctx.stroke();
  ctx.restore();
}

function drawBomb(ctx, x, y, bomb, t) {
  const k = Math.max(0, bomb.f / bomb.m);
  const urgent = bomb.f < 3;
  ctx.save();
  ctx.translate(x, y - 10);
  const s = urgent ? 1 + 0.15 * Math.sin(t * 30) : 1;
  ctx.scale(s, s);
  ctx.fillStyle = '#16131f';
  ctx.strokeStyle = urgent ? '#ff3b3b' : '#ffb347';
  ctx.shadowColor = urgent ? '#ff3b3b' : '#ffb347';
  ctx.shadowBlur = 16;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(0, 0, 11, 0, TAU);
  ctx.fill();
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(0, 0, 15, -Math.PI / 2, -Math.PI / 2 + TAU * k);
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 11px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(Math.ceil(bomb.f), 0, 1);
  ctx.restore();
}

/** Vista previa de una nave en un canvas (hangar y tarjetas). */
export function drawShipPreview(canvas, model, color, time = 0, big = false) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = canvas.clientWidth || canvas.width;
  const h = canvas.clientHeight || canvas.height;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.translate(w / 2, h / 2);
  ctx.rotate(-Math.PI / 2 + (big ? Math.sin(time * 0.9) * 0.25 : 0));
  const r = Math.min(w, h) * (big ? 0.32 : 0.3);
  drawHullThruster(ctx, model, { radius: r, color, random: () => 0.5 + 0.5 * Math.sin(time * 20) });
  drawShipHull(ctx, model, { radius: r, color, time, isSelf: false });
}

export { BOMB };
