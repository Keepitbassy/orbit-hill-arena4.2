// Orbit Hill — detector del bajo (AudioWorklet).
//
// Escucha la entrada de audio (el bajo conectado a una interfaz) y avisa:
//   { type: 'onset', frame, db }          ataque de una nota (instante exacto en muestras)
//   { type: 'pitch', id, freq, clarity }  altura de esa nota (llega ~60 ms después)
//   { type: 'level', db, on, freq }       nivel y nota que suena (unas 30 veces por segundo)
//   { type: 'off', id }                   la nota se apagó
//
// Ataque: el nivel sube de golpe (dB por encima del mínimo de los últimos ~25 ms).
// Altura: YIN sobre la señal bajada a ~12 kHz (el bajo vive entre 30 y 400 Hz).

const DOWN = 4;                 // 48 kHz → 12 kHz
const RING = 2048;              // muestras (ya bajadas) que se guardan ≈ 170 ms
const YIN_W = 420;              // ventana de YIN (≈ 35 ms a 12 kHz)
const MIN_HZ = 38.5;            // justo debajo del Mi grave (41,2 Hz): evita confundir con subarmónicos
const MAX_HZ = 420;

class BassDetector extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ring = new Float32Array(RING);
    this.w = 0;                  // posición de escritura en el anillo
    this.acc = 0;
    this.accN = 0;
    this.hist = new Float32Array(10);   // dB de los últimos bloques (≈ 27 ms)
    this.hi = 0;
    this.gate = -54;             // dB: por debajo, silencio
    this.rise = 9;               // dB de subida para contar un ataque
    this.refractory = 0.09;      // s entre ataques (semicorcheas a 160 bpm caben)
    this.lastOnset = -1;
    this.noteId = 0;
    this.on = false;
    this.pending = null;         // { id, at } altura por medir
    this.peak = -100;
    this.levelEvery = Math.round(sampleRate / 128 / 30);
    this.blocks = 0;
    this.port.onmessage = (e) => {
      const m = e.data || {};
      if (typeof m.gate === 'number') this.gate = m.gate;
      if (typeof m.rise === 'number') this.rise = m.rise;
    };
  }

  process(inputs) {
    const input = inputs[0];
    const ch = input && input[0];
    if (!ch) return true;
    // Mezcla a mono si llegan dos canales (muchas interfaces mandan el bajo en uno solo).
    const ch2 = input[1];
    let sum = 0;
    for (let i = 0; i < ch.length; i++) {
      const v = ch2 ? (Math.abs(ch[i]) > Math.abs(ch2[i]) ? ch[i] : ch2[i]) : ch[i];
      sum += v * v;
      this.acc += v;
      this.accN += 1;
      if (this.accN === DOWN) {
        this.ring[this.w] = this.acc / DOWN;
        this.w = (this.w + 1) % RING;
        this.acc = 0;
        this.accN = 0;
      }
    }
    const db = 10 * Math.log10(sum / ch.length + 1e-12);
    const now = currentFrame / sampleRate;
    // ── Ataque
    let min = Infinity;
    for (let i = 0; i < this.hist.length; i++) min = Math.min(min, this.hist[i]);
    this.hist[this.hi] = db;
    this.hi = (this.hi + 1) % this.hist.length;
    if (db > this.gate && db - min >= this.rise && now - this.lastOnset > this.refractory) {
      // Si la nota anterior aún no tenía altura, se mide ya con lo que hay.
      if (this.pending) this.finishPitch(true);
      this.lastOnset = now;
      this.noteId += 1;
      this.on = true;
      this.peak = db;
      // El ataque empezó un poco antes de cruzar el umbral: se busca hacia atrás
      // el primer bloque que ya subía (resolución ≈ 2,7 ms).
      this.port.postMessage({ type: 'onset', id: this.noteId, frame: currentFrame, db });
      this.pending = { id: this.noteId, at: now, reads: [], next: 0.05 };
    }
    if (this.on) {
      this.peak = Math.max(this.peak, db);
      // Se apaga si cae 30 dB bajo su pico o bajo el umbral.
      if (db < this.gate - 4 || db < this.peak - 30) {
        this.on = false;
        this.port.postMessage({ type: 'off', id: this.noteId });
      }
    }
    // ── Altura: tres lecturas (50, 70 y 90 ms después del ataque) y gana la
    //    mediana; así un golpe del dedo o un armónico suelto no engañan.
    const P = this.pending;
    if (P && now - P.at >= P.next) {
      const r = this.yin();
      if (r.clarity > 0.5 && r.freq > 0) P.reads.push(r);
      P.next += 0.02;
      if (P.next > 0.095) this.finishPitch(false);
    }
    // ── Nivel y afinador (más barato: cada ~33 ms)
    this.blocks += 1;
    if (this.blocks >= this.levelEvery) {
      this.blocks = 0;
      let freq = 0;
      if (this.on) {
        const r = this.yin();
        if (r.clarity > 0.6) freq = r.freq;
      }
      this.port.postMessage({ type: 'level', db, on: this.on, freq });
    }
    return true;
  }

  finishPitch(early) {
    const P = this.pending;
    if (early && !P.reads.length) {
      const r = this.yin();
      if (r.clarity > 0.4 && r.freq > 0) P.reads.push(r);
    }
    P.reads.sort((a, b) => a.freq - b.freq);
    const mid = P.reads[Math.floor(P.reads.length / 2)];
    this.port.postMessage({ type: 'pitch', id: P.id, freq: mid ? mid.freq : 0, clarity: mid ? mid.clarity : 0 });
    this.pending = null;
  }

  /** YIN (de Cheveigné y Kawahara) sobre lo último del anillo. */
  yin() {
    const sr = sampleRate / DOWN;
    const tauMax = Math.min(Math.floor(sr / MIN_HZ), RING - YIN_W - 2);
    const tauMin = Math.floor(sr / MAX_HZ);
    const n = YIN_W + tauMax;
    const buf = new Float32Array(n);
    let start = (this.w - n + RING) % RING;
    for (let i = 0; i < n; i++) buf[i] = this.ring[(start + i) % RING];
    const d = new Float32Array(tauMax + 1);
    for (let tau = 1; tau <= tauMax; tau++) {
      let s = 0;
      for (let i = 0; i < YIN_W; i++) {
        const x = buf[i] - buf[i + tau];
        s += x * x;
      }
      d[tau] = s;
    }
    // Diferencia normalizada acumulada
    let run = 0;
    d[0] = 1;
    for (let tau = 1; tau <= tauMax; tau++) {
      run += d[tau];
      d[tau] = run > 0 ? (d[tau] * tau) / run : 1;
    }
    let best = -1;
    for (let tau = tauMin; tau < tauMax; tau++) {
      if (d[tau] < 0.15) {
        while (tau + 1 < tauMax && d[tau + 1] < d[tau]) tau++;
        best = tau;
        break;
      }
    }
    if (best < 0) {
      // Sin cruce claro: el mínimo global (con poca confianza).
      let m = Infinity;
      for (let tau = tauMin; tau < tauMax; tau++) if (d[tau] < m) { m = d[tau]; best = tau; }
      if (m > 0.4) return { freq: 0, clarity: 0 };
    }
    // Interpolación parabólica
    const a = d[best - 1] ?? d[best];
    const b = d[best];
    const c = d[best + 1] ?? d[best];
    const den = a + c - 2 * b;
    const shift = den !== 0 ? (0.5 * (a - c)) / den : 0;
    const period = best + Math.max(-1, Math.min(1, shift));
    return { freq: sr / period, clarity: Math.max(0, 1 - b) };
  }
}

registerProcessor('bass-detector', BassDetector);
