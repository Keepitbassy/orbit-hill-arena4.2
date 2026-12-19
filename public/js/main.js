// Orbit Hill · Arena 4 — cliente: menús, sala, red, predicción y HUD.

import {
  ARENA, BOT_LEVELS, BOT_LEVEL_LABEL, BULLET, CAPSULES, COOP_MODES, DASH, HILL, RHYTHM_GAMES, DT, MAX_PILOTS, MODES, MODE_INFO, MODE_RULES,
  PILOT_COLORS, RAPID_COOLDOWN, ROOM_CODE_ALPHABET, ROUND_OPTIONS, SHIP, TEAM_COLORS, TEAM_LABEL, TRIPLE_SPREAD,
} from '/shared/constants.js';
import { MAP_CHOICES, MAP_LABEL, getMap, makeEnv, mapSize } from '/shared/maps.js';
import { angleDelta, neutralInput, sanitizeInput, stepBullet, stepShip } from '/shared/physics.js';
import { SHIP_MODELS } from '/shared/ships.js';
import { Renderer, drawShipPreview } from './render.js';
import { mobileArenaRails } from './arena-layout.js';
import { BTN, DesktopFlight, Pads, TouchSticks, mergeInputs } from './input.js';
import { FlightTraining } from './training.js';
import { Sfx } from './audio.js';
import qrcode from './vendor/qrcode.js';
import { StudySong } from './study-strip.js';
import { BassListener, bassSettings } from './bass-input.js';

// ───────────────────────────────────────────────────────────── utilidades
const $ = (id) => document.getElementById(id);
const store = {
  get(k, d) { try { const v = localStorage.getItem(`oh4-${k}`); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(`oh4-${k}`, JSON.stringify(v)); } catch { /* sin almacenamiento */ } },
};
const q3 = (v) => Math.round(v * 1000) / 1000;
const isTouch = navigator.maxTouchPoints > 0 || matchMedia('(pointer: coarse)').matches;
if (isTouch) document.documentElement.classList.add('touch');

const sfx = new Sfx();
const play = (fn) => { try { fn(); } catch { /* el audio es opcional */ } };
const study = new StudySong();
const unlockAudio = () => {
  play(() => sfx.unlock());
  study.prime();
  // Si la canción debía sonar y el navegador la bloqueó, este gesto la arranca.
  if (study.active && study.audio.paused && app.screen === 'play' && !study.muted) study.audio.play().catch(() => {});
};
for (const ev of ['pointerdown', 'keydown', 'touchstart', 'touchend', 'click']) window.addEventListener(ev, unlockAudio, { passive: true });

const renderer = new Renderer($('game'));
const pads = new Pads();
const touch = new TouchSticks($('touch-layer'), $('dash-btn'), $('tap-btn'), () => useInput('touch'));
const desktop = new DesktopFlight($('play'), canFly, () => useInput('desktop'));

let toastTimer = 0;
function toast(msg, ms = 2600) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

// ───────────────────────────────────────────────────────────── estado
const app = {
  screen: 'home',
  myId: null,
  room: null,
  code: null,
  shipIdx: Math.max(0, SHIP_MODELS.findIndex((s) => s.id === store.get('ship', 'viper'))),
  mainPad: null,
  padPilots: new Map(),   // slot -> índice de mando (pilotos extra)
  pendingPads: [],
  locals: [],             // [{ slot, pad, main }]
  snaps: [],
  latest: null,
  clockOffset: null,
  preds: new Map(),
  paused: false,
  resultsShown: false,
  lastIntroSec: null,
  bannerUntil: 0,
  spectating: false,
  inputDevice: isTouch ? 'touch' : 'desktop',
  vibration: store.get('vibration', true),
  training: null,
  trainingPad: {},
  homePanel: null,
  roomRequest: null,
};

function useInput(device) {
  if (app.inputDevice === device) return;
  app.inputDevice = device;
  document.documentElement.classList.toggle('pad-input', device === 'pad');
  if (device === 'touch') document.documentElement.classList.add('touch');
}

function canFly() {
  return app.screen === 'play' && !app.paused && !app.resultsShown && !app.spectating;
}

function resetControls() {
  touch.reset();
  desktop.reset();
  pads.clearLatches();
}

function feedback(slot, duration, strength) {
  if (!app.vibration) return;
  const pilot = app.locals.find((l) => l.slot === slot);
  const pad = pilot && !pilot.main ? pilot.pad : app.mainPad;
  if (pad !== null && (app.inputDevice === 'pad' || (pilot && !pilot.main))) {
    pads.pulse(pad, duration, strength, strength * 0.6);
  } else if (app.inputDevice === 'touch') {
    navigator.vibrate?.(Math.round(duration * 0.55));
  }
}

function sideOf(pilot) {
  const teams = app.room?.settings.teams;
  return teams ? pilot.team : String(pilot.slot);
}
function sideColor(side) {
  if (side === 'a' || side === 'b') return TEAM_COLORS[side];
  return PILOT_COLORS[Number(side)] ?? '#ffffff';
}
function rosterPilot(slot) {
  return app.room?.roster?.find((p) => p.slot === slot) ?? app.room?.pilots.find((p) => p.slot === slot);
}
function sideName(side) {
  if (side === 'a' || side === 'b') return TEAM_LABEL[side];
  return rosterPilot(Number(side))?.name ?? '—';
}
function isMine(slot) {
  return app.locals.some((l) => l.slot === slot);
}
function mySides() {
  return new Set(app.locals.map((l) => {
    const p = rosterPilot(l.slot);
    return p ? (app.room.settings.teams ? p.team : String(p.slot)) : null;
  }));
}

// ───────────────────────────────────────────────────────────── red
let ws = null;
let roomRequestTimer = 0;

function connect() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}/ws`);
  ws.onopen = () => {
    if (app.roomRequest) send(app.roomRequest);
  };
  ws.onmessage = (e) => {
    let msg;
    try { msg = JSON.parse(e.data); } catch { return; }
    onMessage(msg);
  };
  ws.onclose = () => {
    if (app.room) {
      toast('Se perdió la conexión con el servidor.');
      leaveToHome();
    }
    setTimeout(connect, 1500);
  };
}

function send(msg) {
  if (ws?.readyState !== WebSocket.OPEN) return false;
  ws.send(JSON.stringify(msg));
  return true;
}

function finishRoomRequest() {
  app.roomRequest = null;
  clearTimeout(roomRequestTimer);
  for (const action of document.querySelectorAll('[data-room-action]')) action.disabled = false;
}

function requestRoom(msg) {
  if (app.roomRequest) return;
  unlockAudio();
  $('home-msg').textContent = '';
  store.set('name', $('name').value.trim());
  app.roomRequest = { ...msg, pilots: [myPilotPayload()] };
  for (const action of document.querySelectorAll('[data-room-action]')) action.disabled = true;
  if (!send(app.roomRequest)) toast('Conectando con el servidor…');
  roomRequestTimer = setTimeout(() => {
    send({ t: 'leave' });
    finishRoomRequest();
    const reason = 'El servidor tardó en responder. Vuelve a intentarlo.';
    $('home-msg').textContent = reason;
    toast(reason);
  }, 7000);
}

function onMessage(msg) {
  switch (msg.t) {
    case 'welcome':
      app.myId = msg.id;
      for (const id of ['study-entry', 'music-room', 'song-options']) $(id).hidden = msg.study === false;
      autoJoinFromUrl();
      break;
    case 'joined':
      if (app.training || !app.roomRequest) break;
      finishRoomRequest();
      app.code = msg.code;
      if (!msg.quick) history.replaceState(null, '', `/?sala=${msg.code}`);
      break;
    case 'room':
      if (!app.training && msg.code === app.code) onRoom(msg);
      break;
    case 'pilotAdded': {
      const pad = app.pendingPads.shift();
      if (msg.slot >= 0 && pad !== undefined && pad !== null) app.padPilots.set(msg.slot, pad);
      break;
    }
    case 's':
      if (app.room?.playing) onSnapshot(msg);
      break;
    case 'error':
      if (app.roomRequest) finishRoomRequest();
      toast(msg.msg);
      if (app.screen === 'lobby') $('lobby-msg').textContent = msg.msg;
      else $('home-msg').textContent = msg.msg;
      app.pendingPads = [];
      break;
    case 'left':
      break;
    default:
      break;
  }
}

function autoJoinFromUrl() {
  const code = new URLSearchParams(location.search).get('sala');
  if (code && app.screen === 'home' && !app.autoJoined && !app.roomRequest) {
    app.autoJoined = true;
    showHomePanel('online');
    $('code').value = code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
    joinRoom();
  }
}

function myPilotPayload(extra = {}) {
  const name = $('name').value.trim();
  return { name, ship: SHIP_MODELS[app.shipIdx].id, ...extra };
}

function createRoom(music = false) {
  const saved = store.get(music ? 'musicSettings' : 'settings', {}) ?? {};
  const settings = { ...saved };
  if (music) {
    settings.mode = COOP_MODES.includes(saved.mode) ? saved.mode : 'relax';
    settings.song = saved.song && saved.song !== 'none' ? saved.song : 'pasaporte';
  } else if (COOP_MODES.includes(saved.mode)) {
    settings.mode = 'colina';
    settings.song = 'none';
  }
  requestRoom({ t: 'create', settings });
}

function quickPlay() {
  if (app.training) leaveToHome();
  requestRoom({ t: 'create', quick: true });
}

function joinRoom() {
  const code = $('code').value.trim().toUpperCase();
  if (code.length !== 4) {
    $('home-msg').textContent = 'Ingresa los 4 caracteres del código de sala.';
    $('code').focus();
    return;
  }
  requestRoom({ t: 'join', code });
}

function leaveToHome() {
  if (app.room || app.roomRequest) send({ t: 'leave' });
  finishRoomRequest();
  document.documentElement.classList.remove('song', 'relax', 'training');
  app.room = null;
  app.code = null;
  app.training = null;
  app.locals = [];
  app.spectating = false;
  app.padPilots.clear();
  app.pendingPads = [];
  app.preds.clear();
  app.snaps = [];
  app.latest = null;
  app.view = null;
  app.resultsShown = false;
  history.replaceState(null, '', '/');
  play(() => sfx.stopMusic());
  study.stop();
  if (bass.active) void bass.stop();
  app.bassOn = false;
  resetControls();
  showScreen('home');
  if (app.inputDevice === 'pad') focusFirst();
}

// ───────────────────────────────────────────────────────────── pantallas
function showScreen(name) {
  if (app.homePanel && name !== 'home') showHomePanel(null, null, false);
  app.screen = name;
  for (const el of document.querySelectorAll('.screen')) el.classList.toggle('active', el.dataset.screen === name);
  document.documentElement.classList.toggle('in-game', name === 'play');
  $('pause').hidden = true;
  app.paused = false;
  if (name !== 'play') $('results').hidden = true;
  if (name === 'play') {
    hudKey = '';
    objectiveKey = '';
    $('hud-cards').replaceChildren();
    $('hud-round').textContent = '';
    $('hud-timer').textContent = '';
    $('hud-map').textContent = '';
    $('objective').hidden = true;
    $('pause-btn').hidden = false;
    $('banner').classList.remove('show');
    app.bannerUntil = 0;
    app.view = null;
    renderer.clearEffects();
    resetControls();
    layoutHud();
  }
}

// ───────────────────────────────────────────────────────────── inicio
$('name').value = store.get('name', '');
$('ship-prev').onclick = () => cycleShip(-1);
$('ship-next').onclick = () => cycleShip(1);
$('quick-play').onclick = quickPlay;
$('open-online').onclick = (e) => showHomePanel('online', e.currentTarget);
$('open-controls').onclick = (e) => showHomePanel('controls', e.currentTarget);
$('open-training').onclick = startTraining;
$('controls-training').onclick = startTraining;
$('create').onclick = () => createRoom();
$('music-room').onclick = () => createRoom(true);
$('join').onclick = joinRoom;
$('code').addEventListener('keydown', (e) => { if (e.key === 'Enter') joinRoom(); });
$('code').addEventListener('input', () => { $('code').value = $('code').value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });

function showHomePanel(name, opener = null, restoreFocus = true) {
  if (name) app.homeOpener = opener;
  app.homePanel = name;
  for (const panel of ['online', 'controls']) $(`${panel}-panel`).hidden = panel !== name;
  $('home-ui').inert = !!name;
  $('code-picker').hidden = true;
  if (name) focusFirst();
  else if (restoreFocus) app.homeOpener?.focus();
}

for (const button of document.querySelectorAll('[data-close-panel]')) button.onclick = () => showHomePanel(null);

for (const key of [...ROOM_CODE_ALPHABET, '⌫']) {
  const b = document.createElement('button');
  b.className = 'code-key';
  b.type = 'button';
  b.dataset.nav = '';
  b.textContent = key;
  if (key === '⌫') b.setAttribute('aria-label', 'Borrar un carácter');
  b.onclick = () => {
    const input = $('code');
    input.value = key === '⌫' ? input.value.slice(0, -1) : (input.value + key).slice(0, 4);
    if (input.value.length === 4) finishCodeEntry(true);
  };
  $('code-keys').append(b);
}

function finishCodeEntry(goToJoin = false) {
  $('code-picker').hidden = true;
  $(goToJoin ? 'join' : 'code').focus();
}
$('code-done').onclick = () => finishCodeEntry($('code').value.length === 4);

function updateShipLabel() {
  $('ship-name').textContent = SHIP_MODELS[app.shipIdx].label;
  $('ship-count').textContent = `${app.shipIdx + 1} / ${SHIP_MODELS.length}`;
}

function cycleShip(d) {
  app.shipIdx = (app.shipIdx + d + SHIP_MODELS.length) % SHIP_MODELS.length;
  updateShipLabel();
  previewT = 0;
  store.set('ship', SHIP_MODELS[app.shipIdx].id);
  play(() => sfx.tick(false));
  const main = app.locals.find((l) => l.main);
  if (main && app.room && !app.room.playing) send({ t: 'pilot', slot: main.slot, pilot: { ship: SHIP_MODELS[app.shipIdx].id } });
}
updateShipLabel();

// ───────────────────────────────────────────────────────────── sala
const settingsUi = {};

function buildSettingsUi() {
  const modeBox = $('set-mode');
  for (const m of MODES) {
    const b = document.createElement('button');
    b.className = 'mode-card';
    b.innerHTML = `<i>${MODE_INFO[m].icon}</i>${MODE_INFO[m].label}`;
    b.onclick = () => changeSetting({ mode: m });
    b.dataset.value = m;
    modeBox.appendChild(b);
  }
  const chipGroup = (id, entries, key) => {
    const box = $(id);
    settingsUi[key] = box;
    for (const [value, label] of entries) {
      const b = document.createElement('button');
      b.className = 'chip';
      b.textContent = label;
      b.dataset.value = String(value);
      b.onclick = () => changeSetting({ [key]: value });
      box.appendChild(b);
    }
  };
  chipGroup('set-map', MAP_CHOICES.map((m) => [m, MAP_LABEL[m]]), 'map');
  chipGroup('set-rounds', ROUND_OPTIONS.map((r) => [r, `${r}`]), 'rounds');
  chipGroup('set-teams', [[false, 'Todos contra todos'], [true, '2 vs 2']], 'teams');
  chipGroup('set-bots', [[true, 'Sí'], [false, 'No']], 'bots');
  chipGroup('set-level', BOT_LEVELS.map((l) => [l, BOT_LEVEL_LABEL[l]]), 'botLevel');
  settingsUi.song = $('set-song');
}
buildSettingsUi();

function changeSetting(patch) {
  if (!app.room || app.room.host !== app.myId) { toast('Solo el anfitrión cambia la partida.'); return; }
  const next = { ...app.room.settings, ...patch };
  store.set(COOP_MODES.includes(next.mode) ? 'musicSettings' : 'settings', next);
  send({ t: 'settings', settings: next });
}

$('song-options').onclick = () => {
  const group = $('song-setting');
  group.hidden = !group.hidden;
  $('song-options').setAttribute('aria-expanded', String(!group.hidden));
  $('song-options').textContent = group.hidden ? '♪ Añadir canción de estudio' : '♪ Ocultar opciones de canción';
  if (!group.hidden && app.inputDevice === 'pad') group.querySelector('button:not(:disabled)')?.focus();
};
$('leave').onclick = leaveToHome;
$('start').onclick = () => { unlockAudio(); send({ t: 'start' }); };
$('copy-link').onclick = async () => {
  const code = app.code;
  const { base } = await shareBase();
  if (app.screen !== 'lobby' || app.code !== code) return;
  const url = `${base}/?sala=${code}`;
  try {
    if (navigator.share && isTouch) await navigator.share({ title: 'Orbit Hill · Arena 4', url });
    else { await navigator.clipboard.writeText(url); toast('Enlace copiado'); }
  } catch (error) {
    if (error.name === 'AbortError') return;
    $('invite-field').hidden = false;
    $('invite-url').value = url;
    $('invite-url').focus();
    $('invite-url').select();
  }
};
$('show-qr').onclick = async () => {
  const pop = $('qr-pop');
  pop.hidden = !pop.hidden;
  $('show-qr').setAttribute('aria-expanded', String(!pop.hidden));
  if (pop.hidden) return;
  const { base, note } = await shareBase();
  const url = `${base}/?sala=${app.code}`;
  drawQr($('qr'), url);
  $('qr-note').textContent = note || url;
};

async function shareBase() {
  const local = ['localhost', '127.0.0.1', '::1'].includes(location.hostname);
  if (!local) return { base: location.origin, note: '' };
  try {
    const info = await (await fetch('/info')).json();
    if (info.lan && info.ips?.length) return { base: `${location.protocol}//${info.ips[0]}:${info.port}`, note: '' };
  } catch { /* sin info */ }
  return { base: location.origin, note: 'Para que entren celulares, arranca el servidor con «npm run start:lan» (misma Wi-Fi).' };
}

function drawQr(canvas, text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const cells = n + 4;
  const scale = Math.max(1, Math.floor((220 * (window.devicePixelRatio || 1)) / cells));
  canvas.width = canvas.height = cells * scale;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#04060d';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) ctx.fillRect((c + 2) * scale, (r + 2) * scale, scale, scale);
}

function onRoom(room) {
  app.room = room;
  app.code = room.code;
  // Mis pilotos: el principal es el que no viene de un mando extra.
  const mine = room.pilots.filter((p) => p.client === app.myId);
  for (const slot of [...app.padPilots.keys()]) if (!mine.some((p) => p.slot === slot)) app.padPilots.delete(slot);
  app.locals = mine.map((p) => ({ slot: p.slot, pad: app.padPilots.get(p.slot) ?? null, main: !app.padPilots.has(p.slot) }));
  const mains = app.locals.filter((l) => l.main);
  mains.slice(1).forEach((l) => { l.main = false; });
  if (room.playing) {
    const inRoster = room.roster?.some((r) => isMine(r.slot));
    app.spectating = !inRoster;
    if (app.screen !== 'play' || room.matchNo !== app.matchNo) {
      app.matchNo = room.matchNo;
      app.snaps = [];
      app.latest = null;
      app.lastIntroSec = null;
      app.clockOffset = null;
      app.preds.clear();
      app.resultsShown = false;
      $('results').hidden = true;
      $('training-results').hidden = true;
      $('results-scroll').hidden = false;
      $('back-lobby').textContent = 'Volver a la sala';
      $('rematch').onclick = () => send({ t: 'rematch' });
      showScreen('play');
      if (room.settings.song && room.settings.song !== 'none') {
        play(() => sfx.stopMusic());
        study.load(room.settings.song);
      } else {
        study.stop();
        play(() => sfx.startMusic(room.settings.mode === 'caos' ? 'chaos' : 'koth'));
      }
      $('study').hidden = !(room.settings.song && room.settings.song !== 'none');
      document.documentElement.classList.toggle('song', !$('study').hidden);
      document.documentElement.classList.toggle('relax', COOP_MODES.includes(room.settings.mode));
      $('toggle-song').hidden = $('study').hidden;
      layoutHud();
      if (app.spectating) toast('Partida en curso: entras como espectador y juegas en la siguiente.', 4000);
    }
    updateResultsButtons();
  } else {
    renderLobby();
    if (app.screen !== 'lobby') {
      play(() => sfx.stopMusic());
      study.stop();
      $('qr-pop').hidden = true;
      $('invite-field').hidden = true;
      $('show-qr').setAttribute('aria-expanded', 'false');
      history.replaceState(null, '', `/?sala=${room.code}`);
      showScreen('lobby');
      if (app.inputDevice === 'pad') focusFirst();
      else $('lobby').scrollTop = 0;
    }
  }
}

function renderLobby() {
  const room = app.room;
  if (!room) return;
  const host = room.host === app.myId;
  $('room-code').textContent = room.code;
  $('pilot-count').textContent = `${room.pilots.length}/${MAX_PILOTS}`;
  $('host-note').textContent = host ? '' : 'elige el anfitrión';
  $('start').disabled = !host;
  $('start').textContent = host ? 'Iniciar partida' : 'Esperando…';
  const s = room.settings;
  const relax = COOP_MODES.includes(s.mode);
  const setChip = (b, selected, enabled) => {
    b.classList.toggle('on', selected);
    b.setAttribute('aria-pressed', String(selected));
    b.disabled = !enabled;
  };
  for (const b of $('set-mode').children) {
    b.hidden = COOP_MODES.includes(b.dataset.value) !== relax;
    setChip(b, b.dataset.value === s.mode, host);
  }
  $('mode-blurb').textContent = MODE_INFO[s.mode].short;
  renderSongChips(room);
  for (const [key, box] of Object.entries(settingsUi)) {
    for (const b of box.children) setChip(b, b.dataset.value === String(s[key]), host && (key !== 'botLevel' || s.bots));
  }
  $('map-blurb').textContent = s.map === 'rotar' ? 'Un mapa distinto en cada ronda.' : getMap(s.map).blurb;
  $('set-map').closest('.setting').hidden = relax;
  $('lobby-options').hidden = relax || !host;
  if (relax || s.song !== 'none') $('song-setting').hidden = false;
  else if ($('song-options').getAttribute('aria-expanded') !== 'true') $('song-setting').hidden = true;

  // Lugares
  const box = $('slots');
  box.innerHTML = '';
  for (let slot = 0; slot < MAX_PILOTS; slot++) {
    const p = room.pilots.find((x) => x.slot === slot);
    const div = document.createElement('div');
    const mine = p && p.client === app.myId;
    div.className = `slot${p ? '' : ' empty'}${mine ? ' mine' : ''}`;
    const cv = document.createElement('canvas');
    const color = s.teams && p ? TEAM_COLORS[p.team] : PILOT_COLORS[slot];
    div.appendChild(cv);
    const who = document.createElement('div');
    who.className = 'who';
    if (p) {
      const pad = app.padPilots.get(slot);
      const tags = [];
      if (p.client === room.host && pad === undefined) tags.push('<span class="badge">ANFITRIÓN</span>');
      if (mine) tags.push(`<span class="badge">${pad !== undefined ? `🎮 ${pad + 1}` : 'TÚ'}</span>`);
      who.innerHTML = `<b style="color:${color}">${escapeHtml(p.name)}${tags.join('')}</b><small>${escapeHtml(SHIP_MODELS.find((m) => m.id === p.ship)?.label ?? '')}${mine && pad !== undefined ? ' · LB/RB nave · B salir' : ''}</small>`;
    } else {
      const useBot = s.bots && !relax;
      who.innerHTML = `<b>${useBot ? 'Bot' : 'Libre'}</b><small>${useBot ? `Se une al empezar (${BOT_LEVEL_LABEL[s.botLevel]})` : 'Invita con el código o el QR'}</small>`;
    }
    div.appendChild(who);
    if (p && s.teams && !relax) {
      const tb = document.createElement('button');
      tb.className = 'slot-team';
      tb.style.color = TEAM_COLORS[p.team];
      tb.textContent = p.team === 'a' ? 'Cian' : 'Coral';
      tb.disabled = !mine;
      tb.onclick = () => send({ t: 'pilot', slot, pilot: { team: p.team === 'a' ? 'b' : 'a' } });
      div.appendChild(tb);
    } else {
      div.appendChild(document.createElement('span'));
    }
    box.appendChild(div);
    if (p) requestAnimationFrame(() => drawShipPreview(cv, p.ship, color, 0));
  }
  const free = MAX_PILOTS - room.pilots.length;
  const padsOn = pads.connected().length;
  $('pad-hint').textContent = free > 0
    ? (padsOn ? `¿Otro mando en esta computadora? Pulsa A en él para sumar un piloto (${free} lugar${free > 1 ? 'es' : ''}).` : 'Conecta mandos para sumar pilotos en esta misma pantalla, o comparte el código.')
    : 'Sala completa.';
  $('lobby-msg').textContent = host
    ? (relax ? 'Comparte la sala para tocar en equipo.' : 'Hasta cuatro pilotos por sala.')
    : 'Esperando al anfitrión.';
}

function renderSongChips(room) {
  const box = $('set-song');
  const list = [{ id: 'none', title: 'Sin canción' }, ...(room.songs ?? [])];
  const key = list.map((x) => x.id).join('|');
  if (box.dataset.key !== key) {
    box.dataset.key = key;
    box.innerHTML = '';
    for (const song of list) {
      const b = document.createElement('button');
      b.className = 'chip';
      b.textContent = song.id === 'none' ? song.title : `🎵 ${song.title}`;
      b.dataset.value = song.id;
      b.onclick = () => changeSetting({ song: song.id });
      box.appendChild(b);
    }
  }
  const cur = list.find((x) => x.id === room.settings.song);
  $('song-blurb').textContent = room.settings.song === 'none'
    ? 'Elige una canción para estudiarla mientras juegas: suena de corrido y ves sección, acordes, cortes, letra y bajo.'
    : `${cur?.title ?? ''} · ${cur?.artist ?? ''}. Los cortes congelan la arena un instante; esquiva justo en el golpe y ganas escudo.`;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ───────────────────────────────────────────────────────────── juego: menú y resultados
$('pause-btn').onclick = () => togglePause();
$('resume').onclick = () => togglePause(false);
function refreshPreferences() {
  for (const id of ['toggle-sound', 'home-sound']) {
    $(id).textContent = sfx.muted ? 'Sonido desactivado' : 'Sonido activado';
    $(id).setAttribute('aria-pressed', String(!sfx.muted));
  }
  $('home-vibration').textContent = app.vibration ? 'Vibración activada' : 'Vibración desactivada';
  $('home-vibration').setAttribute('aria-pressed', String(app.vibration));
}
function toggleSound() {
  play(() => sfx.toggle());
  refreshPreferences();
}
$('toggle-sound').onclick = toggleSound;
$('home-sound').onclick = toggleSound;
$('home-vibration').onclick = () => {
  app.vibration = !app.vibration;
  store.set('vibration', app.vibration);
  refreshPreferences();
};
refreshPreferences();
$('to-lobby').onclick = () => send({ t: 'lobby' });
$('restart-training').onclick = startTraining;
app.showHighway = store.get('highway', false);
app.studyStyle = store.get('studyStyle', 'cae');
renderer.setStudyStyle(app.studyStyle);
const STUDY_STYLES = ['cae', 'fondo', 'orbita', 'panel'];
const STYLE_NAME = {
  cae: 'caen en una pista a la derecha',
  fondo: 'caen en el fondo de la arena',
  orbita: 'vuelan hacia tu nave',
  panel: 'panel arriba →',
};
if (!STUDY_STYLES.includes(app.studyStyle)) app.studyStyle = 'cae';
const styleLabel = () => `🎸 Notas: ${STYLE_NAME[app.studyStyle]}`;
$('toggle-style').onclick = () => {
  app.studyStyle = STUDY_STYLES[(STUDY_STYLES.indexOf(app.studyStyle) + 1) % STUDY_STYLES.length];
  store.set('studyStyle', app.studyStyle);
  renderer.setStudyStyle(app.studyStyle);
  $('toggle-style').textContent = styleLabel();
  layoutHud();
};
$('toggle-highway').onclick = () => {
  app.showHighway = !app.showHighway;
  store.set('highway', app.showHighway);
  layoutHud();
  $('toggle-highway').textContent = `🎼 Pista del bajo en la arena: ${app.showHighway ? 'sí' : 'no'}`;
};
// ── Tu bajo como control (entrada de audio)
const bass = new BassListener();
app.bassOn = false;
app.bassStrict = store.get('bassStrict', true);
const bassLabel = () => `🎸 Tocar con mi bajo: ${app.bassOn ? (bass.active ? 'sí' : '…') : 'no'}`;
$('toggle-bass').onclick = async () => {
  if (app.bassOn) {
    app.bassOn = false;
    await bass.stop();
  } else {
    app.bassOn = true;
    $('toggle-bass').textContent = bassLabel();
    try {
      await bass.start();
      toast(`🎸 Escuchando ${bass.deviceLabel || 'tu bajo'} · retraso ${Math.round(bassSettings.latency * 1000)} ms`, 3500);
    } catch (err) {
      app.bassOn = false;
      toast(`No pude abrir la entrada de audio: ${err.message}. Configúrala en «Configurar mi bajo».`, 6000);
    }
  }
  store.set('bassOnWanted', app.bassOn);
  $('toggle-bass').textContent = bassLabel();
};
$('toggle-strict').onclick = () => {
  app.bassStrict = !app.bassStrict;
  store.set('bassStrict', app.bassStrict);
  $('toggle-strict').textContent = `🎯 Con el bajo cuenta: ${app.bassStrict ? 'la nota y el tiempo' : 'solo el tiempo'}`;
};
$('toggle-song').onclick = () => {
  study.setMuted(!study.muted);
  $('toggle-song').textContent = `🎵 Canción: ${study.muted ? 'no' : 'sí'}`;
};
$('quit').onclick = leaveToHome;
$('back-lobby').onclick = () => send({ t: 'lobby' });
$('results-quit').onclick = leaveToHome;

function togglePause(force) {
  if (app.resultsShown) return;
  app.paused = force ?? !app.paused;
  resetControls();
  $('pause-title').textContent = app.training ? 'Entrenamiento en pausa' : 'Menú de partida';
  $('pause-note').hidden = !!app.training;
  $('restart-training').hidden = !app.training;
  $('toggle-highway').hidden = $('study').hidden || isRelax();
  $('toggle-style').hidden = $('study').hidden;
  $('toggle-bass').hidden = $('study').hidden;
  $('toggle-bass').textContent = bassLabel();
  $('toggle-strict').hidden = $('study').hidden || !app.bassOn;
  $('toggle-strict').textContent = `🎯 Con el bajo cuenta: ${app.bassStrict ? 'la nota y el tiempo' : 'solo el tiempo'}`;
  $('bass-setup').hidden = $('study').hidden;
  $('toggle-style').textContent = styleLabel();
  $('toggle-highway').textContent = `🎼 Pista del bajo en la arena: ${app.showHighway ? 'sí' : 'no'}`;
  $('pause').hidden = !app.paused;
  $('to-lobby').hidden = app.room?.host !== app.myId;
  refreshPreferences();
  if (app.paused) focusFirst();
}

function startTraining() {
  if (app.room || app.roomRequest) leaveToHome();
  unlockAudio();
  app.training = new FlightTraining(SHIP_MODELS[app.shipIdx].id);
  app.trainingPad = {};
  app.resultsShown = false;
  app.spectating = false;
  $('study').hidden = true;
  $('results').hidden = true;
  document.documentElement.classList.remove('song', 'relax');
  document.documentElement.classList.add('training');
  showScreen('play');
  play(() => sfx.startMusic('koth'));
}

function showTrainingResults() {
  const time = app.training.elapsed;
  const saved = store.get('trainingBest', null);
  const best = Number.isFinite(saved) && saved > 0 ? Math.min(saved, time) : time;
  store.set('trainingBest', best);
  const format = (value) => `${value.toFixed(1).replace('.', ',')} s`;
  $('training-time').textContent = format(time);
  $('training-record').textContent = format(best);
  $('results-title').innerHTML = '<span>Vuelo completado</span><small>Balizas, drones, esquiva y captura</small>';
  $('results-note').textContent = time < (saved || Infinity) ? 'Nuevo récord personal.' : '';
  $('results-scroll').hidden = true;
  $('training-results').hidden = false;
  $('results-actions').classList.add('two-actions');
  $('back-lobby').hidden = true;
  $('rematch').hidden = false;
  $('rematch').textContent = 'Partida rápida';
  $('rematch').onclick = quickPlay;
  $('results').hidden = false;
  $('pause-btn').hidden = true;
  app.resultsShown = true;
  resetControls();
  focusFirst();
}

function trainingTick() {
  if (!app.training || !canFly()) return;
  const origin = renderer.toScreen(app.training.ship.x, app.training.ship.y);
  const events = app.training.step(readPrimary(app.trainingPad, origin, false));
  for (const e of events) {
    if (e.type === 'shoot') play(() => sfx.shoot('auto', {}));
    else if (e.type === 'dash') {
      renderer.ring(e.x, e.y, '#d6fb59', 48, 0.32, 3);
      play(() => sfx.dash());
      feedback(0, 65, 0.23);
    } else if (e.type === 'hit') {
      renderer.burst(e.x, e.y, '#ffcfb6', 10, 220, 0.25);
      play(() => sfx.hit());
    } else if (e.type === 'break') {
      renderer.burst(e.x, e.y, '#ff9f84', 33, 330, 0.55);
      renderer.ring(e.x, e.y, '#ffb698', 65, 0.42, 3);
      play(() => sfx.explosion());
    } else if (e.type === 'complete') {
      play(() => sfx.win());
      feedback(0, 210, 0.5);
      showTrainingResults();
    } else if (e.type === 'checkpoint') {
      renderer.ring(e.x, e.y, '#d6fb59', e.r * 1.7, 0.42, 4);
      play(() => sfx.capture());
    }
  }
}

function updateResultsButtons() {
  const host = app.room?.host === app.myId;
  $('rematch').hidden = !host;
  $('back-lobby').hidden = !host;
  $('results-actions').classList.remove('two-actions');
  $('results-note').textContent = host ? '' : 'Esperando a que el anfitrión elija revancha o vuelva a la sala…';
}

function showRelaxResults(snap) {
  const res = [...(snap.results ?? [])].filter((r) => !r.bot).sort((a, b) => b.score - a.score);
  const tot = study.totals();
  const total = res.reduce((n, r) => n + r.score, 0);
  const pct = (n, d) => (d ? `${n}/${d} · ${Math.round((n / d) * 100)} %` : String(n));
  $('results-title').innerHTML = `<span style="color:#d4ff3a">♪ ${escapeHtml(study.S?.song ?? 'Canción')} completa</span><small>${total.toLocaleString('es-MX')} puntos en equipo · ${MODE_INFO[app.room?.settings.mode]?.label ?? ''}</small>`;
  const ritmo = isRitmo();
  $('results-table').innerHTML = `<tr><th>Piloto</th><th>Puntos</th><th>Notas del bajo</th><th>Golpes</th><th>Mejor combo</th>${ritmo ? '<th>Jefes</th><th>Láser sostenido</th><th>Golpes recibidos</th>' : ''}</tr>${res.map((r) => `
    <tr><td><span class="dot" style="background:${PILOT_COLORS[r.slot]}"></span>${escapeHtml(r.name)}</td>
    <td class="n">${r.score.toLocaleString('es-MX')}</td><td class="n">${pct(r.notes, tot.notes)}</td><td class="n">${pct(r.golpes, tot.hits)}</td><td class="n">${r.maxCombo}</td>${ritmo ? `<td class="n">${r.bosses ?? 0}</td><td class="n">${r.sustains ?? 0}</td><td class="n">${r.hurts ?? 0}</td>` : ''}</tr>`).join('')}`;
  $('rematch').textContent = 'Otra vez';
}

function showResults(snap) {
  app.resultsShown = true;
  app.paused = false;
  $('pause').hidden = true;
  $('pause-btn').hidden = true;
  resetControls();
  if (isRelax()) {
    showRelaxResults(snap);
    updateResultsButtons();
    $('results').hidden = false;
    focusFirst();
    return;
  }
  $('rematch').textContent = 'Revancha';
  const res = snap.results ?? [];
  const w = snap.w;
  const color = sideColor(w);
  const outcome = app.spectating ? 'Fin de la partida' : mySides().has(w) ? 'Victoria' : 'Derrota';
  $('results-title').innerHTML = `<span style="color:${color}">${outcome}</span><small>Ganador: ${escapeHtml(sideName(w))} · ${MODE_INFO[app.room.settings.mode].label}</small>`;
  const rows = [...res].sort((a, b) => (snap.rw[b.side] ?? 0) - (snap.rw[a.side] ?? 0) || b.kills - a.kills);
  const showDamage = MODE_RULES[app.room.settings.mode].hp;
  const showBeats = app.room.settings.song && app.room.settings.song !== 'none';
  $('results-table').innerHTML = `<tr><th>Piloto</th><th>Rondas</th><th>Bajas</th><th>Caídas</th>${showDamage ? '<th>Daño</th>' : ''}${showBeats ? '<th>A tiempo</th>' : ''}</tr>${rows.map((r) => `
    <tr><td><span class="dot" style="background:${app.room.settings.teams ? TEAM_COLORS[r.team] : PILOT_COLORS[r.slot]}"></span>${escapeHtml(r.name)}${r.bot ? ' <span class="badge">BOT</span>' : ''}</td>
    <td class="n">${snap.rw[r.side] ?? 0}</td><td class="n">${r.kills}</td><td class="n">${r.deaths}</td>${showDamage ? `<td class="n">${Math.round(r.damage)}</td>` : ''}${showBeats ? `<td class="n">${r.beats ?? 0}</td>` : ''}</tr>`).join('')}`;
  updateResultsButtons();
  $('results').hidden = false;
  focusFirst();
}

// ───────────────────────────────────────────────────────────── snapshots
function serverNow() {
  return performance.now() / 1000 - (app.clockOffset ?? 0);
}

function onSnapshot(snap) {
  const matchNo = app.matchNo;
  const code = app.code;
  const showCurrentResults = (data) => {
    if (app.screen === 'play' && app.room?.playing && app.matchNo === matchNo && app.code === code && !app.resultsShown) showResults(data);
  };
  const now = performance.now() / 1000;
  const st = snap.k / 60;
  const sample = now - st;
  if (app.clockOffset === null || sample < app.clockOffset) app.clockOffset = sample;
  else app.clockOffset += (sample - app.clockOffset) * 0.01;
  snap.recv = now;
  app.snaps.push(snap);
  if (app.snaps.length > 30) app.snaps.shift();
  const prev = app.latest;
  app.latest = snap;
  if (snap.results && !app.resultsShown) setTimeout(() => showCurrentResults(snap), 400);
  reconcile(snap, prev);
  for (const ev of snap.ev) handleEvent(ev, snap);
  // Cuenta atrás de la intro
  if (snap.ph === 'intro') {
    const sec = Math.ceil(snap.pt);
    if (sec !== app.lastIntroSec && sec > 0 && sec <= 3) play(() => sfx.tick(false));
    app.lastIntroSec = sec;
  } else {
    app.lastIntroSec = null;
  }
  if (snap.ph === 'end' && !app.resultsShown && prev?.ph !== 'end' && !snap.results) {
    // Resultados de respaldo si se perdió el snapshot que los traía.
    setTimeout(() => showCurrentResults({ ...snap, results: app.room?.roster?.map((r) => ({ ...r, side: sideOf(r), kills: 0, deaths: 0, damage: 0 })) ?? [] }), 800);
  }
}

function shipBase(s) {
  return { x: s.x, y: s.y, vx: s.vx, vy: s.vy, angle: s.a, dashT: s.dt, dashCd: s.dc, dashX: s.dx, dashY: s.dy, knockT: s.kt, stun: s.st, speedMul: s.sm };
}

function predFor(slot) {
  let p = app.preds.get(slot);
  if (!p) {
    p = { ship: null, hist: [], seq: 0, offX: 0, offY: 0, fireCd: 0, mem: {}, bullets: [], alive: false, server: null };
    app.preds.set(slot, p);
  }
  return p;
}

function reconcile(snap, prev) {
  const env = makeEnv(getMap(snap.map), snap.ly);
  const own = new Set();
  for (const b of snap.b) if (isMine(b[5])) own.add(`${b[5]}:${b[6]}:${b[7]}`);
  const now = performance.now() / 1000;
  for (const l of app.locals) {
    const s = snap.sh.find((x) => x.s === l.slot);
    if (!s) continue;
    const P = predFor(l.slot);
    P.server = s;
    P.alive = !!s.al;
    P.hist = P.hist.filter((h) => h.seq > s.ak);
    const base = shipBase(s);
    if (snap.ph === 'play' && s.al) {
      let pend = false;
      for (const h of P.hist) {
        if (h.frozen) { if (h.input.dash) pend = true; continue; }
        stepShip(base, pend ? { ...h.input, dash: true } : h.input, DT, env);
        pend = false;
      }
    } else if (P.hist.length) {
      const last = P.hist[P.hist.length - 1].input;
      if (last.aim !== null) base.angle = last.aim;
    }
    if (P.ship && s.al && prev?.sh.find((x) => x.s === l.slot)?.al) {
      P.offX += P.ship.x - base.x;
      P.offY += P.ship.y - base.y;
      if (Math.hypot(P.offX, P.offY) > 90) { P.offX = 0; P.offY = 0; }
    } else {
      P.offX = 0;
      P.offY = 0;
    }
    P.ship = base;
    // Balas propias predichas
    P.bullets = P.bullets.filter((b) => {
      if (own.has(b.key)) { b.confirmed = true; return true; }
      if (b.confirmed) return false;
      return now - b.born < 0.6;
    });
    if (snap.ph !== 'play') P.bullets = [];
  }
}

// ───────────────────────────────────────────────────────────── eventos
function shipPos(slot) {
  const v = app.view?.ships.find((s) => s.slot === slot);
  if (v) return { x: v.x, y: v.y, color: v.color };
  const s = app.latest?.sh.find((x) => x.s === slot);
  return s ? { x: s.x, y: s.y, color: colorOf(slot) } : null;
}

function colorOf(slot) {
  const p = rosterPilot(slot);
  if (app.room?.settings.teams && p) return TEAM_COLORS[p.team];
  return PILOT_COLORS[slot] ?? '#fff';
}

const CAUSE_TEXT = { crash: '¡ESTRELLADO!', core: 'NÚCLEO', zone: 'ZONA', bomb: '¡BOOM!', shot: '' };

function handleEvent(ev, snap) {
  const mine = ev.s !== undefined && isMine(ev.s);
  const at = ev.x !== undefined ? { x: ev.x, y: ev.y } : ev.s !== undefined ? shipPos(ev.s) : null;
  switch (ev.e) {
    case 'round': {
      for (const P of app.preds.values()) { P.bullets = []; P.hist = []; P.offX = 0; P.offY = 0; }
      renderer.trails.clear();
      const mode = app.room?.settings.mode;
      if (mode === 'ritmo') banner(study.S ? `♫ ${study.S.song}` : 'RITMO', 'Tocar a tiempo es tu arma: cada nota dispara, cada golpe revienta todo. Cada sección trae un minijuego.', 3.2, '#ff5cd6');
      else if (mode === 'relax') banner(study.S ? `♪ ${study.S.song}` : 'RELAX', 'Toca ♪ con los gatillos (RT / LT) cuando cada nota cruce la línea · los golpes valen más', 3.2, '#d4ff3a');
      else banner(`RONDA ${ev.n}`, `${MAP_LABEL[ev.map]} · ${MODE_INFO[mode]?.short ?? ''}`, 3.2, '#3ff2ff');
      break;
    }
    case 'golpe': {
      // Golpes en ráfaga: solo un temblor leve; el destello, para los importantes.
      if (renderer.motion.matches) break;
      if (ev.b === 0) { renderer.shake(2); break; }
      const f = $('flash');
      f.classList.add('on');
      requestAnimationFrame(() => requestAnimationFrame(() => f.classList.remove('on')));
      renderer.shake(5);
      break;
    }
    case 'tap': {
      if (ev.k === 0) break;
      const pos = shipPos(ev.s);
      if (pos && ev.p) renderer.floatText(pos.x + 18, pos.y - 50, `+${ev.p}${ev.c >= 8 ? ` ×${(1 + Math.floor(ev.c / 8) * 0.5).toFixed(1)}` : ''}`, ev.k === 2 ? '#ff8a2a' : '#3ff2ff');
      if (!mine && pos) renderer.ring(pos.x, pos.y, ev.k === 2 ? '#ff8a2a' : '#d4ff3a', 34, 0.3, 2);
      if (ev.k === 2 && mine) play(() => sfx.shield(null));
      break;
    }
    case 'juego': {
      const G = RHYTHM_GAMES[ev.g];
      if (G) banner(`${G.icon} ${G.label.toUpperCase()}`, `${ev.l ? `${ev.l} · ` : ''}${G.tip}`, 2.6, G.color);
      break;
    }
    case 'boss':
      play(() => sfx.pickup('laser', {}));
      renderer.shake(4);
      if (ev.l > 1) banner(`✪ JEFE NIVEL ${ev.l}`, 'Más fuerte: notas y golpes a tiempo', 1.8, '#ff5cd6');
      break;
    case 'bossRing':
      renderer.ring(ev.x, ev.y, '#ff5cd6', 110, 0.4, 4);
      break;
    case 'bossDown':
      renderer.burst(ev.x, ev.y, '#ff5cd6', 80, 520, 1.1);
      renderer.burst(ev.x, ev.y, '#ffffff', 30, 320, 0.7);
      renderer.ring(ev.x, ev.y, '#ff5cd6', 220, 0.8, 8);
      renderer.floatText(ev.x, ev.y - 40, `¡JEFE ABAJO! +${ev.p}`, '#ff5cd6');
      play(() => sfx.explosion(null, 2, 1));
      renderer.shake(12);
      break;
    case 'bossGone':
      renderer.floatText(ev.x, ev.y - 30, 'se escapó…', '#c9a0ff');
      break;
    case 'laserOn': {
      const pos = shipPos(ev.s);
      play(() => sfx.shoot('laser', { at: mine ? null : pos, remote: !mine }));
      if (pos) renderer.floatText(pos.x, pos.y - 84, mine ? '¡MANTÉN!' : 'LÁSER', '#ff8a2a');
      if (mine) renderer.shake(6);
      break;
    }
    case 'laserOff': {
      const pos = shipPos(ev.s);
      if (!pos) break;
      if (ev.k === 'full') {
        renderer.floatText(pos.x, pos.y - 56, `¡SOSTENIDO! +${ev.p}`, '#d4ff3a');
        renderer.ring(pos.x, pos.y, '#d4ff3a', 80, 0.5, 5);
        if (mine) play(() => sfx.streak(2));
      } else if (ev.k === 'suelta') {
        renderer.floatText(pos.x, pos.y - 56, `soltaste al ${ev.f} %`, '#ffb070');
      }
      break;
    }
    case 'ouch': {
      const pos = shipPos(ev.s);
      if (pos) renderer.floatText(pos.x, pos.y - 40, '¡AUCH! combo 0', '#ff5a6e');
      break;
    }
    case 'pts':
      renderer.floatText(ev.x, ev.y - 10, `+${ev.p}`, '#ffffff');
      break;
    case 'aTiempo': {
      const pos = shipPos(ev.s);
      if (pos) {
        renderer.ring(pos.x, pos.y, '#3ff2ff', 60, 0.5, 5);
        renderer.floatText(pos.x, pos.y - 34, ev.k > 1 ? `¡A TIEMPO! ×${ev.k}` : '¡A TIEMPO!', '#3ff2ff');
      }
      if (mine) play(() => sfx.pickup('shield', {}));
      break;
    }
    case 'go':
      banner('¡YA!', '', 0.8, '#d4ff3a');
      play(() => sfx.tick(true));
      break;
    case 'shot':
      if (isRitmo() && at) play(() => sfx.shoot('auto', { at: mine ? null : at, remote: !mine, n: ev.n }));
      else if (!mine && at) play(() => sfx.shoot(ev.b ? 'ricochet' : 'auto', { at, remote: true, n: ev.n }));
      break;
    case 'laser':
      renderer.beam(ev.x, ev.y, ev.a, ev.l, CAPSULES.laser.color);
      play(() => sfx.shoot('laser', { at: mine ? null : at, remote: !mine }));
      if (mine) renderer.shake(3);
      break;
    case 'nova':
      renderer.ring(ev.x, ev.y, '#ffffff', ev.r, 0.5, 6);
      renderer.burst(ev.x, ev.y, colorOf(ev.s), 40, 420, 0.7);
      play(() => sfx.explosion(at, 1.4, 1));
      renderer.shake(mine ? 6 : 3);
      break;
    case 'hit': {
      const pos = shipPos(ev.s);
      if (pos) renderer.burst(pos.x, pos.y, '#ffffff', 8, 200, 0.3);
      play(() => sfx.hit(mine ? null : pos, mine));
      if (mine) {
        renderer.shake(5);
        feedback(ev.s, 110, 0.52);
      } else if (ev.by >= 0 && isMine(ev.by)) {
        if (pos) renderer.ring(pos.x, pos.y, colorOf(ev.by), 34, 0.24, 3);
        feedback(ev.by, 43, 0.15);
      }
      if (ev.p !== undefined && pos) renderer.floatText(pos.x, pos.y - 30, `${ev.p}%`, '#ffb070');
      break;
    }
    case 'death': {
      const color = colorOf(ev.s);
      renderer.burst(ev.x, ev.y, color, 46, 380, 0.9);
      renderer.burst(ev.x, ev.y, '#ffffff', 16, 240, 0.5);
      renderer.ring(ev.x, ev.y, color, 90, 0.6, 4);
      if (CAUSE_TEXT[ev.c]) renderer.floatText(ev.x, ev.y - 26, CAUSE_TEXT[ev.c], color);
      play(() => sfx.death(mine ? null : at, mine));
      renderer.shake(mine ? 10 : 4);
      if (ev.by >= 0 && isMine(ev.by)) play(() => sfx.streak(1));
      break;
    }
    case 'respawn':
      if (at) renderer.ring(at.x, at.y, colorOf(ev.s), 50, 0.5, 3);
      play(() => sfx.respawn(mine ? null : at));
      break;
    case 'pickup': {
      const spec = CAPSULES[ev.k];
      renderer.ring(ev.x, ev.y, ev.g ? '#ffd65a' : spec.color, 40, 0.4, 3);
      renderer.floatText(ev.x, ev.y - 22, `${spec.label}${ev.g ? ' ×2' : ''}`, ev.g ? '#ffd65a' : spec.color);
      play(() => sfx.pickup(spec.sfx, { gold: !!ev.g, at: mine ? null : at, remote: !mine }));
      break;
    }
    case 'shield':
      if (at) renderer.ring(at.x, at.y, CAPSULES.escudo.color, 36, 0.35, 4);
      play(() => sfx.shield(mine ? null : at));
      break;
    case 'dash':
      play(() => sfx.dash(mine ? null : at));
      if (mine) feedback(ev.s, 65, 0.22);
      break;
    case 'bump': {
      const map = getMap(snap.map);
      if (at && map.bumpers.length) {
        let best = 0;
        let bd = Infinity;
        map.bumpers.forEach((b, i) => { const d = Math.hypot(b.x - at.x, b.y - at.y); if (d < bd) { bd = d; best = i; } });
        renderer.bump(best);
      }
      play(() => sfx.bounce(mine ? null : at));
      break;
    }
    case 'spark':
      renderer.burst(ev.x, ev.y, '#9fc4ff', 4, 120, 0.25);
      break;
    case 'rock':
      renderer.burst(ev.x, ev.y, '#a9bce8', 14 - ev.z * 3, 220, 0.6);
      play(() => sfx.rock(2 - ev.z, at));
      break;
    case 'shift':
      play(() => sfx.wallsShift());
      break;
    case 'sudden':
      banner('MUERTE SÚBITA', 'La zona se cierra', 1.8, '#ff5a6e');
      play(() => sfx.siren());
      break;
    case 'hillMove':
      renderer.ring(ev.x, ev.y, '#a8e8df', HILL.radius * 1.3, 0.55, 5);
      play(() => sfx.hillMove());
      break;
    case 'capture':
      play(() => sfx.capture());
      if (snap.h) renderer.ring(snap.h.x, snap.h.y, sideColor(ev.w), snap.h.r * 1.2, 0.55, 4);
      break;
    case 'bomb':
      if (mine) banner('¡TIENES LA BOMBA!', 'Toca a un rival para pasarla', 1.4, '#ffb347');
      play(() => sfx.potatoTick());
      break;
    case 'pass': {
      const pos = shipPos(ev.s);
      if (pos) renderer.ring(pos.x, pos.y, '#ffb347', 40, 0.35, 3);
      play(() => sfx.ram(pos));
      if (mine) banner('¡TE LA PASARON!', '', 0.9, '#ffb347');
      break;
    }
    case 'boom':
      renderer.burst(ev.x, ev.y, '#ffb347', 70, 520, 1);
      renderer.ring(ev.x, ev.y, '#ff3b3b', 150, 0.6, 8);
      renderer.shake(12);
      play(() => sfx.nuke(at));
      break;
    case 'roundEnd': {
      const w = ev.w;
      if (w === null || w === undefined) {
        banner('EMPATE', 'Nadie suma esta ronda', 2.6, '#ffffff');
      } else {
        const name = w === 'a' || w === 'b' ? TEAM_LABEL[w] : sideName(w);
        banner(ev.final ? 'FIN DE LA PARTIDA' : `RONDA PARA ${name.toUpperCase()}`, ev.final ? `Gana ${name}` : pipsText(), 2.8, sideColor(w));
      }
      const sides = mySides();
      if (sides.size && !app.spectating) play(() => (sides.has(w) ? sfx.win() : sfx.lose()));
      break;
    }
    default:
      break;
  }
}

function pipsText() {
  const snap = app.latest;
  if (!snap) return '';
  const target = app.room.settings.rounds;
  return Object.entries(snap.rw).map(([s, n]) => `${sideName(s)} ${'●'.repeat(n)}${'○'.repeat(Math.max(0, target - n))}`).join('   ');
}

function banner(title, sub, seconds, color = '#3ff2ff') {
  $('banner-title').textContent = title;
  $('banner-sub').textContent = sub;
  $('banner').style.setProperty('--bc', color);
  $('banner').classList.add('show');
  app.bannerUntil = performance.now() + seconds * 1000;
}

// ───────────────────────────────────────────────────────────── entrada local
/** Modos cooperativos de estudio (Relax y Ritmo): misma pantalla y resultados. */
const isRelax = () => COOP_MODES.includes(app.room?.settings.mode);
const isRitmo = () => app.room?.settings.mode === 'ritmo';

function readPrimary(memory, origin, songMode) {
  const index = app.mainPad ?? pads.connected().find((pad) => ![...app.padPilots.values()].includes(pad));
  const g = index != null ? pads.read(index, memory, songMode) : null;
  if (g && (Math.hypot(g.mx, g.my) > 0.14 || g.aim !== null || g.fire || g.dash || g.tap)) {
    app.mainPad = index;
    useInput('pad');
  }
  const t = touch.used ? touch.read() : null;
  const keyboard = app.inputDevice === 'desktop' ? desktop.read(origin) : null;
  return renderer.worldInput(mergeInputs(mergeInputs(g, t), keyboard) ?? neutralInput());
}

function gatherInput(local) {
  if ((app.paused || app.resultsShown) && local.main) return neutralInput();
  const P = predFor(local.slot);
  if (local.main) {
    const at = P.ship ? renderer.toScreen(P.ship.x + P.offX, P.ship.y + P.offY) : null;
    return readPrimary(P.mem, at, study.active);
  }
  return renderer.worldInput(pads.read(local.pad, P.mem, study.active) ?? neutralInput());
}

/** Tiempo de canción "presente" (el que simula la predicción). */
function songNow() {
  const snap = app.latest;
  if (!snap?.so) return null;
  return snap.so.t + (serverNow() - snap.k / 60);
}

function localTick() {
  const snap = app.latest;
  if (!snap || app.spectating || snap.ph === 'end') return;
  const env = makeEnv(getMap(snap.map), snap.ly);
  const rows = [];
  const sNow = songNow();
  const frozen = snap.ph === 'play' && sNow !== null && study.active && study.frozenAt(sNow % study.length);
  for (const l of app.locals) {
    const P = predFor(l.slot);
    const raw = gatherInput(l);
    P.seq += 1;
    // ¿La esquiva cayó en un golpe de la canción? Se mide contra lo que suena.
    const beat = raw.dash && study.active && study.onBeat(study.heard(sNow ?? -99)) ? 1 : 0;
    // Toque de ritmo: se juzga contra lo que suena en este dispositivo.
    let tap = 0;
    let sus = 0;
    // Tu bajo (solo el piloto principal): cada ataque se juzga en el instante
    // en que sonó, descontando el retraso calibrado.
    const bassMine = app.bassOn && bass.active && (l.main || app.locals.length === 1);
    if (bassMine) {
      const played = bass.drain();
      if (study.active && snap.ph === 'play') {
        const nowHeard = study.heard(sNow ?? -99);
        for (const nt of played) {
          const tSong = nowHeard - bass.age(nt.t) - bassSettings.latency;
          const j = study.judgeBass(tSong, nt.midi, l.slot, app.bassStrict);
          const pos = shipPos(l.slot);
          if (!j) {
            // Nada que tocar ahí: no castiga, solo muestra lo que sonó.
            if (pos) renderer.floatText(pos.x - 30, pos.y + 40, nt.name, '#8fa0c8');
            continue;
          }
          if (tap) continue; // una por cuadro (dos ataques en 16 ms no existen)
          tap = j.code;
          sus = j.sus ? Math.round(j.sus * 100) / 100 : 0;
          renderer.tapFeedback(j.code);
          if (pos) {
            if (j.wrong) renderer.floatText(pos.x, pos.y - 30, `tocaste ${nt.name.replace(/-?\d+$/, '')} · era ${j.expected.replace(/-?\d+$/, '')}`, '#ff5a6e');
            else renderer.floatText(pos.x, pos.y - 30, j.code >= 20 ? `¡GOLPE! ${j.code % 10 === 2 ? '¡Perfecto!' : 'Bien'}` : `🎸 ${nt.name.replace(/-?\d+$/, '')} ${j.code % 10 === 2 ? '¡Perfecto!' : 'Bien'}`, j.code >= 20 ? '#ff8a2a' : '#d4ff3a');
          }
        }
      }
    }
    if (!tap && raw.tap && study.active && snap.ph === 'play') {
      const j = study.judge(study.heard(sNow ?? -99), l.slot);
      tap = j.code;
      sus = j.sus ? Math.round(j.sus * 100) / 100 : 0;
      if (l.main || app.locals.length === 1) renderer.tapFeedback(j.code);
      const pos = shipPos(l.slot);
      if (pos && j.code !== 9) {
        const label = j.code % 10 === 2 ? '¡Perfecto!' : 'Bien';
        renderer.floatText(pos.x, pos.y - 30, j.code >= 20 ? `¡GOLPE! ${label}` : `${j.note?.n ?? ''} ${label}`, j.code >= 20 ? '#ff8a2a' : '#d4ff3a');
      }
    }
    const row = [l.slot, P.seq, q3(raw.mx), q3(raw.my), raw.aim === null ? null : q3(raw.aim), raw.fire ? 1 : 0, raw.dash ? 1 : 0, beat, tap, raw.hold || (bassMine && bass.sounding) ? 1 : 0, sus];
    rows.push(row);
    const input = sanitizeInput({ mx: row[2], my: row[3], aim: row[4], fire: row[5], dash: row[6] });
    P.hist.push({ seq: P.seq, input, frozen });
    if (P.hist.length > 240) P.hist.shift();
    P.fireCd = Math.max(0, P.fireCd - DT);
    for (const b of P.bullets) if (!stepBullet(b, DT, env)) b.dead = true;
    P.bullets = P.bullets.filter((b) => !b.dead);
    if (!P.ship) continue;
    if (frozen) {
      if (input.dash) P.pendingDash = true;
    } else if (snap.ph === 'play' && P.alive) {
      const inp = P.pendingDash ? { ...input, dash: true } : input;
      P.pendingDash = false;
      const res = stepShip(P.ship, inp, DT, env);
      if (res.dashed) P.dashFx = 0.2;
      predictFire(P, inp, env, l.slot);
    } else if (input.aim !== null) {
      P.ship.angle = input.aim;
    }
  }
  if (rows.length && app.room?.playing) send({ t: 'i', code: app.code, matchNo: app.matchNo, s: rows });
}

function predictFire(P, input, env, slot) {
  const s = P.server;
  if (!input.fire || isRitmo() || P.fireCd > 0 || !s || P.ship.dashT > 0 || P.ship.stun > 0) return;
  if (s.ls > 0) { P.fireCd = 0.42; return; } // el láser lo dibuja el servidor
  const rapid = s.pw[1] > 0;
  const triple = s.pw[0] > 0;
  const limit = triple || rapid ? 16 : BULLET.maxLive;
  if (P.bullets.length >= limit) return;
  P.fireCd = rapid ? RAPID_COOLDOWN : BULLET.cooldown;
  const offsets = triple ? [0, -TRIPLE_SPREAD, TRIPLE_SPREAD] : [0];
  const ship = P.ship;
  offsets.forEach((off, k) => {
    const a = ship.angle + off;
    const nx = Math.cos(a);
    const ny = Math.sin(a);
    const b = {
      key: `${slot}:${P.seq}:${k}`,
      x: ship.x + nx * (SHIP.radius + 4),
      y: ship.y + ny * (SHIP.radius + 4),
      vx: nx * BULLET.speed + ship.vx * BULLET.inherited,
      vy: ny * BULLET.speed + ship.vy * BULLET.inherited,
      life: BULLET.life,
      r: BULLET.radius,
      bounces: s.pw[3] > 0 ? 3 : 0,
      born: performance.now() / 1000,
      confirmed: false,
      owner: slot,
    };
    if (stepBullet(b, DT, env)) P.bullets.push(b);
  });
  play(() => sfx.shoot(s.pw[3] > 0 ? 'ricochet' : 'auto', { n: offsets.length, rapid }));
}

// ───────────────────────────────────────────────────────────── vista interpolada
const INTERP = 0.1;

function buildView(dt) {
  const snaps = app.snaps;
  const latest = app.latest;
  if (!latest) return null;
  const rt = serverNow() - INTERP;
  let a = snaps[0];
  let b = snaps[snaps.length - 1];
  for (let i = snaps.length - 1; i > 0; i--) {
    if (snaps[i - 1].k / 60 <= rt) { a = snaps[i - 1]; b = snaps[i]; break; }
  }
  const ta = a.k / 60;
  const tb = b.k / 60;
  const f = tb > ta ? Math.max(0, Math.min(1.5, (rt - ta) / (tb - ta))) : 1;
  const mode = app.room?.settings.mode ?? 'duelo';
  const teams = !!app.room?.settings.teams;
  const mapNow = getMap(latest.map);
  const view = {
    map: latest.map,
    world: mapSize(mapNow),
    layout: latest.ly,
    layoutT: latest.lt + (serverNow() - latest.k / 60),
    zone: latest.z && b.z && a.z ? { x: lerp(a.z.x, b.z.x, f), y: lerp(a.z.y, b.z.y, f), r: lerp(a.z.r, b.z.r, f) } : latest.z,
    hill: latest.h,
    mode,
    hpMode: MODE_RULES[mode].hp,
    bomb: latest.bm,
    time: performance.now() / 1000,
    localCount: app.locals.length,
    sideColor,
    ships: [],
    bullets: [],
    rocks: [],
    caps: [],
  };
  for (const sb of b.sh) {
    const sa = a.sh.find((x) => x.s === sb.s) ?? sb;
    const p = rosterPilot(sb.s);
    const local = isMine(sb.s) && !app.spectating;
    const P = local ? app.preds.get(sb.s) : null;
    let x = lerp(sa.x, sb.x, f);
    let y = lerp(sa.y, sb.y, f);
    let angle = sa.a + angleDelta(sa.a, sb.a) * Math.min(1, f);
    let vx = sb.vx;
    let vy = sb.vy;
    let dashT = sb.dt;
    if (P?.ship && latest.ph !== 'intro') {
      P.offX *= Math.exp(-14 * dt);
      P.offY *= Math.exp(-14 * dt);
      x = P.ship.x + P.offX;
      y = P.ship.y + P.offY;
      angle = P.ship.angle;
      vx = P.ship.vx;
      vy = P.ship.vy;
      dashT = P.ship.dashT;
    } else if (P?.ship) {
      angle = P.ship.angle;
      x = sb.x;
      y = sb.y;
    }
    const srv = local ? latest.sh.find((x2) => x2.s === sb.s) ?? sb : sb;
    view.ships.push({
      slot: sb.s,
      x, y, vx, vy, angle,
      alive: local ? !!srv.al : !!sb.al,
      wreck: false,
      dashT,
      dashCd: P?.ship?.dashCd ?? srv.dc,
      stun: srv.st,
      hp: srv.hp,
      pct: srv.pc,
      powers: srv.pw,
      laserShots: srv.ls,
      protect: !!srv.pr,
      name: p?.name ?? `P${sb.s + 1}`,
      model: p?.ship ?? 'viper',
      color: teams && p ? TEAM_COLORS[p.team] : PILOT_COLORS[sb.s],
      team: null,
      isLocal: local,
      lz: sb.lz || null,
    });
  }
  // Balas: a la hora interpolada (las propias, predichas, van al presente).
  const mineKeys = new Set();
  for (const P of app.preds.values()) for (const bl of P.bullets) mineKeys.add(bl.key);
  const bt = rt - a.k / 60;
  const env = makeEnv(getMap(a.map), a.ly);
  for (const row of a.sh ? a.b : []) {
    const [id, x, y, vx, vy, owner, seq, k, bounces] = row;
    if (mineKeys.has(`${owner}:${seq}:${k}`)) continue;
    const bb = { x: x + vx * bt, y: y + vy * bt, vx, vy, owner, bounces, color: owner < 0 ? '#ff5cd6' : colorOf(owner), enemy: owner < 0, note: owner >= 0 && isRitmo() };
    if (bb.x < 0 || bb.y < 0 || bb.x > env.w || bb.y > env.h) continue;
    view.bullets.push(bb);
  }
  for (const P of app.preds.values()) {
    for (const bl of P.bullets) view.bullets.push({ x: bl.x, y: bl.y, vx: bl.vx, vy: bl.vy, bounces: bl.bounces, color: colorOf(bl.owner) });
  }
  const hunters = new Set(b.hr ?? []);
  for (const rb of b.r) {
    const ra = a.r.find((x) => x[0] === rb[0]) ?? rb;
    view.rocks.push({ x: lerp(ra[1], rb[1], f), y: lerp(ra[2], rb[2], f), r: rb[3], seed: rb[4], hunter: hunters.has(rb[0]) });
  }
  // Jefe del modo Ritmo
  if (b.bo) {
    const ba = a.bo ?? b.bo;
    view.boss = { x: lerp(ba[0], b.bo[0], f), y: lerp(ba[1], b.bo[1], f), hp: b.bo[2], max: b.bo[3], r: b.bo[4], level: b.bo[5] };
  }
  view.game = latest.gm;
  for (const c of latest.c) view.caps.push({ id: c[0], x: c[1], y: c[2], kind: c[3], gold: !!c[4], life: c[5] });
  // Mapa grande: la cámara sigue a tus naves (o a todas si estás mirando).
  if (mapNow.size) {
    let focus = view.ships.filter((sh) => sh.isLocal && sh.alive);
    if (!focus.length) focus = view.ships.filter((sh) => sh.alive);
    if (focus.length) {
      const xs = focus.map((sh) => sh.x);
      const ys = focus.map((sh) => sh.y);
      view.camera = {
        x: (Math.min(...xs) + Math.max(...xs)) / 2,
        y: (Math.min(...ys) + Math.max(...ys)) / 2,
        spanX: Math.max(...xs) - Math.min(...xs),
        spanY: Math.max(...ys) - Math.min(...ys),
      };
    } else {
      view.camera = { x: view.world.w / 2, y: view.world.h / 2, spanX: 0, spanY: 0 };
    }
  }
  return view;
}

const lerp = (a, b, f) => a + (b - a) * f;

// ───────────────────────────────────────────────────────────── HUD
let hudKey = '';
let objectiveKey = '';
let hudFrame = 0;
const TRAINING_CONTROLS = {
  move: { pad: 'Stick izquierdo', touch: 'Palanca izquierda', desktop: 'WASD' },
  shoot: { pad: 'Stick derecho', touch: 'Palanca derecha', desktop: 'Apunta y haz clic' },
  dash: { pad: 'LB / RB', touch: 'Botón Esquiva', desktop: 'Espacio' },
};

function setObjective(title = '', detail = '', progress = null) {
  const key = `${title}|${detail}`;
  if (objectiveKey !== key) {
    objectiveKey = key;
    const element = $('objective');
    const hidden = !title;
    element.hidden = hidden;
    $('objective-title').textContent = title;
    $('objective-detail').textContent = detail;
    layoutHud();
  }
  $('objective-meter').hidden = progress === null;
  if (progress !== null) $('objective-fill').style.width = `${Math.max(0, Math.min(progress, 1)) * 100}%`;
}

function formatClock(seconds) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function showDashCharge(cooldown) {
  $('dash-cd').style.height = `${Math.max(0, Math.min(cooldown / DASH.cooldown, 1)) * 100}%`;
}

function updateTrainingHud(training) {
  $('hud-round').textContent = 'Entrenamiento';
  $('hud-timer').textContent = formatClock(Math.floor(training.elapsed));
  $('hud-timer').classList.remove('sudden');
  $('hud-map').textContent = '';
  const { title, detail, progress } = training.objective();
  const input = TRAINING_CONTROLS[training.stage]?.[app.inputDevice];
  setObjective(title, [input, detail].filter(Boolean).join(' · '), progress);
  showDashCharge(training.ship.dashCd);
}

/** ¿Se muestra el panel de estudio arriba (pista del bajo)? */
function annotOn() {
  const song = app.room?.settings.song && app.room.settings.song !== 'none';
  return !!song && (isRelax() || app.showHighway);
}

function layoutHud() {
  if (hudFrame) return;
  hudFrame = requestAnimationFrame(() => {
    hudFrame = 0;
    if (app.screen !== 'play') return;
    const annot = annotOn();
    const panel = annot && app.studyStyle === 'panel';
    const width = window.innerWidth;
    const height = window.innerHeight;
    const play = $('play');
    const mode = app.room?.settings.mode;
    const fixedArena = mode && !COOP_MODES.includes(mode) && !getMap(app.latest?.map).size;
    let rails = null;
    if (isTouch && fixedArena && !app.training && !annot && width > height) {
      const css = getComputedStyle(document.documentElement);
      const safe = (edge) => parseFloat(css.getPropertyValue('--safe-' + edge)) || 0;
      rails = mobileArenaRails(width, height, { top: safe('t'), bottom: safe('b'), left: safe('l'), right: safe('r') }, ARENA);
    }
    play.classList.toggle('arena-rails', !!rails);
    if (rails) {
      play.style.setProperty('--arena-rail', rails.rail + 'px');
      renderer.setPanel(null);
      renderer.setInsets(rails.insets, false);
      return;
    }
    const top = Math.max($('hud').getBoundingClientRect().bottom, $('hud-center').getBoundingClientRect().bottom, $('objective').getBoundingClientRect().bottom) + 5;
    const ph = panel ? (height <= 520 ? 86 : 140) : 0;
    const strip = $('study').getBoundingClientRect();
    const portrait = height > width * 1.2;
    const dash = $('dash-btn').getBoundingClientRect();
    const thumbRoom = isTouch && portrait && dash.height ? height - dash.top + 4 : 0;
    renderer.setPanel(panel ? { x: 12, y: top, w: width - 24, h: ph } : null);
    renderer.setInsets({ top: top + ph, bottom: Math.max(thumbRoom, strip.height ? height - strip.top + 3 : 4), left: 1, right: 1 }, portrait && $('study').hidden);
  });
}
window.addEventListener('resize', () => {
  renderer.resize();
  touch.reset();
  if (app.screen === 'play') layoutHud();
});

const MATCH_OBJECTIVES = {
  duelo: 'Sobrevive a la ronda',
  knockout: 'Empuja a tus rivales contra los muros',
  caos: 'Consigue 5 bajas',
  bomba: 'Pasa la bomba antes de que estalle',
};

function updateMatchObjective(snap, settings) {
  if (app.spectating) {
    setObjective('Espectador', 'Entras en la siguiente partida');
  } else if (snap.sd) {
    setObjective('Muerte súbita', 'Permanece dentro de la zona');
  } else if (snap.h && settings.mode === 'colina') {
    const sides = mySides();
    const score = Math.max(0, ...Array.from(sides, (side) => snap.hp[side] ?? 0));
    const target = MODE_RULES.colina.target;
    const name = snap.h.c ? 'Colina disputada'
      : snap.h.o == null ? 'Captura la colina'
      : sides.has(snap.h.o) ? 'Mantén la colina' : 'Recupera la colina';
    const move = snap.h.t > HILL.moveEvery - 3 ? ' · se mueve pronto' : '';
    setObjective(name, `${Math.floor(score)} / ${target} pts${move}`, score / target);
  } else {
    setObjective(MATCH_OBJECTIVES[settings.mode]);
  }
}

function updateHud() {
  const snap = app.latest;
  const room = app.room;
  if (!snap || !room) return;
  const s = room.settings;
  const rules = MODE_RULES[s.mode];
  const target = s.rounds;
  const cards = [];
  for (const sh of snap.sh) {
    const p = rosterPilot(sh.s);
    const side = s.teams ? p?.team : String(sh.s);
    const color = s.teams && p ? TEAM_COLORS[p.team] : PILOT_COLORS[sh.s];
    const local = isMine(sh.s);
    const name = escapeHtml(local && app.locals.length === 1 ? 'Tú' : p?.name ?? '');
    const wins = snap.rw[side] ?? 0;
    const pips = `${'●'.repeat(wins)}${'○'.repeat(Math.max(0, target - wins))}`;
    let stat = '';
    if (COOP_MODES.includes(s.mode)) {
      const mult = 1 + Math.floor((sh.cb ?? 0) / 8) * 0.5;
      cards.push(`<div class="hud-card${local ? ' me' : ''}" style="--c:${PILOT_COLORS[sh.s]}"><span class="nm">${name}</span><span class="pips">${(sh.sc ?? 0).toLocaleString('es-MX')}</span><div class="stat"><span>combo ${sh.cb ?? 0}${mult > 1 ? ` · ×${Math.min(4, mult).toFixed(1)}` : ''}</span></div></div>`);
      continue;
    }
    if (!sh.al && rules.respawn === null) stat = '<span class="short-mobile">Fuera</span>';
    else if (!sh.al) stat = `<span class="short-mobile">Vuelve en ${Math.ceil(sh.rs)} s</span>`;
    else if (s.mode === 'duelo') stat = `<div class="bar"><i style="width:${sh.hp}%"></i></div>`;
    else if (s.mode === 'knockout') stat = `<span class="short-mobile">${sh.pc}%</span>`;
    else if (s.mode === 'colina') {
      const pts = Math.floor(snap.hp[side] ?? 0);
      stat = `<div class="bar"><i style="width:${(pts / rules.target) * 100}%"></i></div><span>${pts}/${rules.target}</span>`;
    } else if (s.mode === 'caos') stat = `<div class="bar"><i style="width:${sh.hp}%"></i></div><span>${snap.rk[side] ?? 0}/${rules.target}</span>`;
    else if (s.mode === 'bomba') stat = snap.bm?.h === sh.s ? `<span>💣 ${Math.ceil(snap.bm.f)} s</span>` : '<span>a salvo</span>';
    if (sh.al && sh.ot > 0 && !rules.hp) stat = `<span style="color:#ff6b7d">¡Fuera de zona!</span>`;
    cards.push(`<div class="hud-card${sh.al ? '' : ' dead'}${local ? ' me' : ''}" style="--c:${color}"><span class="nm">${name}</span><span class="pips">${pips}</span><div class="stat">${stat}</div></div>`);
  }
  const key = cards.join('');
  if (key !== hudKey) {
    const first = !hudKey;
    hudKey = key;
    $('hud-cards').innerHTML = key;
    if (first) layoutHud();
  }
  $('hud-round').textContent = s.mode === 'ritmo' ? RHYTHM_GAMES[snap.gm?.g]?.label ?? 'Ritmo'
    : s.mode === 'relax' ? 'Relax' : `Ronda ${snap.rd}`;
  $('hud-map').textContent = isRelax() ? study.S?.song ?? MAP_LABEL[snap.map] : MAP_LABEL[snap.map];
  const timer = $('hud-timer');
  if (snap.ph === 'intro') timer.textContent = `${Math.ceil(snap.pt)}`;
  else if (snap.sd) timer.textContent = 'Súbita';
  else {
    const left = Math.max(0, Math.ceil(snap.rt - snap.tm - (snap.ph === 'play' ? serverNow() - snap.k / 60 : 0)));
    timer.textContent = formatClock(left);
  }
  timer.classList.toggle('sudden', !!snap.sd);
  updateMatchObjective(snap, s);
  const main = app.locals.find((l) => l.main);
  const P = main ? app.preds.get(main.slot) : null;
  showDashCharge(P?.ship?.dashCd ?? 0);
}

// ───────────────────────────────────────────────────────────── navegación con mando
function activeContainer() {
  if (app.screen === 'play') {
    if (!$('results').hidden) return $('results');
    if (!$('pause').hidden) return $('pause');
    return null;
  }
  if (app.screen === 'home' && app.homePanel) {
    return $('code-picker').hidden ? $(`${app.homePanel}-panel`) : $('code-picker');
  }
  return document.querySelector('.screen.active');
}

function navigables() {
  const box = activeContainer();
  if (!box) return [];
  return [...box.querySelectorAll('[data-nav], .chip, .mode-card, .slot-team')]
    .filter((el) => !el.disabled && !el.closest('[hidden], [inert]') && el.getClientRects().length
      && (el.tagName === 'SUMMARY' || !el.closest('details:not([open])')));
}

function focusFirst() {
  requestAnimationFrame(() => {
    const list = navigables();
    const pref = list.find((el) => el.classList.contains('primary') && !el.disabled) ?? list[0];
    pref?.focus({ preventScroll: false });
  });
}

function moveFocus(dir) {
  const list = navigables();
  if (!list.length) return;
  const cur = document.activeElement;
  if (!list.includes(cur)) {
    (list.find((el) => el.classList.contains('primary')) ?? list[0]).focus();
    return;
  }
  const r0 = cur.getBoundingClientRect();
  const c0 = { x: r0.left + r0.width / 2, y: r0.top + r0.height / 2 };
  let best = null;
  let bestScore = Infinity;
  for (const el of list) {
    if (el === cur) continue;
    const r = el.getBoundingClientRect();
    const c = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    const dx = c.x - c0.x;
    const dy = c.y - c0.y;
    let main;
    let cross;
    if (dir === 'up') { main = -dy; cross = Math.abs(dx); }
    else if (dir === 'down') { main = dy; cross = Math.abs(dx); }
    else if (dir === 'left') { main = -dx; cross = Math.abs(dy); }
    else { main = dx; cross = Math.abs(dy); }
    if (main <= 4) continue;
    const score = main + cross * 2.2;
    if (score < bestScore) { bestScore = score; best = el; }
  }
  if (best) {
    best.focus();
    best.scrollIntoView({ block: 'nearest' });
    play(() => sfx.tick(false));
  }
}

pads.on((ev) => {
  if (ev.type === 'connect') {
    toast(`Mando ${ev.index + 1} conectado`);
    updateDeviceStatus();
    if (app.screen === 'lobby') renderLobby();
    return;
  }
  if (ev.type === 'disconnect') {
    toast(`Mando ${ev.index + 1} desconectado`);
    if (app.mainPad === ev.index) {
      app.mainPad = null;
      useInput(isTouch ? 'touch' : 'desktop');
    }
    updateDeviceStatus();
    return;
  }
  if (ev.type !== 'press') return;
  document.documentElement.classList.add('pad-nav');
  const padPilot = [...app.padPilots.entries()].find(([, pad]) => pad === ev.index);
  // Mandos de pilotos extra: en la sala cambian su nave o se retiran.
  if (padPilot) {
    const [slot] = padPilot;
    if (app.screen === 'lobby' && app.room) {
      const p = app.room.pilots.find((x) => x.slot === slot);
      if (ev.button === BTN.LB || ev.button === BTN.RB) {
        const idx = SHIP_MODELS.findIndex((m) => m.id === p?.ship);
        const next = SHIP_MODELS[(idx + (ev.button === BTN.RB ? 1 : -1) + SHIP_MODELS.length) % SHIP_MODELS.length];
        send({ t: 'pilot', slot, pilot: { ship: next.id } });
      } else if (ev.button === BTN.B) {
        send({ t: 'removePilot', slot });
        app.padPilots.delete(slot);
      } else if (ev.button === BTN.X && app.room.settings.teams && p) {
        send({ t: 'pilot', slot, pilot: { team: p.team === 'a' ? 'b' : 'a' } });
      }
    }
    return;
  }
  if (app.mainPad === null) app.mainPad = ev.index;
  if (ev.index !== app.mainPad) {
    // Un mando nuevo en la sala: pulsa A para sumarse como piloto.
    if (app.screen === 'lobby' && ev.button === BTN.A && app.room && app.room.pilots.length < MAX_PILOTS && !app.pendingPads.includes(ev.index)) {
      app.pendingPads.push(ev.index);
      const n = app.locals.length + 1;
      send({ t: 'addPilot', pilot: { name: `Mando ${ev.index + 1}`, ship: SHIP_MODELS[(app.shipIdx + n * 3) % SHIP_MODELS.length].id, pad: ev.index } });
      play(() => sfx.respawn());
    }
    return;
  }
  // Mando principal
  useInput('pad');
  if (app.screen === 'play' && $('pause').hidden && $('results').hidden) {
    if (ev.button === BTN.START || ev.button === BTN.BACK) togglePause(true);
    return;
  }
  if (app.screen === 'play' && !$('pause').hidden && (ev.button === BTN.START || ev.button === BTN.B)) { togglePause(false); return; }
  if (app.screen === 'lobby') {
    if (ev.button === BTN.START && app.room?.host === app.myId) { send({ t: 'start' }); return; }
    if (ev.button === BTN.LB || ev.button === BTN.RB) { cycleShip(ev.button === BTN.RB ? 1 : -1); return; }
  }
  if (app.screen === 'home' && (ev.button === BTN.LB || ev.button === BTN.RB)) { cycleShip(ev.button === BTN.RB ? 1 : -1); return; }
  if (app.screen === 'home' && !app.homePanel && ev.button === BTN.START) { quickPlay(); return; }
  if (ev.button === BTN.A) {
    const el = document.activeElement;
    if (el && navigables().includes(el)) {
      if (el.id === 'code') {
        $('code-picker').hidden = false;
        $('code-keys').firstElementChild?.focus();
      } else if (el.tagName !== 'INPUT') el.click();
    } else focusFirst();
  } else if (ev.button === BTN.B) {
    if (!$('code-picker').hidden) finishCodeEntry();
    else if (app.homePanel) showHomePanel(null);
    else activeContainer()?.querySelector('[data-back]')?.click();
  }
});

function updateDeviceStatus() {
  const connected = pads.connected().length > 0;
  const status = $('device-status');
  status.textContent = connected ? 'Mando conectado' : isTouch ? 'Controles táctiles' : 'Compatible con mando';
  status.classList.toggle('connected', connected);
}
updateDeviceStatus();

window.addEventListener('pointerdown', (e) => {
  document.documentElement.classList.remove('pad-nav');
  if (e.pointerType === 'touch') useInput('touch');
});
window.addEventListener('keydown', (e) => {
  document.documentElement.classList.remove('pad-nav');
  if (e.key === 'Escape') {
    if (!$('code-picker').hidden) finishCodeEntry();
    else if (app.homePanel) showHomePanel(null);
    else if (app.screen === 'play' && !app.resultsShown) togglePause();
  }
  if (e.key !== 'Tab' || (!app.homePanel && !app.paused && !app.resultsShown)) return;
  const list = navigables();
  const current = list.indexOf(document.activeElement);
  if (list.length && (current < 0 || (e.shiftKey ? current === 0 : current === list.length - 1))) {
    e.preventDefault();
    (e.shiftKey ? list.at(-1) : list[0]).focus();
  }
});
window.addEventListener('blur', () => {
  resetControls();
  if (app.training && canFly()) togglePause(true);
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return;
  resetControls();
  if (app.training && canFly()) togglePause(true);
});
$('play').addEventListener('contextmenu', (e) => { if (canFly()) e.preventDefault(); });

// ───────────────────────────────────────────────────────────── bucle principal
let last = performance.now();
let acc = 0;
let hudT = 0;
let previewT = 0;
let previewPhase = 0;

function frame(nowMs) {
  const dt = Math.min(0.1, (nowMs - last) / 1000);
  last = nowMs;
  pads.poll();

  if (app.screen !== 'play' || !$('pause').hidden || !$('results').hidden) {
    const idx = app.mainPad ?? pads.connected()[0];
    if (idx !== undefined && idx !== null) {
      const dir = pads.navDirection(idx, nowMs);
      if (dir) {
        useInput('pad');
        document.documentElement.classList.add('pad-nav');
        moveFocus(dir);
      }
    }
  }

  if (app.screen === 'home') {
    previewPhase += dt;
    previewT -= dt;
    if (previewT <= 0) {
      previewT = 1 / 30;
      drawShipPreview($('hangar-canvas'), SHIP_MODELS[app.shipIdx].id, PILOT_COLORS[0], renderer.motion.matches ? 0 : previewPhase, true);
    }
  } else if (app.screen === 'play') {
    acc += dt;
    let steps = 0;
    while (acc >= DT && steps < 6) {
      acc -= DT;
      steps += 1;
      if (app.training) trainingTick();
      else localTick();
    }
    if (steps >= 6) acc = 0;
    const view = app.training ? app.training.view(nowMs / 1000) : buildView(dt);
    app.view = view;
    if (study.active && app.latest?.so) {
      // El audio sigue la hora interpolada: lo que oyes coincide con lo que ves.
      const snap = app.latest;
      const t = snap.so.t + (serverNow() - INTERP - snap.k / 60);
      const running = snap.so.run !== 0 && snap.ph !== 'end';
      study.sync(t, running && !study.muted);
      const heard = running ? study.heard(((t % study.length) + study.length) % study.length) : Math.max(0, t);
      study.render(heard);
      if (view) {
        const mainSlot = app.locals.find((l) => l.main)?.slot ?? app.locals[0]?.slot ?? null;
        view.music = study.musicState(heard, 4, mainSlot);
        view.musicSlot = mainSlot;
        view.annot = isRelax() || app.showHighway;
      }
    }
    renderer.bassInfo = app.bassOn && bass.active ? { tuner: bass.tuner, level: bass.level, sounding: bass.sounding } : null;
    if (view) {
      renderer.draw(view, dt);
      const me = view.ships.find((s) => s.isLocal);
      play(() => sfx.setListener(me ? me.x : 640, me ? me.y : 400, null));
    }
    hudT -= dt;
    if (hudT <= 0) {
      hudT = 1 / 15;
      if (app.training) updateTrainingHud(app.training);
      else updateHud();
    }
    if (performance.now() > app.bannerUntil) $('banner').classList.remove('show');
  }
  requestAnimationFrame(frame);
}

renderer.setInsets({ top: 0 });
window.orbitHill = app; // depuración desde la consola
window.orbitStudy = study;
window.orbitTouch = touch;
window.orbitBass = bass;
connect();
requestAnimationFrame(frame);
