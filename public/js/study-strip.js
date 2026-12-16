// Canción de estudio dentro del juego: audio sincronizado con el reloj del
// servidor, franja con sección / acordes / avisos / letra / bajo, y ayuda para
// saber si una esquiva cayó a tiempo con un golpe de la canción.

import * as St from '/shared/study.js';
import { TAP } from '/shared/constants.js';

const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
/** Color de una nota: el círculo de quintas recorre la rueda de color. */
export function noteColor(name) {
  const m = /^([A-G])([#b]?)/.exec(name ?? '');
  if (!m) return '#3ff2ff';
  const pc = (PC[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + 12) % 12;
  return `hsl(${((pc * 7) % 12) * 30}, 95%, 62%)`;
}

const $ = (id) => document.getElementById(id);

export class StudySong {
  constructor() {
    this.id = null;
    this.S = null;
    this.hits = [];
    this.audio = new Audio();
    this.audio.preload = 'auto';
    this.muted = false;
    this.ready = false;
    this.osmd = null;
    this.scoreKey = '';
    this.primed = false;
    this.lastSync = 0;
    this.bassNotes = [];
    this.used = new Map();   // slot -> { notes:Set, hits:Set, t }
  }

  get active() {
    return !!this.S;
  }

  /** Desbloquea el audio en iOS/Safari: hay que tocarlo dentro de un gesto. */
  prime() {
    if (this.primed) return;
    this.primed = true;
    const a = this.audio;
    if (!a.src) a.src = 'data:audio/mp4;base64,';
    a.muted = true;
    a.play().then(() => { a.pause(); a.muted = false; }).catch(() => { a.muted = false; this.primed = false; });
  }

  async load(id) {
    if (this.id === id) return;
    this.stop();
    this.id = id;
    this.S = null;
    if (!id || id === 'none') return;
    const base = `/estudio/canciones/${id}/`;
    try {
      const S = St.sortAll(St.normalize(await (await fetch(`${base}study.json`, { cache: 'no-store' })).json()));
      if (this.id !== id) return;
      this.S = S;
      this.base = base;
      this.hits = St.hitTimes(S);
      this.audio.src = base + S.audio;
      this.audio.muted = this.muted;
      this.length = St.songLength(S);
      const score = $('st-score');
      score.innerHTML = '<div id="st-osmd"></div><canvas id="st-fig" hidden></canvas>';
      this.scoreKey = '';
      this.bassNotes = [];
      this.used.clear();
      this.loadScore();
      this.loadBass();
    } catch {
      this.S = null;
    }
  }

  async loadScore() {
    if (window.innerHeight <= 520 || !this.S?.bassXml) return;
    if (!window.opensheetmusicdisplay) {
      await new Promise((resolve) => {
        const s = document.createElement('script');
        s.src = '/estudio/vendor/opensheetmusicdisplay.min.js';
        s.onload = resolve;
        s.onerror = resolve;
        document.head.appendChild(s);
      });
    }
    if (!window.opensheetmusicdisplay) return;
    try {
      const osmd = new window.opensheetmusicdisplay.OpenSheetMusicDisplay('st-osmd', {
        autoResize: false, drawTitle: false, drawPartNames: false, drawMeasureNumbers: true, backend: 'svg',
        drawingParameters: 'compacttight',
      });
      await osmd.load(this.base + this.S.bassXml);
      osmd.zoom = 0.62;
      if (osmd.EngravingRules) osmd.EngravingRules.RenderXMeasuresPerLineAkaSystem = 2;
      this.osmd = osmd;
    } catch {
      this.osmd = null;
    }
  }

  /**
   * Línea de bajo de toda la canción: la partitura (con su propia cuadrícula)
   * y, donde hay figuras anotadas en el editor, las notas de la figura.
   */
  async loadBass() {
    const S = this.S;
    const notes = [];
    if (S.bassXml && S.xmlGrid) {
      try {
        const doc = new DOMParser().parseFromString(await (await fetch(this.base + S.bassXml)).text(), 'application/xml');
        const g = St.metersFromXml(doc, S.xmlGrid);
        const bd = St.beatDur(g);
        let divisions = 1;
        doc.querySelector('part')?.querySelectorAll(':scope > measure').forEach((measure, idx) => {
          let pos = 0;
          for (const el of measure.children) {
            if (el.tagName === 'attributes') divisions = Number(el.querySelector('divisions')?.textContent) || divisions;
            else if (el.tagName === 'backup') pos -= Number(el.querySelector('duration')?.textContent ?? 0);
            else if (el.tagName === 'forward') pos += Number(el.querySelector('duration')?.textContent ?? 0);
            else if (el.tagName === 'note') {
              const dur = Number(el.querySelector('duration')?.textContent ?? 0);
              if (el.querySelector('chord')) continue;
              const pitch = el.querySelector('pitch');
              const tieStop = [...el.querySelectorAll('tie')].some((x) => x.getAttribute('type') === 'stop');
              if (pitch && !el.querySelector('rest')) {
                const alter = Number(pitch.querySelector('alter')?.textContent ?? 0);
                const n = `${pitch.querySelector('step').textContent}${alter === 1 ? '#' : alter === -1 ? 'b' : ''}${pitch.querySelector('octave').textContent}`;
                const secs = (dur / divisions) * bd;
                const last = notes[notes.length - 1];
                if (tieStop && last && last.n === n) last.dur += secs;
                else notes.push({ t: St.gridTime(g, idx + 1, pos / divisions), dur: secs, n });
              }
              pos += dur;
            }
          }
        });
      } catch { /* sin partitura: solo figuras */ }
    }
    let out = notes;
    for (const f of S.figures ?? []) {
      const len = St.figureLength(S, f);
      const sd = St.beatDur(S.grid) / St.figureRes(f);
      out = out.filter((n) => n.t < f.t - 0.02 || n.t >= f.t + len - 0.02);
      for (const n of f.notes) out.push({ t: f.t + n.s * sd, dur: n.len * sd, n: n.n, fig: true });
    }
    if (this.S !== S) return;
    this.bassNotes = out.sort((a, b) => a.t - b.t);
  }

  /** Índice de la primera nota con inicio >= t (búsqueda binaria). */
  noteIndex(t) {
    const list = this.bassNotes;
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid].t < t) lo = mid + 1; else hi = mid;
    }
    return lo;
  }

  /**
   * Juzga un toque en el instante `t` (lo que suena): golpe (20+g), nota del
   * bajo (10+g) o fallo (9); g = 2 perfecto, 1 bien. Cada nota cuenta una vez.
   */
  judge(t, slot) {
    let u = this.used.get(slot);
    if (!u || t < u.t - 1) { u = { notes: new Set(), hits: new Set(), t }; this.used.set(slot, u); }
    u.t = t;
    let bestHit = -1;
    let bestHitD = Infinity;
    this.hits.forEach((h, i) => {
      const d = Math.abs(h.t - t);
      if (d <= TAP.hitWindow && d < bestHitD && !u.hits.has(i)) { bestHit = i; bestHitD = d; }
    });
    if (bestHit >= 0) return this.takeHit(u, bestHit, t, bestHitD);
    const i = this.noteIndex(t - TAP.noteWindow);
    let best = -1;
    let bestD = Infinity;
    for (let k = i; k < this.bassNotes.length && this.bassNotes[k].t <= t + TAP.noteWindow; k++) {
      const d = Math.abs(this.bassNotes[k].t - t);
      if (d < bestD && !u.notes.has(k)) { best = k; bestD = d; }
    }
    if (best >= 0) {
      u.notes.add(best);
      return { code: bestD <= TAP.perfect ? 12 : 11, dt: t - this.bassNotes[best].t, note: this.bassNotes[best] };
    }
    return { code: 9, dt: null };
  }

  usedFor(slot, t) {
    let u = this.used.get(slot);
    if (!u || t < u.t - 1) { u = { notes: new Set(), hits: new Set(), t }; this.used.set(slot, u); }
    u.t = t;
    return u;
  }

  /**
   * Nota tocada en el bajo de verdad. `midi` = lo que sonó (o null si no se
   * pudo saber). Devuelve null si cerca no hay nada que tocar (las notas
   * fantasma y los apagados no castigan). Con `strict`, la nota debe ser la
   * misma (en cualquier octava); la partitura de bajo se escribe una octava
   * arriba de como suena, así que se compara por nombre de nota.
   */
  judgeBass(t, midi, slot, strict = true) {
    const u = this.usedFor(slot, t);
    let bestHit = -1;
    let bestHitD = Infinity;
    this.hits.forEach((h, i) => {
      const d = Math.abs(h.t - t);
      if (d <= TAP.hitWindow && d < bestHitD && !u.hits.has(i)) { bestHit = i; bestHitD = d; }
    });
    const win = TAP.noteWindow * 1.25;
    const i = this.noteIndex(t - win);
    let best = -1;
    let bestD = Infinity;
    for (let k = i; k < this.bassNotes.length && this.bassNotes[k].t <= t + win; k++) {
      const d = Math.abs(this.bassNotes[k].t - t);
      if (d < bestD && !u.notes.has(k)) { best = k; bestD = d; }
    }
    const pcOk = (name) => {
      if (!strict || midi === null || midi === undefined) return true;
      const want = St.noteMidi(name);
      return want === null || (((midi - want) % 12) + 12) % 12 === 0;
    };
    if (bestHit >= 0) {
      // Golpe: cuenta el ataque; si hay nota escrita en el golpe, también la altura.
      const n = best >= 0 && Math.abs(this.bassNotes[best].t - this.hits[bestHit].t) < 0.2 ? this.bassNotes[best] : null;
      if (!n || pcOk(n.n)) return this.takeHit(u, bestHit, t, bestHitD);
      return { code: 9, dt: null, wrong: true, expected: n.n };
    }
    if (best < 0) return null;
    const n = this.bassNotes[best];
    if (!pcOk(n.n)) return { code: 9, dt: null, wrong: true, expected: n.n };
    u.notes.add(best);
    return { code: bestD <= TAP.perfect ? 12 : 11, dt: t - n.t, note: n };
  }

  takeHit(u, bestHit, t, bestHitD) {
    {
      u.hits.add(bestHit);
      // La nota del bajo que cae con el golpe: su duración = lo que dura el láser.
      const ht = this.hits[bestHit].t;
      // Si caen varias juntas, manda la más larga; si no hay nota escrita ahí,
      // dura hasta la siguiente nota del bajo (máx. 2 s).
      let sus = null;
      const k0 = this.noteIndex(ht - 0.2);
      for (let k = k0; k < this.bassNotes.length && this.bassNotes[k].t <= ht + 0.2; k++) {
        if (Math.abs(this.bassNotes[k].t - ht) > 0.2) continue;
        u.notes.add(k);
        sus = Math.max(sus ?? 0, this.bassNotes[k].dur);
      }
      if (sus === null) {
        const next = this.bassNotes.find((n) => n.t > ht + 0.05);
        sus = next ? Math.min(2, next.t - ht) : 1;
      }
      return { code: bestHitD <= TAP.perfect ? 22 : 21, dt: t - ht, sus };
    }
  }

  /** Todo lo que el dibujo necesita saber de la música en el instante `t`. */
  musicState(t, horizon = 4, slot = null) {
    const S = this.S;
    if (!S) return null;
    const g = S.grid;
    const p = St.gridPos(g, t);
    const frac = p.abs - Math.floor(p.abs);
    const downbeat = Math.floor(p.beat + 1e-6) === 0;
    const sec = St.sectionAt(S, t);
    const ch = St.chordAt(S, t);
    const cue = St.nextCue(S, t);
    const ly = St.lyricAt(S, t);
    // Nota del bajo que suena
    const idx = this.noteIndex(t + 0.001) - 1;
    const cur = idx >= 0 ? this.bassNotes[idx] : null;
    const since = cur ? t - cur.t : 99;
    const bass = cur && since < cur.dur + 0.08 ? { n: cur.n, flash: Math.exp(-since * 7), color: noteColor(cur.n) } : null;
    const start = this.noteIndex(t - 0.6);
    const end = this.noteIndex(t + horizon);
    return {
      t,
      grid: g,
      pos: p,
      beatPulse: Math.exp(-frac * 5),
      downbeat,
      section: sec,
      sectionColor: sec ? St.KIND_COLOR[sec.kind] ?? '#3ff2ff' : '#3ff2ff',
      chord: ch.cur?.chord ?? '',
      nextChord: ch.next?.chord ?? '',
      beatsToChord: ch.beats,
      cue,
      lyric: ly.cur,
      lyricNext: ly.next,
      bass,
      notes: this.bassNotes.slice(start, end).map((n, k) => ({ ...n, i: start + k })),
      usedNotes: this.used.get(slot)?.notes ?? null,
      usedHits: this.used.get(slot)?.hits ?? null,
      hits: this.hits.map((h, i) => ({ ...h, i })).filter((h) => h.t > t - 0.6 && h.t < t + horizon),
      posLabel: St.posLabel(g, t),
    };
  }

  /** Total de notas del bajo y de golpes (para el porcentaje de aciertos). */
  totals() {
    return { notes: this.bassNotes.length, hits: this.hits.length };
  }

  stop() {
    try { this.audio.pause(); } catch { /* nada */ }
    this.audio.removeAttribute('src');
    this.id = null;
    this.S = null;
    this.osmd = null;
    const score = $('st-score');
    if (score) score.innerHTML = '';
  }

  setMuted(m) {
    this.muted = m;
    this.audio.muted = m;
  }

  /** Lleva el audio al tiempo de canción que corresponde a lo que se ve. */
  sync(songT, playing) {
    if (!this.S) return;
    const a = this.audio;
    if (!playing) {
      if (!a.paused) a.pause();
      return;
    }
    let target = songT % this.length;
    if (target < 0) target += this.length;
    const now = performance.now();
    if (a.paused) {
      a.currentTime = target;
      a.play().catch(() => {});
      this.lastSync = now;
      return;
    }
    const drift = a.currentTime - target;
    if (Math.abs(drift) > 0.25 && now - this.lastSync > 800) {
      a.currentTime = target;
      this.lastSync = now;
    }
  }

  /** Tiempo de canción que el jugador está oyendo (o el estimado si no suena). */
  heard(fallback) {
    if (this.S && !this.audio.paused && this.audio.readyState >= 2) return this.audio.currentTime;
    return fallback;
  }

  /** ¿Una esquiva en el tiempo `t` cae a tiempo con algún golpe? */
  onBeat(t) {
    return this.hits.some((h) => Math.abs(h.t - t) <= St.ON_BEAT_WINDOW);
  }

  /** ¿La arena está congelada por un golpe en el tiempo de canción `t`? */
  frozenAt(t) {
    return this.hits.some((h) => h.stop && t >= h.t && t < h.t + St.HIT_STOP);
  }

  render(t) {
    const S = this.S;
    if (!S) return;
    const g = S.grid;
    const sec = St.sectionAt(S, t);
    if (sec) {
      $('st-sec').style.setProperty('--kc', St.KIND_COLOR[sec.kind] ?? '#3ff2ff');
      setText('st-label', sec.label);
      setText('st-prog', sec.prog ?? '');
    }
    setText('st-kind', `${sec ? St.KIND_LABEL[sec.kind] ?? sec.kind : ''} · ${St.posLabel(g, t)}`);
    const ch = St.chordAt(S, t);
    setText('st-chord', ch.cur?.chord ?? '—');
    setText('st-next', ch.next?.chord ?? '—');
    setText('st-in', ch.next ? `en ${Math.ceil(ch.beats - 0.01)}` : '');
    const cue = St.nextCue(S, t);
    const cueEl = $('st-cue');
    if (cue && cue.left <= 12) {
      const left = Math.ceil(cue.left - 0.01);
      setText('st-cue-text', cue.text);
      setText('st-cue-count', left > 0 ? String(left) : '¡YA!');
      cueEl.classList.toggle('hot', left <= 4);
    } else {
      setText('st-cue-text', cue ? `${St.posLabel(g, cue.t)}: ${cue.text}` : '');
      setText('st-cue-count', '');
      cueEl.classList.remove('hot');
    }
    const ly = St.lyricAt(S, t);
    setText('st-lyric', ly.cur);
    setText('st-lyric-next', ly.next);

    // Figura de bajo anotada (si la hay) en lugar de la partitura.
    const fig = St.figureAt(S, t);
    const canvas = $('st-fig');
    const osmdBox = $('st-osmd');
    if (!canvas || !osmdBox || window.innerHeight <= 520) return;
    if (fig) {
      canvas.hidden = false;
      osmdBox.hidden = true;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (canvas.width !== Math.round(w * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
      const ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      St.drawFigure(ctx, w, h, S, fig, (t - fig.t) / St.figureLength(S, fig), { bg: '#f4f6fb', muted: '#556', color: '#0b7fa0' });
      return;
    }
    canvas.hidden = true;
    osmdBox.hidden = false;
    const win = St.xmlWindow(S, t);
    if (this.osmd && win) {
      const key = `${win.from}-${win.to}`;
      if (key !== this.scoreKey) {
        this.scoreKey = key;
        try {
          this.osmd.setOptions({ drawFromMeasureNumber: win.from, drawUpToMeasureNumber: win.to });
          this.osmd.render();
        } catch { /* fuera de rango */ }
      }
    }
  }
}

const cache = new Map();
function setText(id, text) {
  if (cache.get(id) === text) return;
  cache.set(id, text);
  const el = $(id);
  if (el) el.textContent = text;
}
