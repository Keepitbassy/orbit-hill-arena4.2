// Orbit Hill · Arena 4 — controles de doble stick: mandos y pantalla táctil.
// Stick izquierdo: mover · stick derecho: apuntar y disparar.
// (Esta versión no usa teclado ni ratón para jugar.)

import { FIRE_STICK } from '/shared/constants.js';

const DEAD = 0.2;

function radial(x, y, dead = DEAD) {
  const m = Math.hypot(x, y);
  if (m < dead) return { x: 0, y: 0, m: 0 };
  const k = Math.min(1, (m - dead) / (1 - dead)) / m;
  return { x: x * k, y: y * k, m: Math.min(1, (m - dead) / (1 - dead)) };
}

export const BTN = Object.freeze({ A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, BACK: 8, START: 9, L3: 10, R3: 11, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 });

/** Estado de todos los mandos conectados, con flancos por botón. */
export class Pads {
  constructor() {
    this.state = new Map();   // index -> { buttons:[bool], prev:[bool], axes, id }
    this.listeners = new Set();
  }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(ev) { for (const fn of this.listeners) fn(ev); }

  poll() {
    let list;
    try { list = navigator.getGamepads?.() ?? []; } catch { return; }
    const seen = new Set();
    for (const gp of list) {
      if (!gp || !gp.connected) continue;
      seen.add(gp.index);
      let st = this.state.get(gp.index);
      if (!st) {
        st = { buttons: [], prev: [], axes: [0, 0, 0, 0], id: gp.id, nav: { dir: null, t: 0 }, latch: new Set() };
        this.state.set(gp.index, st);
        this.emit({ type: 'connect', index: gp.index, id: gp.id });
      }
      st.actuator = gp.vibrationActuator;
      st.prev = st.buttons;
      st.buttons = gp.buttons.map((b) => (typeof b === 'object' ? b.pressed || b.value > 0.5 : b > 0.5));
      st.values = gp.buttons.map((b) => (typeof b === 'object' ? b.value : b));
      st.axes = [gp.axes[0] ?? 0, gp.axes[1] ?? 0, gp.axes[2] ?? 0, gp.axes[3] ?? 0];
      for (let i = 0; i < st.buttons.length; i++) {
        if (st.buttons[i] && !st.prev[i]) {
          st.latch.add(i);
          this.emit({ type: 'press', index: gp.index, button: i });
        }
      }
    }
    for (const index of this.state.keys()) {
      if (seen.has(index)) continue;
      this.state.delete(index);
      this.emit({ type: 'disconnect', index });
    }
  }

  pressed(index, button) {
    const st = this.state.get(index);
    return !!st && !!st.buttons[button] && !st.prev[button];
  }

  held(index, button) {
    return !!this.state.get(index)?.buttons[button];
  }

  clearLatches() {
    for (const st of this.state.values()) st.latch.clear();
  }

  connected() {
    return [...this.state.keys()];
  }

  pulse(index, duration, strong, weak) {
    const actuator = this.state.get(index)?.actuator;
    const effect = actuator?.playEffect?.('dual-rumble', { duration, strongMagnitude: strong, weakMagnitude: weak });
    effect?.catch(() => {});
  }

  /** Entrada de juego de un mando (doble stick). */
  /**
   * `songMode`: con canción de estudio los gatillos (RT y LT) tocan ♪ y se
   * dispara solo inclinando el stick derecho; así el pulgar derecho apunta y
   * el índice toca. Sin canción, RT dispara como siempre.
   */
  read(index, memory, songMode = false) {
    const st = this.state.get(index);
    if (!st) return null;
    const l = radial(st.axes[0], st.axes[1]);
    const r = radial(st.axes[2], st.axes[3], 0.25);
    const rtVal = st.values?.[BTN.RT] ?? 0;
    const ltVal = st.values?.[BTN.LT] ?? 0;
    let triggerTap = false;
    if (songMode) {
      // Histéresis: se presiona al pasar de 0,35 y se suelta al bajar de 0,15
      // (umbral bajo = respuesta más rápida del gatillo).
      const rtDown = memory.rtDown ? rtVal > 0.15 : rtVal > 0.35;
      const ltDown = memory.ltDown ? ltVal > 0.15 : ltVal > 0.35;
      triggerTap = (rtDown && !memory.rtDown) || (ltDown && !memory.ltDown);
      memory.rtDown = rtDown;
      memory.ltDown = ltDown;
    }
    const rt = !songMode && rtVal > 0.35;
    let aim = null;
    if (r.m > 0.15) {
      aim = Math.atan2(r.y, r.x);
      memory.aim = aim;
    }
    const fire = r.m >= FIRE_STICK || rt;
    // Con el gatillo sin stick, dispara hacia el último apuntado.
    if (aim === null && rt && memory.aim !== undefined) aim = memory.aim;
    // Con canción, los 4 botones frontales tocan y la esquiva queda en LB / RB / L3.
    const face = songMode ? [BTN.A, BTN.B, BTN.X, BTN.Y] : [BTN.X, BTN.Y, BTN.B];
    const dash = (songMode ? [BTN.LB, BTN.RB, BTN.L3] : [BTN.LB, BTN.RB, BTN.A, BTN.L3]).some((b) => st.latch.has(b));
    const tap = triggerTap || face.some((b) => st.latch.has(b));
    // «Mantener» (sostener la nota): cualquier botón de tocar sigue apretado.
    const hold = songMode && (!!memory.rtDown || !!memory.ltDown || face.some((b) => st.buttons[b]));
    st.latch.clear();
    return { mx: l.x, my: l.y, aim, fire, dash, tap, hold };
  }

  /** Dirección de navegación de menú (cruceta o stick) con repetición. */
  navDirection(index, now) {
    const st = this.state.get(index);
    if (!st) return null;
    let dir = null;
    if (st.buttons[BTN.UP] || st.axes[1] < -0.6) dir = 'up';
    else if (st.buttons[BTN.DOWN] || st.axes[1] > 0.6) dir = 'down';
    else if (st.buttons[BTN.LEFT] || st.axes[0] < -0.6) dir = 'left';
    else if (st.buttons[BTN.RIGHT] || st.axes[0] > 0.6) dir = 'right';
    const nav = st.nav;
    if (!dir) { nav.dir = null; return null; }
    if (dir !== nav.dir) { nav.dir = dir; nav.t = now + 380; return dir; }
    if (now >= nav.t) { nav.t = now + 130; return dir; }
    return null;
  }
}

/**
 * Doble stick táctil: palancas flotantes. La mitad izquierda de la pantalla
 * mueve; la derecha apunta y dispara al inclinar. Botón de esquiva aparte.
 */
export class TouchSticks {
  constructor(layer, dashButton, tapButton, onUse) {
    this.layer = layer;
    this.dashButton = dashButton;
    this.tapButton = tapButton;
    this.onUse = onUse;
    this.used = false;
    this.els = {
      left: this.makeStick('left'),
      right: this.makeStick('right'),
    };
    this.reset();
    layer.addEventListener('pointerdown', (e) => this.start(e));
    layer.addEventListener('pointermove', (e) => this.move(e));
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      layer.addEventListener(type, (e) => this.end(e));
    }
    dashButton.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse') return;
      e.preventDefault();
      e.stopPropagation();
      this.dashQueued = true;
      this.activate();
      dashButton.classList.add('pressed');
      clearTimeout(this.dashTimer);
      this.dashTimer = setTimeout(() => dashButton.classList.remove('pressed'), 120);
    });
    tapButton.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' || this.tapPointer !== null) return;
      e.preventDefault();
      e.stopPropagation();
      this.tapQueued = true;
      this.tapPointer = e.pointerId;
      this.activate();
      layer.setPointerCapture(e.pointerId);
      tapButton.classList.add('pressed');
    });
  }

  activate() {
    this.used = true;
    this.onUse();
  }

  makeStick(side) {
    const base = document.createElement('div');
    base.className = `stick stick-${side}`;
    const knob = document.createElement('div');
    knob.className = 'knob';
    base.appendChild(knob);
    this.layer.appendChild(base);
    return { base, knob };
  }

  start(e) {
    if (e.pointerType === 'mouse') return;
    e.preventDefault();
    this.activate();
    const side = e.clientX < window.innerWidth / 2 ? 'left' : 'right';
    if (this[side]) return;
    const radius = Math.max(32, Math.min(48, Math.min(window.innerWidth, window.innerHeight) * 0.13));
    this[side] = { id: e.pointerId, ox: e.clientX, oy: e.clientY, x: e.clientX, y: e.clientY, radius };
    this.layer.setPointerCapture(e.pointerId);
    this.layer.classList.add(`stick-${side}-on`);
    this.els[side].base.style.setProperty('--stick-diameter', `${radius * 2}px`);
    this.place(side);
  }

  move(e) {
    for (const side of ['left', 'right']) {
      const s = this[side];
      if (!s || s.id !== e.pointerId) continue;
      s.x = e.clientX;
      s.y = e.clientY;
      const dx = s.x - s.ox;
      const dy = s.y - s.oy;
      const d = Math.hypot(dx, dy);
      const max = s.radius * 1.24;
      if (d > max) {
        s.ox = s.x - (dx / d) * max;
        s.oy = s.y - (dy / d) * max;
      }
      this.place(side);
    }
  }

  end(e) {
    for (const side of ['left', 'right']) {
      if (this[side]?.id !== e.pointerId) continue;
      this[side] = null;
      this.els[side].base.classList.remove('active');
      this.layer.classList.remove(`stick-${side}-on`);
    }
    if (this.tapPointer === e.pointerId) {
      this.tapPointer = null;
      this.tapButton.classList.remove('pressed');
    }
  }

  place(side) {
    const s = this[side];
    const { base, knob } = this.els[side];
    base.classList.add('active');
    base.style.transform = `translate(${s.ox}px, ${s.oy}px)`;
    const v = this.vector(side);
    knob.style.transform = `translate(${v.x * s.radius * 0.65}px, ${v.y * s.radius * 0.65}px)`;
  }

  vector(side) {
    const s = this[side];
    if (!s) return { x: 0, y: 0, m: 0 };
    const x = (s.x - s.ox) / s.radius;
    const y = (s.y - s.oy) / s.radius;
    const m = Math.hypot(x, y);
    if (m > 1) return { x: x / m, y: y / m, m: 1 };
    return { x, y, m };
  }

  reset() {
    for (const id of [this.left?.id, this.right?.id, this.tapPointer]) {
      if (id != null && this.layer.hasPointerCapture(id)) this.layer.releasePointerCapture(id);
    }
    this.left = null;
    this.right = null;
    this.dashQueued = false;
    this.tapQueued = false;
    this.tapPointer = null;
    this.layer.classList.remove('stick-left-on', 'stick-right-on');
    this.dashButton.classList.remove('pressed');
    this.tapButton.classList.remove('pressed');
    for (const side of ['left', 'right']) this.els[side].base.classList.remove('active');
  }

  read() {
    const lv = this.vector('left');
    const l = radial(lv.x, lv.y, 0.12);
    const rv = this.vector('right');
    let aim = null;
    if (rv.m > 0.18) aim = Math.atan2(rv.y, rv.x);
    const fire = rv.m >= 0.4;
    const dash = this.dashQueued;
    this.dashQueued = false;
    const tap = this.tapQueued;
    this.tapQueued = false;
    return { mx: l.x, my: l.y, aim, fire, dash, tap, hold: this.tapPointer !== null };
  }
}

export class DesktopFlight {
  constructor(playfield, enabled, onUse) {
    this.keys = new Set();
    this.reset();
    const controls = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'KeyJ']);
    window.addEventListener('keydown', (e) => {
      if (!enabled() || e.altKey || e.ctrlKey || e.metaKey || !controls.has(e.code)) return;
      e.preventDefault();
      onUse();
      if (e.code === 'Space' && !e.repeat) this.dash = true;
      if (e.code === 'KeyJ' && !e.repeat) this.tap = true;
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    const aimAt = (e) => {
      if (!enabled() || e.pointerType !== 'mouse') return false;
      this.pointer = { x: e.clientX, y: e.clientY };
      onUse();
      return true;
    };
    playfield.addEventListener('pointermove', aimAt);
    playfield.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('button, a') || !aimAt(e)) return;
      this.fire = true;
    });
    window.addEventListener('pointerup', (e) => { if (e.pointerType === 'mouse') this.fire = false; });
    playfield.addEventListener('pointercancel', () => { this.fire = false; });
  }

  reset() {
    this.keys.clear();
    this.pointer = null;
    this.fire = false;
    this.dash = false;
    this.tap = false;
  }

  read(origin) {
    const has = (key) => Number(this.keys.has(key));
    const aim = this.pointer && origin ? Math.atan2(this.pointer.y - origin.y, this.pointer.x - origin.x) : null;
    const input = {
      mx: has('KeyD') - has('KeyA'), my: has('KeyS') - has('KeyW'), aim,
      fire: this.fire, dash: this.dash, tap: this.tap, hold: this.keys.has('KeyJ'),
    };
    this.dash = false;
    this.tap = false;
    return input;
  }
}

/** Combina dos entradas: gana la que más se mueve; disparo y esquiva se suman. */
export function mergeInputs(a, b) {
  if (!a) return b;
  if (!b) return a;
  const la = Math.hypot(a.mx, a.my);
  const lb = Math.hypot(b.mx, b.my);
  const move = la >= lb ? a : b;
  return {
    mx: move.mx,
    my: move.my,
    aim: a.aim ?? b.aim,
    fire: a.fire || b.fire,
    dash: a.dash || b.dash,
    tap: !!(a.tap || b.tap),
    hold: !!(a.hold || b.hold),
  };
}
