// A single call's local wake phrase. The only audio output is the gated mono WebRTC track.
// This ES module also runs directly in the signal tests, without Web Audio or a microphone.
const FRAME_MS = 20;
const FRAME_SIZE = 480; // 24 kHz
const ENROLL_GAP = 16;
const MIN_PHRASE = 15;
const MAX_PHRASE = 85;
const END_GAP = 32;
const MAX_OPEN = 1500;
const NOISE_FLOOR = 0.004;
const MIN_CORRELATION = 0.58;
const MATCH_COST = 0.095;

// Reduce to 8 kHz for analysis only. The outgoing audio retains its full bandwidth.
const SAMPLES = FRAME_SIZE / 3;
const BAND_EDGES = [2, 4, 6, 9, 13, 18, 24, 31, 40, 51, 64, 78];
const WINDOW = Float32Array.from(
  { length: SAMPLES },
  (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (SAMPLES - 1))
);
const COEFFICIENTS = Float32Array.from(
  { length: SAMPLES / 2 },
  (_, k) => 2 * Math.cos((2 * Math.PI * k) / SAMPLES)
);

// Goertzel power summed over widening frequency bands, then log-normalized to ignore gain.
function spectrum(signal) {
  const bands = new Float32Array(BAND_EDGES.length - 1);
  let sum = 0;
  for (let band = 0; band < bands.length; band++) {
    let power = 0;
    for (let k = BAND_EDGES[band]; k < BAND_EDGES[band + 1]; k++) {
      const coefficient = COEFFICIENTS[k];
      let first = 0;
      let second = 0;
      for (let i = 0; i < SAMPLES; i++) {
        const next = signal[i] + coefficient * first - second;
        second = first;
        first = next;
      }
      power += first * first + second * second - coefficient * first * second;
    }
    bands[band] = Math.log(1e-6 + power / (BAND_EDGES[band + 1] - BAND_EDGES[band]));
    sum += bands[band];
  }
  let norm = 0;
  for (let i = 0; i < bands.length; i++) {
    bands[i] -= sum / bands.length;
    norm += bands[i] * bands[i];
  }
  const scale = 1 / Math.sqrt(Math.max(norm, 1e-6));
  for (let i = 0; i < bands.length; i++) bands[i] *= scale;

  return bands;
}

// Normalized autocorrelation over the last two frames, in the human voicing range.
// Prefer the first clear peak over its multiples. Unvoiced frames carry no pitch vote.
function pitch(signal) {
  let best = MIN_CORRELATION;
  let period = 0;
  for (let lag = 20; lag <= 110; lag++) {
    let cross = 0;
    let a = 0;
    let b = 0;
    for (let i = SAMPLES; i < signal.length; i++) {
      const x = signal[i];
      const y = signal[i - lag];
      cross += x * y;
      a += x * x;
      b += y * y;
    }
    const score = cross / Math.sqrt(a * b + 1e-12);
    if (score > best) {
      best = score;
      period = lag;
    } else if (best > 0.78 && score < best - 0.1) break;
  }
  return period ? 8000 / period : 0;
}

function distance(a, b) {
  if (!a || !b) return a === b ? 0 : 0.5;
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];

  return 1 - dot;
}

// Align a candidate prefix to the enrollment phrase, allowing locally faster or slower speech.
// Keeping one row of the dynamic time warping matrix bounds both work and retained state.
function align(row, phrase, frame) {
  let diagonal = row[0];
  row[0] = Infinity;
  for (let i = 1; i < row.length; i++) {
    const previous = row[i];
    row[i] =
      distance(frame, phrase[i - 1]) + Math.min(diagonal, Math.min(previous, row[i - 1]) + 0.08);
    diagonal = previous;
  }

  return row[phrase.length] / phrase.length;
}

function medianPitch(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

export class WakeGate {
  constructor(emit) {
    this.emit = emit;
    this.signal = new Float32Array(SAMPLES * 2);
    this.windowed = new Float32Array(SAMPLES);
    this.noise = NOISE_FLOOR;
    this.phrase = null;
    this.reset();
  }

  reset() {
    this.signal.fill(0);
    this.pending = [];
    this.features = [];
    this.pitches = [];
    this.quiet = 0;
    this.frames = 0;
    this.open = false;
    this.draining = false;
    this.rejected = false;
    if (this.phrase) {
      this.row = new Float32Array(this.phrase.length + 1).fill(Infinity);
      this.row[0] = 0;
    }
  }

  reject() {
    if (this.frames >= 4) this.emit(this.phrase ? "rejected" : "retry", this.frames * FRAME_MS);
    this.reset();
    this.rejected = true;
  }

  push(frame) {
    if (this.draining) {
      const next = this.pending.shift();
      if (!this.pending.length) {
        this.emit("closed", this.frames * FRAME_MS);
        this.reset();
      }
      return next;
    }

    let power = 0;
    for (let i = 0; i < FRAME_SIZE; i++) power += frame[i] * frame[i];
    const level = Math.sqrt(power / FRAME_SIZE);
    const threshold = this.frames ? NOISE_FLOOR : NOISE_FLOOR * 2;
    const active = level >= Math.max(threshold, this.noise * (this.frames ? 1.8 : 3));
    this.quiet = active ? 0 : this.quiet + 1;

    if (this.open) {
      this.pending.push(frame);
      this.frames++;
      this.draining = this.quiet >= END_GAP || this.frames >= MAX_OPEN;
      return this.pending.shift();
    }
    if (this.rejected) {
      // A new, constant noise floor must not lock the microphone out forever.
      this.noise += (Math.min(level, 0.04) - this.noise) * 0.08;
      if (this.quiet >= ENROLL_GAP) this.reset();
      return;
    }
    if (!this.frames && !active) {
      this.noise += (level - this.noise) * 0.04;
      return;
    }

    if (this.quiet >= ENROLL_GAP) {
      const length = this.frames - this.quiet + 1;
      if (
        !this.phrase &&
        length >= MIN_PHRASE &&
        length <= MAX_PHRASE &&
        this.pitches.length >= 6 &&
        this.hasVariation()
      ) {
        this.phrase = this.features.slice(0, length);
        this.referencePitch = medianPitch(this.pitches);
        this.emit("ready", length * FRAME_MS);
      } else if (this.frames - this.quiet >= 3) {
        this.emit(this.phrase ? "rejected" : "retry", length * FRAME_MS);
      }
      this.reset();
      return;
    }

    this.frames++;
    if (this.frames > (this.phrase ? this.phrase.length * 1.45 : MAX_PHRASE + ENROLL_GAP)) {
      this.reject();
      return;
    }

    this.signal.copyWithin(0, SAMPLES);
    for (let i = 0; i < SAMPLES; i++) {
      const start = i * 3;
      const value = (frame[start] + frame[start + 1] + frame[start + 2]) / 3;
      this.signal[SAMPLES + i] = value;
      this.windowed[i] = value * WINDOW[i];
    }
    const feature = active ? spectrum(this.windowed) : null;
    const frequency = active ? pitch(this.signal) : 0;
    if (frequency) this.pitches.push(frequency);

    if (!this.phrase) {
      this.features.push(feature);
      return;
    }

    this.pending.push(frame);
    const cost = align(this.row, this.phrase, feature);
    if (this.frames < this.phrase.length * 0.7 || cost > MATCH_COST || this.pitches.length < 5)
      return;

    const ratio = medianPitch(this.pitches) / this.referencePitch;
    if (ratio < 0.78 || ratio > 1.28) return;

    this.open = true;
    this.emit("accepted", this.frames * FRAME_MS);
    return this.pending.shift();
  }

  hasVariation() {
    // A click before a steady tone can be very different from every subsequent frame.
    // Require a spread of spectra across the phrase, independent of that first frame.
    const active = this.features.filter(Boolean);
    const center = new Float32Array(BAND_EDGES.length - 1);
    for (const frame of active) {
      for (let i = 0; i < center.length; i++) center[i] += frame[i];
    }
    const norm = Math.max(Math.hypot(...center), 1e-6);
    for (let i = 0; i < center.length; i++) center[i] /= norm;

    return active.filter((frame) => distance(frame, center) >= 0.05).length >= active.length / 4;
  }
}

if (typeof AudioWorkletProcessor !== "undefined") {
  class SpeakBackgroundProcessor extends AudioWorkletProcessor {
    constructor() {
      super();
      this.blocked = true;
      this.gate = new WakeGate((type, ms) =>
        this.port.postMessage({ type, ms, revision: this.revision })
      );
      this.port.onmessage = ({ data }) => {
        this.revision = data.revision;
        this.blocked = data.blocked;
        this.offset = 0;
        this.output = null;
        this.frame = new Float32Array(FRAME_SIZE);
        // A mute or an interruption may overtake the "ready" event. Only retain
        // a phrase that the UI already acknowledged, never an unseen enrollment.
        if (data.learned === false) this.gate.phrase = null;
        this.gate.reset();
      };
    }

    process(inputs, outputs) {
      const input = inputs[0]?.[0];
      const output = outputs[0]?.[0];
      if (!input || !output || this.blocked) return true;
      for (let i = 0; i < input.length; i++) {
        output[i] = this.output?.[this.offset] ?? 0;
        this.frame[this.offset++] = input[i];
        if (this.offset === FRAME_SIZE) {
          this.output = this.gate.push(this.frame);
          this.frame = new Float32Array(FRAME_SIZE);
          this.offset = 0;
        }
      }
      return true;
    }
  }
  registerProcessor("speak-background", SpeakBackgroundProcessor);
}
