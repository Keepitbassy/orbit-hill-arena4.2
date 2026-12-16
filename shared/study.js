// Orbit Hill — canciones de estudio (formato v2).
//
// Todas las anotaciones guardan su instante en SEGUNDOS del audio (`t`), así
// quedan pegadas a la música aunque cambie la cuadrícula de compases. La
// cuadrícula (`grid`) solo sirve para nombrar compás y tiempo, ajustar al
// pulso y contar hacia los avisos; se define con anclas («este es el 1»), de
// modo que una anacrusa queda antes del compás 1.
//
// `xmlGrid` es la cuadrícula propia de la partitura MusicXML (la de Moises):
// se usa solo para saber qué compases de la partitura mostrar en cada momento.
//
// Módulo PURO: lo usan el servidor, el juego, el visor y el editor.

export const VERSION = 2;

export const KINDS = Object.freeze(['intro', 'cuerpo', 'estribillo', 'interludio', 'coro', 'pregon', 'bloque', 'bomba', 'corte', 'final']);
export const KIND_COLOR = Object.freeze({
  intro: '#7fa6ff', cuerpo: '#3ff2ff', estribillo: '#ffc23d', interludio: '#9fb4d8',
  coro: '#d4ff3a', pregon: '#a8e070', bloque: '#ff8a2a', bomba: '#ff5cd6', corte: '#ff5a6e', final: '#b38cff',
});
export const KIND_LABEL = Object.freeze({
  intro: 'Intro', cuerpo: 'Cuerpo', estribillo: 'Estribillo', interludio: 'Interludio', coro: 'Coro · montuno',
  pregon: 'Pregón', bloque: 'Bloque', bomba: 'Bomba', corte: 'Corte', final: 'Final',
});
export const CUE_TYPES = Object.freeze(['corte', 'atencion', 'cambio']);
export const CUE_LABEL = Object.freeze({ corte: 'Corte', atencion: 'Atención / golpe', cambio: 'Cambio' });

/** Golpes del juego: avisos que congelan la arena un instante. */
export const HIT_TYPES = Object.freeze(['corte', 'atencion']);
/** Ventana (segundos) para que una esquiva cuente "a tiempo" con un golpe. */
export const ON_BEAT_WINDOW = 0.15;
/** Duración del congelado de la arena en cada golpe. */
export const HIT_STOP = 0.35;
/** Pasos por tiempo en las figuras de bajo (4 = dieciseisavos, 8 = fusas). */
export const STEPS_PER_BEAT = 4;
export const figureRes = (f) => (f.res === 8 ? 8 : STEPS_PER_BEAT);
export const figureSteps = (S, f) => f.measures * S.grid.beats * figureRes(f);

// ───────────────────────────────────────────────────────── cuadrícula
/** Duración de un tiempo en segundos. */
export const beatDur = (g) => 60 / g.bpm;
/**
 * Cambios de compás: `g.meters` = [{ m, beats }] (desde el compás m, cada
 * compás tiene `beats` negras; p. ej. un 6/4 en medio de un 4/4). Sin
 * `meters`, todos los compases tienen `g.beats`.
 */
function meterList(g) {
  return (g.meters ?? []).filter((x) => x.m > 1).sort((a, b) => a.m - b.m);
}
/** Negras desde el inicio del compás 1 hasta el inicio del compás `m`. */
export function measureStart(g, m) {
  if (m <= 1 || !g.meters?.length) return (m - 1) * g.beats;
  let abs = 0;
  let cur = 1;
  let beats = g.beats;
  for (const x of meterList(g)) {
    if (x.m >= m) break;
    abs += (x.m - cur) * beats;
    cur = x.m;
    beats = x.beats;
  }
  return abs + (m - cur) * beats;
}
/** Tiempos que tiene el compás `m`. */
export function measureBeats(g, m) {
  let beats = g.beats;
  for (const x of meterList(g)) if (x.m <= m) beats = x.beats;
  return beats;
}
/** Compás y tiempo para `abs` negras desde el inicio del compás 1. */
export function measureAt(g, abs) {
  if (abs < 0 || !g.meters?.length) {
    const m = Math.floor(abs / g.beats) + 1;
    return { m, beat: abs - (m - 1) * g.beats };
  }
  let m = 1;
  let start = 0;
  let beats = g.beats;
  const list = meterList(g);
  for (const x of list) {
    const end = start + (x.m - m) * beats;
    if (abs < end) break;
    start = end;
    m = x.m;
    beats = x.beats;
  }
  const k = Math.floor((abs - start) / beats + 1e-9);
  return { m: m + k, beat: abs - start - k * beats };
}
/** ¿`abs` (negras desde el compás 1) cae en el 1 de un compás? */
export function isDownbeat(g, abs) {
  const p = measureAt(g, abs);
  return Math.abs(p.beat) < 1e-6 || Math.abs(p.beat - measureBeats(g, p.m)) < 1e-6;
}
/** Segundos en que cae el tiempo `beat` (0 = tiempo 1) del compás `m`. */
export function gridTime(g, m, beat = 0) {
  return g.t1 + (measureStart(g, m) - measureStart(g, g.first ?? 1) + beat) * beatDur(g);
}
/**
 * Cambios de compás escritos en un MusicXML (DOM ya parseado). Si la
 * cuadrícula no trae `meters`, se completan con estos para que las notas
 * después de un 6/4, un 2/4, etc. caigan donde son.
 */
export function metersFromXml(doc, g) {
  if (!doc || !g || g.meters?.length) return g;
  const list = [];
  doc.querySelector('part')?.querySelectorAll(':scope > measure').forEach((measure, idx) => {
    const time = measure.querySelector(':scope > attributes > time');
    if (!time) return;
    const beats = Number(time.querySelector('beats')?.textContent);
    const type = Number(time.querySelector('beat-type')?.textContent) || 4;
    if (beats) list.push({ m: idx + 1, beats: (beats * 4) / type });
  });
  const changes = list.filter((x, i) => i > 0 && x.beats !== list[i - 1].beats);
  if (changes.length) g.meters = changes;
  return g;
}
/** Compás, tiempo (fraccionario, 0 = tiempo 1) y tiempo absoluto en `t`. */
export function gridPos(g, t) {
  let abs = (t - g.t1) / beatDur(g) + measureStart(g, g.first ?? 1);
  // Los tiempos se guardan con 3 decimales: absorbe ese redondeo.
  const r = Math.round(abs * 4) / 4;
  if (Math.abs(abs - r) < 0.01) abs = r;
  const { m, beat } = measureAt(g, abs);
  return { m, beat, abs };
}
/** Redondea `t` al múltiplo de `div` tiempos más cercano (div 0 = libre). */
export function snap(g, t, div) {
  if (!div) return t;
  const unit = beatDur(g) * div;
  return g.t1 + Math.round((t - g.t1) / unit) * unit;
}
/** Texto «c. 12 · t. 3» (y «anacrusa» antes del compás inicial). */
export function posLabel(g, t) {
  const p = gridPos(g, t);
  const beat = Math.floor(p.beat + 1e-6) + 1;
  const frac = p.beat - Math.floor(p.beat + 1e-6);
  const sub = Math.abs(frac - 0.5) < 0.13 ? 'y' : '';
  if (p.m < (g.first ?? 1)) return `anacrusa · t. ${beat}${sub}`;
  return `c. ${p.m} · t. ${beat}${sub}`;
}

/**
 * Ancla: «en el segundo `t` cae el tiempo `beat` (0 = tiempo 1) del compás
 * `m`». Sirve para anacrusas: si el bajo entra en el 4, se ancla esa nota
 * como tiempo 4 del compás 1. Con una sola ancla se mueve la cuadrícula; con
 * dos o más se ajusta además el tempo.
 */
export function applyAnchors(g, anchors) {
  const list = [...anchors].filter((a) => Number.isFinite(a.t) && Number.isFinite(a.m)).sort((a, b) => a.t - b.t);
  if (!list.length) return g;
  const out = { ...g };
  const pos = (a) => measureStart(out, a.m) - measureStart(out, out.first ?? 1) + (a.beat ?? 0);
  if (list.length >= 2) {
    const a = list[0];
    const b = list[list.length - 1];
    const beatsBetween = pos(b) - pos(a);
    if (beatsBetween > 0 && b.t > a.t) out.bpm = Math.round((60 * beatsBetween / (b.t - a.t)) * 1000) / 1000;
  }
  const a = list[0];
  out.t1 = Math.round((a.t - pos(a) * beatDur(out)) * 1000) / 1000;
  return out;
}

/** Instantes de los tiempos de la cuadrícula entre `from` y `to` (segundos). */
export function beatsBetween(g, from, to) {
  const out = [];
  const bd = beatDur(g);
  let k = Math.ceil((from - g.t1) / bd - 1e-6);
  for (;; k++) {
    const t = g.t1 + k * bd;
    if (t >= to) break;
    const abs = k + measureStart(g, g.first ?? 1);
    out.push({ t, downbeat: isDownbeat(g, abs) });
  }
  return out;
}

// ───────────────────────────────────────────────────────── formato
/** Convierte cualquier versión a v2 (la v1 guardaba compás + tiempo). */
export function normalize(raw) {
  const S = JSON.parse(JSON.stringify(raw));
  if (S.version === VERSION && S.grid) {
    S.figures ??= [];
    S.anchors ??= [];
    return S;
  }
  // v1: todo en compás/tiempo sobre la cuadrícula de Moises.
  const tp = S.tempo;
  const v1 = (m, beat = 0) => (((m - 1) * tp.beatsPerMeasure + beat) * 60) / tp.bpm * tp.scale + tp.offset;
  const xmlGrid = { bpm: Math.round((tp.bpm / tp.scale) * 1000) / 1000, beats: tp.beatsPerMeasure, t1: tp.offset, first: 1 };
  const duration = v1(S.measures + 1);
  const out = {
    version: VERSION,
    song: S.song,
    artist: S.artist,
    key: S.key,
    keyNote: S.keyNote,
    feel: tp.feel,
    audio: S.audio,
    bassAudio: S.bassAudio,
    bassXml: S.bassXml,
    source: S.source,
    duration,
    grid: { ...xmlGrid },
    xmlGrid,
    anchors: [],
    sections: S.sections.map((s) => ({
      id: s.id, label: s.label, kind: s.kind, t0: round3(v1(s.from)), t1: round3(v1(s.to + 1)),
      prog: s.prog, bass: s.bass, note: s.note,
    })),
    chords: S.chords.map((c) => ({ t: round3(v1(c.m, c.beat)), chord: c.chord, ...(c.moises ? { moises: c.moises } : {}) })),
    cues: S.cues.map((c) => ({ t: round3(v1(c.m, c.beat)), type: c.type, text: c.text })),
    lyrics: S.lyrics.map((l) => ({ t: round3(v1(l.m)), text: l.text })),
    figures: [],
  };
  return out;
}

export function sortAll(S) {
  const byT = (a, b) => a.t - b.t;
  S.sections.sort((a, b) => a.t0 - b.t0);
  S.chords.sort(byT);
  S.cues.sort(byT);
  S.lyrics.sort(byT);
  S.figures.sort(byT);
  S.anchors.sort(byT);
  return S;
}

export function round3(v) {
  return Math.round(v * 1000) / 1000;
}

// ───────────────────────────────────────────────────────── consultas
export function songLength(S) {
  return S.duration;
}

export function sectionAt(S, t) {
  let cur = null;
  for (const s of S.sections) {
    if (t >= s.t0 && t < s.t1) return s;
    if (s.t0 <= t) cur = s;
  }
  return cur ?? S.sections[0] ?? null;
}

/** Acorde que suena y el siguiente; `beats` = tiempos que faltan. */
export function chordAt(S, t) {
  let cur = null;
  let next = null;
  for (const c of S.chords) {
    if (c.t <= t + 1e-3) cur = c;
    else { next = c; break; }
  }
  return { cur, next, beats: next ? (next.t - t) / beatDur(S.grid) : null };
}

/** Próximo aviso (o el que acaba de pasar, durante `graceBeats`). */
export function nextCue(S, t, graceBeats = 1) {
  const bd = beatDur(S.grid);
  for (const c of S.cues) {
    // Los golpes sueltos («Golpe») ya se ven en la pista: el aviso cuenta hacia lo importante.
    if (isPlainHit(c)) continue;
    const left = (c.t - t) / bd;
    if (left >= -graceBeats) return { ...c, left };
  }
  return null;
}

export function lyricAt(S, t) {
  let cur = null;
  let next = null;
  for (const l of S.lyrics) {
    if (l.t <= t + 0.05) cur = l;
    else { next = l; break; }
  }
  return { cur: cur?.text ?? '', next: next?.text ?? '' };
}

/** Duración de una figura en segundos. */
export function figureLength(S, f) {
  return f.measures * S.grid.beats * beatDur(S.grid);
}

export function figureAt(S, t) {
  for (const f of S.figures) {
    if (t >= f.t - 0.02 && t < f.t + figureLength(S, f)) return f;
  }
  return null;
}

/** Compases de la partitura MusicXML que tocan en `t` (ventana de 2). */
export function xmlWindow(S, t) {
  const g = S.xmlGrid;
  if (!g) return null;
  const p = gridPos(g, t);
  const m = Math.max(1, p.m);
  const from = Math.max(1, m - ((m - 1) % 2));
  return { from, to: from + 1 };
}

/** ¿Es un golpe «suelto» (sin nombre propio)? */
export function isPlainHit(c) {
  return c.type === 'atencion' && /^\s*golpes?\s*$/i.test(c.text ?? '');
}

/**
 * Golpes del juego, en orden y sin duplicados (dos en el mismo instante cuentan
 * como uno). `stop`: si congela la arena un instante. Solo lo hacen los cortes,
 * los golpes con nombre y el primero de una racha; si congelara cada golpe de
 * una ráfaga, el juego se trabaría.
 */
export function hitTimes(S) {
  const out = [];
  for (const c of S.cues) {
    if (!HIT_TYPES.includes(c.type)) continue;
    const prev = out[out.length - 1];
    if (prev && Math.abs(prev.t - c.t) < 0.03) {
      if (prev.text.trim().toLowerCase() === 'golpe' && !isPlainHit(c)) { prev.text = c.text; prev.type = c.type; }
      continue;
    }
    out.push({ t: c.t, text: c.text, type: c.type });
  }
  let last = -Infinity;
  for (const h of out) {
    h.stop = h.type === 'corte' || !isPlainHit(h) || h.t - last > 1.2;
    last = h.t;
  }
  return out;
}

// ───────────────────────────────────────────────────────── notas
const NOTE_RE = /^([A-Ga-g])([#b]?)(-?\d)$/;
const STEP_SEMI = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
/** "F#2" → número MIDI (o null). */
export function noteMidi(name) {
  const m = NOTE_RE.exec(String(name).trim());
  if (!m) return null;
  return (Number(m[3]) + 1) * 12 + STEP_SEMI[m[1].toUpperCase()] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
}
export function cleanNote(name) {
  const m = NOTE_RE.exec(String(name).trim());
  return m ? `${m[1].toUpperCase()}${m[2]}${m[3]}` : null;
}

/**
 * Dibuja una figura de bajo en un canvas 2D: rejilla de dieciseisavos, una
 * barra por nota (altura según la nota) y su nombre. `progress` (0..1)
 * marca por dónde va la canción.
 */
export function drawFigure(ctx, w, h, S, f, progress = -1, opts = {}) {
  const res = figureRes(f);
  const steps = figureSteps(S, f);
  const pad = 6;
  const iw = w - pad * 2;
  const ih = h - pad * 2 - 14;
  const top = pad + 14;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = opts.bg ?? '#0b1126';
  ctx.fillRect(0, 0, w, h);
  ctx.font = '600 11px system-ui, sans-serif';
  ctx.fillStyle = opts.muted ?? '#8fa0c8';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(f.text || 'Figura de bajo', pad, pad + 9);
  for (let s = 0; s <= steps; s++) {
    const x = pad + (s / steps) * iw;
    const measure = s % (S.grid.beats * res) === 0;
    const beat = s % res === 0;
    ctx.strokeStyle = measure ? 'rgba(255,255,255,0.55)' : beat ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.07)';
    ctx.lineWidth = measure ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(x, top);
    ctx.lineTo(x, top + ih);
    ctx.stroke();
  }
  const mids = f.notes.map((n) => noteMidi(n.n)).filter((v) => v !== null);
  const lo = mids.length ? Math.min(...mids) - 1 : 36;
  const hi = mids.length ? Math.max(...mids) + 1 : 48;
  const span = Math.max(4, hi - lo);
  const color = opts.color ?? '#3ff2ff';
  for (const n of f.notes) {
    const midi = noteMidi(n.n) ?? lo;
    const x = pad + (n.s / steps) * iw;
    const bw = Math.max(6, (n.len / steps) * iw - 2);
    const y = top + ih - ((midi - lo) / span) * ih;
    const bh = Math.max(10, ih / (span + 1));
    const playing = progress >= 0 && progress * steps >= n.s && progress * steps < n.s + n.len;
    ctx.fillStyle = playing ? '#ffffff' : color;
    ctx.globalAlpha = playing ? 1 : 0.85;
    roundRect(ctx, x + 1, y - bh / 2, bw, bh, 3);
    ctx.fill();
    ctx.globalAlpha = 1;
    if (opts.selected === n) {
      ctx.strokeStyle = '#ffc23d';
      ctx.lineWidth = 2.5;
      roundRect(ctx, x, y - bh / 2 - 1.5, bw + 2, bh + 3, 4);
      ctx.stroke();
    }
    ctx.fillStyle = playing ? '#000' : '#04121a';
    ctx.font = `700 ${Math.min(12, bh - 1)}px system-ui, sans-serif`;
    ctx.textBaseline = 'middle';
    if (bw > 16) ctx.fillText(n.n, x + 3, y + 0.5);
    else {
      ctx.fillStyle = color;
      ctx.fillText(n.n, x + 1, y - bh / 2 - 6);
    }
  }
  if (progress >= 0 && progress <= 1) {
    const x = pad + progress * iw;
    ctx.strokeStyle = '#ffc23d';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x, top - 2);
    ctx.lineTo(x, top + ih + 2);
    ctx.stroke();
  }
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
