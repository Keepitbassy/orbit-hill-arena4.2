// Orbit Hill · Arena 4 — mapas tipo arena (cerrados, sin pantalla envolvente).
//
// Módulo PURO compartido por servidor (colisión, IA, reglas) y cliente
// (predicción y dibujo). Coordenadas en unidades de mundo; los muros son
// rectángulos con x,y en el CENTRO. La Ciudadela no forma parte de esta
// versión: son mapas abiertos pensados para 4 pilotos.

import { ARENA } from './constants.js';

const W = ARENA.w;
const H = ARENA.h;
const CX = W / 2;
const CY = H / 2;

/** Rectángulos con su simétrico respecto al centro (mapas justos en 1v1v1v1). */
function mirrored(list) {
  const out = [];
  for (const r of list) {
    out.push(r);
    const m = { x: W - r.x, y: H - r.y, w: r.w, h: r.h };
    if (Math.abs(m.x - r.x) > 1 || Math.abs(m.y - r.y) > 1) out.push(m);
  }
  return out.map(Object.freeze);
}

const CORNER_SPAWNS = Object.freeze([
  { x: 140, y: 130 },
  { x: W - 140, y: H - 130 },
  { x: W - 140, y: 130 },
  { x: 140, y: H - 130 },
].map(Object.freeze));

// En 2 vs 2 el equipo A sale por la izquierda y el B por la derecha.
const TEAM_SPAWNS = Object.freeze({
  a: Object.freeze([CORNER_SPAWNS[0], CORNER_SPAWNS[3]]),
  b: Object.freeze([CORNER_SPAWNS[2], CORNER_SPAWNS[1]]),
});

export const MAPS = Object.freeze([
  Object.freeze({
    id: 'orbita',
    label: 'Órbita abierta',
    blurb: 'Campo abierto con rocas a la deriva que rebotan en los muros.',
    walls: [],
    bumpers: [],
    well: null,
    rocks: 5,
    shift: null,
    shrink: false,
    hills: [{ x: CX, y: CY }, { x: 380, y: 260 }, { x: W - 380, y: H - 260 }, { x: W - 380, y: 260 }, { x: 380, y: H - 260 }],
  }),
  Object.freeze({
    id: 'rebote',
    label: 'Arena de rebote',
    blurb: 'Pilares de neón que despiden naves y desvían balas.',
    walls: [],
    bumpers: [
      { x: CX, y: CY, r: 56 },
      { x: 380, y: 240, r: 38 }, { x: W - 380, y: 240, r: 38 },
      { x: 380, y: H - 240, r: 38 }, { x: W - 380, y: H - 240, r: 38 },
    ].map(Object.freeze),
    well: null,
    rocks: 0,
    shift: null,
    shrink: false,
    hills: [{ x: CX, y: 160 }, { x: CX, y: H - 160 }, { x: 230, y: CY }, { x: W - 230, y: CY }],
  }),
  Object.freeze({
    id: 'vortice',
    label: 'Vórtice central',
    blurb: 'Un pozo gravitatorio atrae naves y balas; el núcleo quema.',
    walls: mirrored([
      { x: 330, y: CY, w: 28, h: 150 },
      { x: CX, y: 150, w: 150, h: 28 },
    ]),
    bumpers: [],
    well: Object.freeze({ x: CX, y: CY, radius: 400, pull: 620, core: 34, coreDps: 70 }),
    rocks: 0,
    shift: null,
    shrink: false,
    hills: [{ x: 420, y: 250 }, { x: W - 420, y: H - 250 }, { x: W - 420, y: 250 }, { x: 420, y: H - 250 }],
  }),
  Object.freeze({
    id: 'deriva',
    label: 'Campo a la deriva',
    blurb: 'Muros que cambian de sitio cada 15 s (con aviso) y rocas sueltas.',
    walls: [],
    bumpers: [],
    well: null,
    rocks: 3,
    shift: Object.freeze({
      every: 15,
      warn: 2,
      layouts: [
        mirrored([{ x: 430, y: 250, w: 240, h: 28 }, { x: CX, y: CY, w: 28, h: 160 }]),
        mirrored([{ x: 330, y: CY, w: 28, h: 260 }, { x: CX, y: 220, w: 220, h: 28 }]),
        mirrored([{ x: 470, y: 290, w: 190, h: 28 }, { x: 470, y: 540, w: 28, h: 150 }]),
      ],
    }),
    shrink: false,
    hills: [{ x: 210, y: CY }, { x: W - 210, y: CY }, { x: CX, y: 110 }, { x: CX, y: H - 110 }],
  }),
  Object.freeze({
    id: 'encoge',
    label: 'Arena que se encoge',
    blurb: 'La zona segura se cierra desde el inicio de cada ronda. Fuera pierdes casco.',
    walls: mirrored([
      { x: 545, y: 315, w: 46, h: 46 },
      { x: W - 545, y: 315, w: 46, h: 46 },
    ]),
    bumpers: [],
    well: null,
    rocks: 0,
    shift: null,
    shrink: Object.freeze({ from: Math.hypot(CX, CY) + 20, to: 190, seconds: 34 }),
    hills: [{ x: CX, y: CY }, { x: CX - 90, y: CY }, { x: CX + 90, y: CY }, { x: CX, y: CY - 70 }, { x: CX, y: CY + 70 }],
  }),
]);

/**
 * Cosmos: el mapa grande del modo Relax (4 veces el área de una arena). No se
 * elige en la sala: Relax lo usa siempre. La cámara sigue a tu nave.
 */
const CW = W * 2;
const CH = H * 2;
export const COSMOS = Object.freeze({
  id: 'cosmos',
  label: 'Cosmos',
  blurb: 'Mapa grande y abierto con rocas y pilares; la cámara sigue a tu nave.',
  hidden: true,
  size: Object.freeze({ w: CW, h: CH }),
  walls: [],
  bumpers: [
    { x: CW * 0.25, y: CH * 0.3, r: 46 }, { x: CW * 0.75, y: CH * 0.3, r: 46 },
    { x: CW * 0.25, y: CH * 0.7, r: 46 }, { x: CW * 0.75, y: CH * 0.7, r: 46 },
    { x: CW * 0.5, y: CH * 0.15, r: 34 }, { x: CW * 0.5, y: CH * 0.85, r: 34 },
  ].map(Object.freeze),
  well: null,
  rocks: 16,
  shift: null,
  shrink: false,
  hills: [{ x: CW / 2, y: CH / 2 }],
  spawns: [
    { x: CW / 2 - 120, y: CH / 2 - 80 }, { x: CW / 2 + 120, y: CH / 2 - 80 },
    { x: CW / 2 - 120, y: CH / 2 + 80 }, { x: CW / 2 + 120, y: CH / 2 + 80 },
  ].map(Object.freeze),
});

export const MAP_IDS = Object.freeze(MAPS.map((m) => m.id));
export const MAP_CHOICES = Object.freeze(['rotar', ...MAP_IDS]);
export const MAP_LABEL = Object.freeze({ rotar: 'Rotar cada ronda', ...Object.fromEntries(MAPS.map((m) => [m.id, m.label])) });

export function getMap(id) {
  if (id === 'cosmos') return COSMOS;
  return MAPS.find((m) => m.id === id) ?? MAPS[0];
}

/** Tamaño del mundo de un mapa (las arenas normales miden 1280×800). */
export function mapSize(map) {
  return map.size ?? ARENA;
}

/** Muros activos del mapa en un instante (Campo a la deriva cambia de trazado). */
export function activeWalls(map, layout = 0) {
  if (map.shift) return map.shift.layouts[((layout % map.shift.layouts.length) + map.shift.layouts.length) % map.shift.layouts.length];
  return map.walls;
}

/** Entorno de colisión que consume physics.js. */
export function makeEnv(map, layout = 0) {
  const size = map.size ?? ARENA;
  return { w: size.w, h: size.h, walls: activeWalls(map, layout), bumpers: map.bumpers, well: map.well };
}

export function spawnPoints(teams, team) {
  if (teams && (team === 'a' || team === 'b')) return TEAM_SPAWNS[team];
  return CORNER_SPAWNS;
}

export { CORNER_SPAWNS };
