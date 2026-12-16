// Orbit Hill — tu bajo como control.
//
// Conecta el bajo a una interfaz de audio (o un adaptador USB tipo iRig) y el
// navegador lo escucha: cada nota que tocas llega como { t, midi, name, cents }
// con el instante exacto del ataque (reloj del AudioContext).
//
// Ajustes guardados (los comparte la página de configuración /estudio/bajo.html):
//   oh4-bassDevice   id de la entrada de audio
//   oh4-bassLatency  latencia total medida (s): salida + entrada + reacción media
//   oh4-bassGate     umbral de silencio (dB)
//   oh4-bassRise     sensibilidad del ataque (dB)

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function midiName(midi) {
  if (midi === null || midi === undefined) return '?';
  const m = Math.round(midi);
  return `${NAMES[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`;
}

export function freqToMidi(f) {
  return f > 0 ? 69 + 12 * Math.log2(f / 440) : null;
}

const store = {
  get(k, d) { try { const v = localStorage.getItem(`oh4-${k}`); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(`oh4-${k}`, JSON.stringify(v)); } catch { /* sin almacenamiento */ } },
};
export const bassSettings = {
  get device() { return store.get('bassDevice', ''); },
  set device(v) { store.set('bassDevice', v); },
  get latency() { return store.get('bassLatency', 0.05); },
  set latency(v) { store.set('bassLatency', v); },
  get gate() { return store.get('bassGate', -54); },
  set gate(v) { store.set('bassGate', v); },
  get rise() { return store.get('bassRise', 9); },
  set rise(v) { store.set('bassRise', v); },
};

export class BassListener {
  constructor() {
    this.ctx = null;
    this.node = null;
    this.stream = null;
    this.active = false;
    this.notes = [];          // notas listas (con altura) por entregar
    this.pending = new Map(); // id → { t, db }
    this.level = -100;
    this.sounding = false;    // ¿suena una nota ahora? (sirve para «mantener»)
    this.tuner = null;        // { midi, name, cents } de lo que suena
    this.listeners = new Set();
  }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  /** Lista de entradas de audio (los nombres aparecen tras dar permiso). */
  static async devices() {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    const all = await navigator.mediaDevices.enumerateDevices();
    return all.filter((d) => d.kind === 'audioinput');
  }

  async start(deviceId = bassSettings.device) {
    await this.stop();
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Este navegador no deja usar la entrada de audio (abre el juego en localhost o https).');
    const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: { ideal: 2 } };
    if (deviceId) audio.deviceId = { exact: deviceId };
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio });
    } catch (err) {
      if (deviceId && err.name === 'OverconstrainedError') {
        delete audio.deviceId;
        this.stream = await navigator.mediaDevices.getUserMedia({ audio });
      } else throw err;
    }
    this.ctx = new AudioContext({ latencyHint: 'interactive' });
    await this.ctx.audioWorklet.addModule('/js/bass-worklet.js');
    const src = this.ctx.createMediaStreamSource(this.stream);
    this.node = new AudioWorkletNode(this.ctx, 'bass-detector', { numberOfInputs: 1, numberOfOutputs: 0 });
    this.node.port.postMessage({ gate: bassSettings.gate, rise: bassSettings.rise });
    this.node.port.onmessage = (e) => this.onMessage(e.data);
    src.connect(this.node);
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    this.active = true;
    const track = this.stream.getAudioTracks()[0];
    this.deviceLabel = track?.label ?? '';
    this.deviceId = track?.getSettings?.().deviceId ?? deviceId;
  }

  async stop() {
    this.active = false;
    try { this.stream?.getTracks().forEach((tr) => tr.stop()); } catch { /* nada */ }
    try { await this.ctx?.close(); } catch { /* nada */ }
    this.ctx = null;
    this.node = null;
    this.stream = null;
    this.pending.clear();
    this.notes = [];
    this.sounding = false;
  }

  setSensitivity({ gate, rise }) {
    if (gate !== undefined) bassSettings.gate = gate;
    if (rise !== undefined) bassSettings.rise = rise;
    this.node?.port.postMessage({ gate: bassSettings.gate, rise: bassSettings.rise });
  }

  onMessage(m) {
    if (m.type === 'onset') {
      const t = m.frame / this.ctx.sampleRate;
      this.pending.set(m.id, { t, db: m.db });
      this.sounding = true;
      this.emit({ type: 'onset', t, db: m.db });
      // Si la altura no llega a tiempo, la nota se entrega sin altura.
      setTimeout(() => {
        const p = this.pending.get(m.id);
        if (p) { this.pending.delete(m.id); this.deliver(m.id, p, 0, 0); }
      }, 200);
    } else if (m.type === 'pitch') {
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      this.deliver(m.id, p, m.freq, m.clarity);
    } else if (m.type === 'off') {
      this.sounding = false;
      this.emit({ type: 'off' });
    } else if (m.type === 'level') {
      this.level = m.db;
      this.sounding = m.on;
      if (m.freq > 0) {
        const midi = freqToMidi(m.freq);
        const r = Math.round(midi);
        this.tuner = { midi: r, name: midiName(r), cents: Math.round((midi - r) * 100), freq: m.freq };
      } else if (!m.on) {
        this.tuner = null;
      }
      this.emit({ type: 'level', db: m.db, on: m.on, tuner: this.tuner });
    }
  }

  deliver(id, p, freq, clarity) {
    const midiF = clarity > 0.5 ? freqToMidi(freq) : null;
    const midi = midiF === null ? null : Math.round(midiF);
    const note = { id, t: p.t, db: p.db, freq, clarity, midi, name: midiName(midi), cents: midiF === null ? 0 : Math.round((midiF - midi) * 100) };
    this.notes.push(note);
    if (this.notes.length > 32) this.notes.shift();
    this.emit({ type: 'note', note });
  }

  /** Notas nuevas desde la última llamada. */
  drain() {
    const out = this.notes;
    this.notes = [];
    return out;
  }

  /** Cuánto hace (s) que ocurrió el instante `t` del reloj de audio. */
  age(t) {
    return this.ctx ? this.ctx.currentTime - t : 0;
  }

  emit(ev) { for (const fn of this.listeners) fn(ev); }
}
