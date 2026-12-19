// Orbit Hill · Arena 4 — constantes compartidas (servidor autoritativo y cliente).
// Versión compacta de Orbit Hill: 4 pilotos como máximo, arenas cerradas
// (sin pantalla envolvente), control de doble stick y partidas por rondas.

export const VERSION = '1.1.0';
export const PROTOCOL = 1;

export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;
export const SNAPSHOT_EVERY = 2;            // 30 snapshots por segundo

export const MAX_PILOTS = 4;
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Arena pequeña y cerrada: ~la mitad del área de la clásica de 8 pilotos. */
export const ARENA = Object.freeze({ w: 1280, h: 800 });

export const PILOT_COLORS = Object.freeze(['#d4ff3a', '#ff5a4e', '#ffc23d', '#b38cff']);
export const PILOT_NAMES = Object.freeze(['Lima', 'Coral', 'Ámbar', 'Violeta']);
export const TEAM_COLORS = Object.freeze({ a: '#3ff2ff', b: '#ff6b5e' });
export const TEAM_LABEL = Object.freeze({ a: 'Equipo Cian', b: 'Equipo Coral' });

// La nave sigue al stick izquierdo (movimiento omnidireccional) y el morro
// apunta hacia el stick derecho. `radius` lo usa también ship-models.js.
export const SHIP = Object.freeze({
  radius: 13,
  maxSpeed: 400,
  accel: 2600,          // px/s² hacia la velocidad pedida por el stick
  knockAccel: 420,      // control que queda mientras sales despedido
  knockFriction: 1.6,   // frenado exponencial del vuelo tras un golpe
  wallBounce: 0.45,
  maxHp: 100,
});

export const DASH = Object.freeze({
  speed: 1050,
  time: 0.16,           // invulnerable mientras dura
  cooldown: 1.5,
});

// Direct shots use their own target circle; walls, pickups and hull contact use SHIP.radius.
export const SHIP_HIT_RADIUS = 16;

export const BULLET = Object.freeze({
  speed: 900,
  life: 0.9,
  radius: 4,
  damage: 20,
  cooldown: 0.2,
  inherited: 0.25,
  maxLive: 6,
});

/** Umbral del stick derecho para disparar automáticamente al apuntar. */
export const FIRE_STICK = 0.55;

// ─────────────────────────────────────────────────────────── modos
export const MODES = Object.freeze(['relax', 'ritmo', 'duelo', 'knockout', 'colina', 'caos', 'bomba']);
export const MODE_INFO = Object.freeze({
  relax: {
    label: 'Relax · estudio',
    icon: '♪',
    short: 'Cooperativo y sin daño: la partida dura lo que la canción. Toca las notas del bajo y los golpes cuando cruzan la línea, revienta rocas y sube el combo.',
  },
  ritmo: {
    label: 'Ritmo · minijuegos',
    icon: '♫',
    short: 'Tocar a tiempo ES el juego: cada nota del bajo que tocas dispara, cada golpe revienta todo. Cada sección de la canción trae un minijuego: escucha, lluvia de asteroides o jefe.',
  },
  duelo: {
    label: 'Último en pie',
    icon: '✦',
    short: 'Una vida por ronda. El último piloto (o equipo) vivo gana la ronda.',
  },
  knockout: {
    label: 'Knockout',
    icon: '✸',
    short: 'Sin vida: cada impacto te carga y te lanza más lejos. Estrellarte contra un muro a toda velocidad te saca.',
  },
  colina: {
    label: 'Rey de la colina',
    icon: '◎',
    short: 'Quédate solo en la colina: el primero en sumar 8 puntos gana la ronda. Reapareces a los 2 s.',
  },
  caos: {
    label: 'Caos relámpago',
    icon: '✺',
    short: 'Lluvia de cápsulas y reaparición rápida: 5 bajas ganan la ronda.',
  },
  bomba: {
    label: 'Bomba caliente',
    icon: '●',
    short: 'Pasa la bomba tocando a un rival antes de que estalle. Tus disparos empujan. El último vivo gana.',
  },
});
export const MODE_DEFAULT = 'duelo';
/** Modos cooperativos (sin rondas ni rivales). */
export const COOP_MODES = Object.freeze(['relax', 'ritmo']);

/** Reglas por modo. `roundTime`: segundos antes de la muerte súbita. */
export const MODE_RULES = Object.freeze({
  relax: { lives: Infinity, hp: false, respawn: 1, roundTime: 180, caps: { every: 7, max: 2 }, target: null, coop: true },
  ritmo: { lives: Infinity, hp: false, respawn: 1, roundTime: 180, caps: null, target: null, coop: true, rhythm: true },
  duelo: { lives: 1, hp: true, respawn: null, roundTime: 45, caps: { every: 7, max: 2 }, target: null },
  knockout: { lives: 1, hp: false, respawn: null, roundTime: 50, caps: { every: 8, max: 2 }, target: null },
  colina: { lives: Infinity, hp: true, respawn: 2, roundTime: 60, caps: { every: 9, max: 1 }, target: 8 },
  caos: { lives: Infinity, hp: true, respawn: 1, roundTime: 45, caps: { every: 1.4, max: 6 }, target: 5 },
  bomba: { lives: 1, hp: false, respawn: null, roundTime: 90, caps: null, target: null },
});

export const ROUND_OPTIONS = Object.freeze([2, 3, 5]);
export const ROUNDS_DEFAULT = 3;

export const KNOCKOUT = Object.freeze({
  perHit: 14,           // % de carga por impacto
  base: 330,            // velocidad del empujón con 0 %
  perPct: 8.5,          // +px/s por cada % acumulado
  max: 1500,
  crash: 600,           // velocidad de impacto contra muro que te elimina
  knockTime: 0.75,      // tiempo "en vuelo" (crash posible, poco control)
  grace: 0.35,          // invulnerable tras cada golpe
});

export const HILL = Object.freeze({ radius: 105, perSecond: 1, moveEvery: 12 });

export const BOMB = Object.freeze({
  fuses: [11, 9, 7],    // la mecha se acorta según quedan menos pilotos
  passCooldown: 0.6,
  holderSpeed: 1.15,
  knock: 520,           // empujón de un disparo en Bomba caliente
  stun: 0.25,
  blastRadius: 150,
  nextBombDelay: 1.6,
});

export const ZONE = Object.freeze({
  shrinkTime: 16,       // muerte súbita: la zona se cierra en 16 s
  minRadius: 120,
  dps: 30,
  knockoutOut: 1.2,     // en Knockout/Bomba: segundos fuera para quedar eliminado
});

export const ROUND = Object.freeze({ intro: 3, outro: 3, spawnProtect: 1 });

// ─────────────────────────────────────────────────────────── cápsulas
export const CAPSULES = Object.freeze({
  triple: { label: 'Triple', icon: '⋔', color: '#ffc23d', seconds: 8, sfx: 'spread' },
  rapido: { label: 'Rápido', icon: '»', color: '#ff8a2a', seconds: 7, sfx: 'rapid' },
  escudo: { label: 'Escudo', icon: '◈', color: '#3ff2ff', seconds: 8, sfx: 'shield' },
  rebote: { label: 'Rebote', icon: '↯', color: '#3dffb0', seconds: 9, sfx: 'ricochet' },
  laser: { label: 'Láser', icon: '═', color: '#ff5cd6', shots: 4, sfx: 'laser' },
  nova: { label: 'Nova', icon: '✹', color: '#ffffff', sfx: 'nova' },
  repara: { label: 'Reparar', icon: '✚', color: '#7dff7a', heal: 45, sfx: 'repair' },
});
export const CAPSULE_RADIUS = 16;
export const CAPSULE_LIFE = 14;
export const CAPSULE_POOL = Object.freeze({
  duelo: ['triple', 'rapido', 'escudo', 'rebote', 'laser', 'repara'],
  knockout: ['triple', 'rapido', 'escudo', 'rebote', 'nova'],
  colina: ['triple', 'rapido', 'escudo', 'rebote', 'laser', 'nova', 'repara'],
  caos: ['triple', 'rapido', 'escudo', 'rebote', 'laser', 'nova', 'repara', 'triple', 'rapido', 'laser', 'nova'],
  bomba: [],
  relax: ['triple', 'rapido', 'rebote', 'nova', 'triple', 'rebote'],
  ritmo: [],
});

// ─────────────────────────────────────────────────────────── modo Ritmo
// Cada sección de la canción trae un minijuego (según su tipo).
export const RHYTHM_GAMES = Object.freeze({
  escucha: { label: 'Escucha', icon: '◌', color: '#7fa6ff', tip: 'Tranquilo: escucha y toca. Cada acierto vale doble.' },
  lluvia: { label: 'Lluvia de asteroides', icon: '☄', color: '#3ff2ff', tip: 'Vienen por ti: cada nota que tocas dispara al más cercano.' },
  jefe: { label: 'Jefe', icon: '✪', color: '#ff5cd6', tip: 'Las notas le pegan, los golpes le pegan fuerte. Esquiva sus anillos.' },
});
export const RHYTHM_BY_KIND = Object.freeze({
  intro: 'escucha', interludio: 'escucha', pregon: 'escucha', corte: 'escucha',
  cuerpo: 'lluvia', estribillo: 'lluvia',
  coro: 'jefe', bloque: 'jefe', bomba: 'jefe', final: 'jefe',
});
export const RHYTHM = Object.freeze({
  shotSpeed: 950,
  shotDamage: 45,
  seekRange: 900,
  listenMult: 2,           // Escucha: puntos ×2
  hunterEvery: 2,          // Lluvia: un asteroide cazador cada 2 tiempos
  hunterMax: 9,
  hunterSpeed: 130,
  hurtPenalty: 150,        // puntos que pierdes si algo te golpea (y el combo)
  boss: { r: 64, hp: 40, hpGrow: 0.5, noteDmg: 1, perfectDmg: 2, golpeDmg: 4, ringEvery: 4, ringN: 12, ringSpeed: 210, bonus: 2500 },
  // Láser del golpe (contra el jefe): dura lo que la nota del bajo si lo mantienes.
  laser: { minTime: 0.35, maxTime: 3, dps: 14, perfectMul: 1.3, width: 30, range: 1100, holdGrace: 0.1, fullBonus: 400, ptsPerSec: 250 },
});

// ─────────────────────────────────────────────────────────── ritmo
// Toques de ritmo: el cliente juzga contra lo que suena y manda un código:
//   10+g = nota del bajo, 20+g = golpe (g: 1 bien, 2 perfecto), 9 = fallo.
export const TAP = Object.freeze({
  noteWindow: 0.12,     // ± s para que una nota del bajo cuente
  hitWindow: 0.15,      // ± s para un golpe
  perfect: 0.05,        // ± s para «perfecto»
  notePoints: 100,
  hitPoints: 500,
  perfectBonus: 1.5,
  comboStep: 8,         // cada 8 aciertos seguidos el multiplicador sube 0.5
  maxMult: 4,
  minGapTicks: 4,       // anti-rebote: como mucho un toque cada ~66 ms
});
export const ROCK_POINTS = Object.freeze([50, 75, 100]);
export function comboMult(combo) {
  return Math.min(TAP.maxMult, 1 + Math.floor(combo / TAP.comboStep) * 0.5);
}
export const RAPID_COOLDOWN = 0.09;
export const TRIPLE_SPREAD = 0.2;
export const LASER = Object.freeze({ damage: 55, range: 1500, width: 10, knock: 520 });
export const NOVA = Object.freeze({ radius: 190, damage: 60, knock: 760 });
export const GOLD_CHANCE = 0.12;           // solo en Caos: duración doble

export const BOT_LEVELS = Object.freeze(['facil', 'normal', 'dificil']);
export const BOT_LEVEL_LABEL = Object.freeze({ facil: 'Fácil', normal: 'Normal', dificil: 'Difícil' });
export const BOT_NAMES = Object.freeze(['Lyra', 'Orión', 'Vega', 'Rigel', 'Altair', 'Nashira']);

export const DEFAULT_SETTINGS = Object.freeze({
  mode: MODE_DEFAULT,
  map: 'rotar',
  rounds: ROUNDS_DEFAULT,
  teams: false,
  bots: true,
  botLevel: 'normal',
  song: 'none',
});

export const QUICK_MATCH_SETTINGS = Object.freeze({
  ...DEFAULT_SETTINGS,
  mode: 'colina',
  map: 'orbita',
  rounds: 2,
  botLevel: 'facil',
});

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
