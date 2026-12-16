/** DSP primitives. Everything here is sample-accurate and allocation-free in the inner loop. */

export interface StereoBuffer {
  left: Float32Array;
  right: Float32Array;
  length: number;
  sampleRate: number;
}

export function makeBuffer(length: number, sampleRate: number): StereoBuffer {
  return { left: new Float32Array(length), right: new Float32Array(length), length, sampleRate };
}

export function addInto(dst: StereoBuffer, src: StereoBuffer, gain = 1): void {
  const n = Math.min(dst.length, src.length);
  for (let i = 0; i < n; i++) {
    dst.left[i] += src.left[i] * gain;
    dst.right[i] += src.right[i] * gain;
  }
}

export function copyBuffer(src: StereoBuffer): StereoBuffer {
  const b = makeBuffer(src.length, src.sampleRate);
  b.left.set(src.left);
  b.right.set(src.right);
  return b;
}

export const dbToLin = (db: number): number => (db <= -120 ? 0 : Math.pow(10, db / 20));
export const linToDb = (x: number): number => (x <= 1e-9 ? -Infinity : 20 * Math.log10(x));
export const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);

/**
 * The rate nearest `hz` that fits a whole number of cycles (at least one) into
 * `period` seconds, so a free-running modulator closes a loop of that length.
 * Without a period the rate is returned unchanged.
 */
export function loopRate(hz: number, period?: number): number {
  if (!period || !(period > 0) || hz === 0) return hz;
  const cycles = Math.max(1, Math.round(Math.abs(hz) * period));
  return (Math.sign(hz) * cycles) / period;
}

/** Equal-power pan. -1 = hard left, +1 = hard right. */
export function panGains(pan: number): [number, number] {
  const p = (clamp(pan, -1, 1) + 1) * 0.25 * Math.PI;
  return [Math.cos(p), Math.sin(p)];
}

/* ------------------------------------------------------------------ *
 * Oscillators
 * ------------------------------------------------------------------ */

/**
 * polyBLEP residual. Subtracting this from a naive saw/square removes most of
 * the aliasing that makes cheap software synths sound brittle — which matters
 * here because the whole genre is sustained pads with slow filter sweeps.
 */
function polyBlep(t: number, dt: number): number {
  if (t < dt) {
    const x = t / dt;
    return x + x - x * x - 1;
  }
  if (t > 1 - dt) {
    const x = (t - 1) / dt;
    return x * x + x + x + 1;
  }
  return 0;
}

/**
 * Frequency ratios of the six square oscillators in the TR-808 cymbal and hat
 * circuit (205.3, 304.4, 369.6, 522.7, 540 and 800 Hz, relative to the first).
 * Squares at inharmonic ratios beat against each other into the clangorous
 * metal a real hi-hat has; noise alone is static, three squares a chord.
 */
const METAL_RATIOS = [1, 1.4827, 1.8003, 2.5461, 2.6303, 3.8968];

export class Osc {
  phase = 0;
  private lastRandom = 0;
  private randomCounter = 0;
  private metal?: Float64Array;

  constructor(public wave: string, phase = 0) {
    this.phase = phase;
    if (wave === "metal") {
      this.metal = new Float64Array(METAL_RATIOS.length);
      for (let i = 0; i < this.metal.length; i++) this.metal[i] = (phase * (i + 1) * 0.618) % 1;
    }
  }

  /**
   * freq in Hz, sr in Hz, width for pulse. `pm` is a phase offset in cycles —
   * phase modulation, which is how FM synths actually do it. It applies to
   * sine, saw, square and pulse; the triangle is integrated and ignores it.
   */
  tick(freq: number, sr: number, width = 0.5, pm = 0): number {
    const dt = freq / sr;
    this.phase += dt;
    if (this.phase >= 1) this.phase -= 1;
    if (this.phase < 0) this.phase += 1;
    let t = this.phase;
    if (pm !== 0) {
      t += pm;
      t -= Math.floor(t);
    }

    switch (this.wave) {
      case "metal": {
        const m = this.metal!;
        let sum = 0;
        for (let i = 0; i < m.length; i++) {
          const d = dt * METAL_RATIOS[i];
          let p = m[i] + d;
          if (p >= 1) p -= 1;
          m[i] = p;
          sum += (p < 0.5 ? 1 : -1) - polyBlep(p, d) + polyBlep((p + 0.5) % 1, d);
        }
        return sum / Math.sqrt(m.length);
      }
      case "sine":
        return Math.sin(2 * Math.PI * t);
      case "tri": {
        // integrated square is cheap and alias-light enough at these registers
        const sq = t < 0.5 ? 1 : -1;
        const blep = polyBlep(t, dt) - polyBlep((t + 0.5) % 1, dt);
        this.triState += 4 * dt * (sq - blep);
        this.triState *= 0.999;
        return this.triState;
      }
      case "square":
        return (t < 0.5 ? 1 : -1) - polyBlep(t, dt) + polyBlep((t + 0.5) % 1, dt);
      case "pulse":
        return (t < width ? 1 : -1) - polyBlep(t, dt) + polyBlep((t + (1 - width)) % 1, dt);
      case "noise":
        // handled by the deterministic Noise class; an Osc should never be
        // the noise source, so return silence rather than a nondeterministic one
        return 0;
      case "saw":
      default:
        return 2 * t - 1 - polyBlep(t, dt);
    }
  }
  private triState = 0;
}

/**
 * A hard-synced oscillator: a slave at its own frequency whose phase is reset
 * to zero on every cycle of a master at the note's frequency.
 *
 * Every reset is a jump the polyBLEP in `Osc` cannot see coming, so this class
 * finds each discontinuity — the slave's own edges and the resets — at its
 * sub-sample position, and corrects the samples either side of it. That needs
 * the sample after an edge before the one before it can be finished, so the
 * output runs one sample late, which no one can hear.
 */
export class SyncOsc {
  private master: number;
  private slave: number;
  /** the previous sample, still collecting the before-half of later edges */
  private held = 0;
  private heldFix = 0;
  private fix = 0;

  constructor(public wave: string, phase = 0) {
    this.master = phase;
    this.slave = phase;
  }

  private naive(p: number, width: number): number {
    switch (this.wave) {
      case "sine": return Math.sin(2 * Math.PI * p);
      case "tri": return 1 - 4 * Math.abs(p - 0.5);
      case "square": return p < 0.5 ? 1 : -1;
      case "pulse": return p < width ? 1 : -1;
      default: return 2 * p - 1;
    }
  }

  /** a jump of `j` at `u` (0..1) of the way from the previous sample to this one */
  private edge(u: number, j: number): void {
    const d = 1 - u;
    this.heldFix += 0.5 * j * d * d;
    this.fix -= 0.5 * j * (1 - d) * (1 - d);
  }

  /** moves the slave from `p` across the stretch u0..u1 of this sample, marking its own edges */
  private run(p: number, dt: number, u0: number, u1: number, width: number): number {
    const end = p + dt * (u1 - u0);
    const w = this.wave === "square" ? 0.5 : this.wave === "pulse" ? width : -1;
    if (w > 0 && p < w && end >= w) this.edge(u0 + (w - p) / dt, -2);
    if (end >= 1) {
      if (this.wave === "saw") this.edge(u0 + (1 - p) / dt, -2);
      else if (w > 0) this.edge(u0 + (1 - p) / dt, 2);
      return end - 1;
    }
    return end;
  }

  tick(masterFreq: number, slaveFreq: number, sr: number, width = 0.5): number {
    const dtM = masterFreq / sr;
    const dtS = slaveFreq / sr;
    this.fix = 0;
    this.master += dtM;
    if (this.master >= 1) {
      this.master -= 1;
      const u = clamp(1 - this.master / dtM, 0, 1);
      const p = this.run(this.slave, dtS, 0, u, width);
      const j = this.naive(0, width) - this.naive(p, width);
      if (j !== 0) this.edge(u, j);
      this.slave = this.run(0, dtS, u, 1, width);
    } else {
      this.slave = this.run(this.slave, dtS, 0, 1, width);
    }
    const out = this.held + this.heldFix;
    this.held = this.naive(this.slave, width) + this.fix;
    this.heldFix = 0;
    return out;
  }
}

/** Deterministic noise source (the engine must never use Math.random). */
export type NoiseColor = "white" | "pink" | "brown" | "crackle";

export class Noise {
  private state: number;
  private b0 = 0; private b1 = 0; private b2 = 0;
  /** crackle: impulse probability per sample, and the current click's decay */
  private chance = 0;
  private click = 0;
  private clickDecay = 0;
  /**
   * `density` (impulses per second) and `sampleRate` only matter for
   * `crackle`, whose clicks are timed in real time.
   */
  constructor(seed: number, private color: NoiseColor = "white", density = 30, sampleRate = 44100) {
    this.state = seed >>> 0 || 1;
    if (color === "crackle") {
      this.chance = Math.max(0, density) / sampleRate;
      // a click rings for about a third of a millisecond, a pop a little longer
      this.clickDecay = Math.exp(-1 / (0.00035 * sampleRate));
    }
  }
  private white(): number {
    this.state ^= this.state << 13; this.state >>>= 0;
    this.state ^= this.state >>> 17;
    this.state ^= this.state << 5; this.state >>>= 0;
    return (this.state / 4294967296) * 2 - 1;
  }
  tick(): number {
    const w = this.white();
    if (this.color === "white") return w;
    if (this.color === "brown") {
      // leaky integrator: -6 dB/oct from a few Hz up, scaled to about the
      // level of the white source
      this.b0 = (this.b0 + 0.02 * w) / 1.02;
      return this.b0 * 3.5;
    }
    if (this.color === "crackle") {
      // The uniform draw doubles as the trigger and, rescaled, as the size:
      // most clicks are small, a cubed tail of them are pops.
      const u = (w + 1) * 0.5;
      if (u < this.chance) {
        const size = this.white();
        this.click = Math.sign(size || 1) * (0.25 + 0.75 * Math.abs(size) ** 3);
      }
      const out = this.click;
      this.click *= this.clickDecay;
      return out;
    }
    // Paul Kellet's economy pink filter
    this.b0 = 0.99765 * this.b0 + w * 0.0990460;
    this.b1 = 0.96300 * this.b1 + w * 0.2965164;
    this.b2 = 0.57000 * this.b2 + w * 1.0526913;
    return (this.b0 + this.b1 + this.b2 + w * 0.1848) * 0.35;
  }
}

/* ------------------------------------------------------------------ *
 * Filters
 * ------------------------------------------------------------------ */

/** Topology-preserving state variable filter — stable under fast cutoff modulation. */
export class SVF {
  private ic1 = 0;
  private ic2 = 0;
  tick(x: number, cutoff: number, q: number, sr: number, type: "lp" | "hp" | "bp"): number {
    const fc = clamp(cutoff, 10, sr * 0.45);
    const g = Math.tan((Math.PI * fc) / sr);
    const k = 2 - 2 * clamp(q, 0, 0.995);
    const a1 = 1 / (1 + g * (g + k));
    const a2 = g * a1;
    const a3 = g * a2;
    const v3 = x - this.ic2;
    const v1 = a1 * this.ic1 + a2 * v3;
    const v2 = this.ic2 + a2 * this.ic1 + a3 * v3;
    this.ic1 = 2 * v1 - this.ic1;
    this.ic2 = 2 * v2 - this.ic2;
    if (type === "lp") return v2;
    if (type === "bp") return v1;
    return x - k * v1 - v2;
  }

  /**
   * The same filter with a saturating input and a soft-limited resonance.
   *
   * A linear filter at high resonance just rings louder and louder; an analog
   * one compresses into its own distortion, which is the difference between an
   * acid line that screams and one that whistles. `drive` is the input gain
   * into the tanh — 1 is barely coloured, 4 is a lot — and the output is scaled
   * back so small signals pass at unity.
   */
  tickDrive(x: number, cutoff: number, q: number, sr: number, type: "lp" | "hp" | "bp", drive: number): number {
    const fc = clamp(cutoff, 10, sr * 0.45);
    const g = Math.tan((Math.PI * fc) / sr);
    const k = 2 - 2 * clamp(q, 0, 0.995);
    const a1 = 1 / (1 + g * (g + k));
    const a2 = g * a1;
    const a3 = g * a2;
    const xin = Math.tanh(x * drive) / drive;
    const v3 = xin - this.ic2;
    let v1 = a1 * this.ic1 + a2 * v3;
    const v2 = this.ic2 + a2 * this.ic1 + a3 * v3;
    // Clip the band-pass state that feeds the resonance, not the output: the
    // loop compresses, the passband stays clean.
    const v1c = softSat(v1);
    this.ic1 = 2 * v1c - this.ic1;
    this.ic2 = 2 * v2 - this.ic2;
    v1 = v1c;
    if (type === "lp") return v2;
    if (type === "bp") return v1;
    return xin - k * v1 - v2;
  }
  reset(): void { this.ic1 = 0; this.ic2 = 0; }
}

/**
 * Four-pole transistor ladder in topology-preserving form, after Zavalishin.
 *
 * The feedback is solved for exactly, then the solved input goes through a
 * tanh before the poles: the loop compresses into its own distortion instead
 * of ringing without limit, so `q: 1` self-oscillates at a steady level. Half
 * the passband loss the feedback causes is made back up, which keeps the
 * Moog's thinning-out with resonance without letting it collapse.
 */
export class Ladder {
  private s0 = 0; private s1 = 0; private s2 = 0; private s3 = 0;

  tick(x: number, cutoff: number, q: number, sr: number, type: "lp" | "hp" | "bp", slope: 12 | 24, drive: number): number {
    const fc = clamp(cutoff, 10, sr * 0.45);
    const g = Math.tan((Math.PI * fc) / sr);
    const G = g / (1 + g);
    const b = 1 / (1 + g);
    // 4 is the edge of oscillation for the linear ladder; the tanh pulls the
    // loop gain back under it, so a little more makes `q: 1` actually sing
    const k = 4.2 * clamp(q, 0, 1);
    const G2 = G * G;
    const S = b * (G2 * G * this.s0 + G2 * this.s1 + G * this.s2 + this.s3);
    let u = (x * (1 + 0.5 * k) - k * S) / (1 + k * G2 * G2);
    const d = Math.max(drive, 0.05);
    u = Math.tanh(u * d) / d;

    let v = (u - this.s0) * G; const y1 = v + this.s0; this.s0 = y1 + v;
    v = (y1 - this.s1) * G; const y2 = v + this.s1; this.s1 = y2 + v;
    v = (y2 - this.s2) * G; const y3 = v + this.s2; this.s2 = y3 + v;
    v = (y3 - this.s3) * G; const y4 = v + this.s3; this.s3 = y4 + v;

    if (type === "lp") return slope === 12 ? y2 : y4;
    if (type === "bp") return slope === 12 ? 2 * (y1 - y2) : 4 * (y2 - 2 * y3 + y4);
    return slope === 12 ? u - 2 * y1 + y2 : u - 4 * y1 + 6 * y2 - 4 * y3 + y4;
  }
  reset(): void { this.s0 = 0; this.s1 = 0; this.s2 = 0; this.s3 = 0; }
}

/** Unity-slope soft saturation that never exceeds ±1.5. */
function softSat(x: number): number {
  const a = Math.abs(x);
  if (a < 0.9) return x;
  return Math.sign(x) * (0.9 + 0.6 * Math.tanh((a - 0.9) / 0.6));
}

/** Direct-form-II biquad, used for EQ and fixed tone shaping. */
export class Biquad {
  private b0 = 1; private b1 = 0; private b2 = 0; private a1 = 0; private a2 = 0;
  private z1 = 0; private z2 = 0;

  setLowShelf(f: number, gainDb: number, sr: number): void {
    const A = Math.pow(10, gainDb / 40);
    const w = (2 * Math.PI * f) / sr;
    const cw = Math.cos(w), sw = Math.sin(w);
    const alpha = (sw / 2) * Math.sqrt((A + 1 / A) * (1 / 0.9 - 1) + 2);
    const tsa = 2 * Math.sqrt(A) * alpha;
    const a0 = A + 1 + (A - 1) * cw + tsa;
    this.b0 = (A * (A + 1 - (A - 1) * cw + tsa)) / a0;
    this.b1 = (2 * A * (A - 1 - (A + 1) * cw)) / a0;
    this.b2 = (A * (A + 1 - (A - 1) * cw - tsa)) / a0;
    this.a1 = (-2 * (A - 1 + (A + 1) * cw)) / a0;
    this.a2 = (A + 1 + (A - 1) * cw - tsa) / a0;
  }
  setHighShelf(f: number, gainDb: number, sr: number): void {
    const A = Math.pow(10, gainDb / 40);
    const w = (2 * Math.PI * f) / sr;
    const cw = Math.cos(w), sw = Math.sin(w);
    const alpha = (sw / 2) * Math.sqrt((A + 1 / A) * (1 / 0.9 - 1) + 2);
    const tsa = 2 * Math.sqrt(A) * alpha;
    const a0 = A + 1 - (A - 1) * cw + tsa;
    this.b0 = (A * (A + 1 + (A - 1) * cw + tsa)) / a0;
    this.b1 = (-2 * A * (A - 1 + (A + 1) * cw)) / a0;
    this.b2 = (A * (A + 1 + (A - 1) * cw - tsa)) / a0;
    this.a1 = (2 * (A - 1 - (A + 1) * cw)) / a0;
    this.a2 = (A + 1 - (A - 1) * cw - tsa) / a0;
  }
  setPeak(f: number, gainDb: number, q: number, sr: number): void {
    const A = Math.pow(10, gainDb / 40);
    const w = (2 * Math.PI * f) / sr;
    const alpha = Math.sin(w) / (2 * Math.max(q, 0.05));
    const a0 = 1 + alpha / A;
    this.b0 = (1 + alpha * A) / a0;
    this.b1 = (-2 * Math.cos(w)) / a0;
    this.b2 = (1 - alpha * A) / a0;
    this.a1 = this.b1;
    this.a2 = (1 - alpha / A) / a0;
  }
  setLowpass(f: number, q: number, sr: number): void {
    const w = (2 * Math.PI * Math.min(f, sr * 0.45)) / sr;
    const alpha = Math.sin(w) / (2 * Math.max(q, 0.05));
    const cw = Math.cos(w);
    const a0 = 1 + alpha;
    this.b0 = ((1 - cw) / 2) / a0;
    this.b1 = (1 - cw) / a0;
    this.b2 = this.b0;
    this.a1 = (-2 * cw) / a0;
    this.a2 = (1 - alpha) / a0;
  }
  setHighpass(f: number, q: number, sr: number): void {
    const w = (2 * Math.PI * Math.min(f, sr * 0.45)) / sr;
    const alpha = Math.sin(w) / (2 * Math.max(q, 0.05));
    const cw = Math.cos(w);
    const a0 = 1 + alpha;
    this.b0 = ((1 + cw) / 2) / a0;
    this.b1 = -(1 + cw) / a0;
    this.b2 = this.b0;
    this.a1 = (-2 * cw) / a0;
    this.a2 = (1 - alpha) / a0;
  }
  tick(x: number): number {
    const y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y + this.z2;
    this.z2 = this.b2 * x - this.a2 * y;
    return y;
  }
}

/* ------------------------------------------------------------------ *
 * Envelope
 * ------------------------------------------------------------------ */

export type EnvStage = "a" | "h" | "d" | "s" | "r" | "off";

export class Adsr {
  stage: EnvStage = "a";
  value = 0;
  private t = 0;
  private releaseFrom = 0;

  /**
   * `exp` switches decay and release to true exponential segments: `d` and `r`
   * become the time to fall to about -43 dB (five time constants). That is how
   * a capacitor discharges, and it is the shape a drum's pitch and amplitude
   * actually follow — the power-curve default holds high and then crashes,
   * which is right for a pad and wrong for a kick.
   */
  constructor(
    private a: number, private d: number, private s: number, private r: number,
    private sr: number, private curve = 1.5, private exp = false,
    /** seconds held at full level between attack and decay */
    private hold = 0,
  ) {
    this.a = Math.max(a, 1 / sr);
    this.d = Math.max(d, 1 / sr);
    this.r = Math.max(r, 1 / sr);
  }

  release(): void {
    if (this.stage !== "r" && this.stage !== "off") {
      this.releaseFrom = this.value;
      this.stage = "r";
      this.t = 0;
    }
  }

  get done(): boolean { return this.stage === "off"; }

  tick(): number {
    const dt = 1 / this.sr;
    if (this.exp && this.stage !== "a") return this.tickExp(dt);
    switch (this.stage) {
      case "a":
        this.t += dt;
        this.value = Math.pow(Math.min(this.t / this.a, 1), 1 / this.curve);
        if (this.t >= this.a) { this.stage = this.hold > 0 ? "h" : "d"; this.t = 0; }
        break;
      case "h":
        this.t += dt;
        this.value = 1;
        if (this.t >= this.hold) { this.stage = "d"; this.t = 0; }
        break;
      case "d": {
        this.t += dt;
        const x = Math.min(this.t / this.d, 1);
        this.value = 1 + (this.s - 1) * Math.pow(x, this.curve);
        if (this.t >= this.d) { this.stage = "s"; this.value = this.s; }
        break;
      }
      case "s":
        this.value = this.s;
        break;
      case "r": {
        this.t += dt;
        const x = Math.min(this.t / this.r, 1);
        this.value = this.releaseFrom * (1 - Math.pow(x, this.curve));
        if (this.t >= this.r) { this.stage = "off"; this.value = 0; }
        break;
      }
      case "off":
        this.value = 0;
    }
    return this.value;
  }

  private tickExp(dt: number): number {
    switch (this.stage) {
      case "h":
        this.t += dt;
        this.value = 1;
        if (this.t >= this.hold) { this.stage = "d"; this.t = 0; }
        break;
      case "d":
        this.t += dt;
        this.value = this.s + (1 - this.s) * Math.exp((-5 * this.t) / this.d);
        // Three decay times is -130 dB of the excess: settled. A percussive
        // envelope with no sustain is finished there, which frees the voice.
        if (this.t >= 3 * this.d) {
          this.value = this.s;
          this.stage = this.s <= 0 ? "off" : "s";
        }
        break;
      case "s":
        this.value = this.s;
        break;
      case "r":
        this.t += dt;
        this.value = this.releaseFrom * Math.exp((-5 * this.t) / this.r);
        if (this.t >= 2 * this.r) { this.stage = "off"; this.value = 0; }
        break;
      case "off":
        this.value = 0;
    }
    return this.value;
  }
}

/* ------------------------------------------------------------------ *
 * Delay line with fractional read (used by delay, chorus, wow/flutter)
 * ------------------------------------------------------------------ */

export class DelayLine {
  private buf: Float32Array;
  private w = 0;
  constructor(maxSamples: number) { this.buf = new Float32Array(Math.max(4, Math.ceil(maxSamples))); }
  write(x: number): void {
    this.buf[this.w] = x;
    this.w = (this.w + 1) % this.buf.length;
  }
  /** linear-interpolated read, `delay` in samples */
  read(delay: number): number {
    const n = this.buf.length;
    const d = clamp(delay, 1, n - 2);
    let rp = this.w - d;
    while (rp < 0) rp += n;
    const i0 = Math.floor(rp);
    const frac = rp - i0;
    const i1 = (i0 + 1) % n;
    return this.buf[i0] * (1 - frac) + this.buf[i1] * frac;
  }
}

/**
 * Delay-line pitch shifter. Two taps sweep through a `window`-long stretch of
 * a delay line at the rate that resamples by the shift ratio, half a window
 * apart; each fades in and out on a sin² window so the jump back is silent
 * and the pair always sums to unity.
 */
export class PitchShifter {
  private dl: DelayLine;
  private phase = 0;
  private win: number;
  private inc: number;
  private static readonly MIN_D = 2;
  constructor(semis: number, windowMs: number, sr: number) {
    const ratio = Math.pow(2, semis / 12);
    this.win = Math.max(64, Math.round((windowMs / 1000) * sr));
    // a tap reads `win` samples of history in win / |1 - ratio| samples of
    // output, which is the resampling rate
    this.inc = (1 - ratio) / this.win;
    this.dl = new DelayLine(this.win + PitchShifter.MIN_D + 8);
  }
  tick(x: number): number {
    this.dl.write(x);
    this.phase -= Math.floor(this.phase);
    const p2 = this.phase + 0.5 - Math.floor(this.phase + 0.5);
    const g1 = Math.sin(Math.PI * this.phase) ** 2;
    const g2 = Math.sin(Math.PI * p2) ** 2;
    const d = PitchShifter.MIN_D;
    const y = this.dl.read(d + this.phase * this.win) * g1 + this.dl.read(d + p2 * this.win) * g2;
    this.phase += this.inc;
    return y;
  }
}

/* ------------------------------------------------------------------ *
 * Reverb — Freeverb topology. One shared hall, per the genre convention.
 * ------------------------------------------------------------------ */

const COMB_TUNING = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
const ALLPASS_TUNING = [556, 441, 341, 225];
const STEREO_SPREAD = 23;

class Comb {
  private buf: Float32Array;
  private i = 0;
  private store = 0;
  constructor(size: number) { this.buf = new Float32Array(size); }
  tick(x: number, feedback: number, damp: number): number {
    const y = this.buf[this.i];
    this.store = y * (1 - damp) + this.store * damp;
    this.buf[this.i] = x + this.store * feedback;
    this.i = (this.i + 1) % this.buf.length;
    return y;
  }
}

class Allpass {
  private buf: Float32Array;
  private i = 0;
  constructor(size: number) { this.buf = new Float32Array(size); }
  tick(x: number, feedback = 0.5): number {
    const b = this.buf[this.i];
    const y = -x + b;
    this.buf[this.i] = x + b * feedback;
    this.i = (this.i + 1) % this.buf.length;
    return y;
  }
}

export class Reverb {
  private combL: Comb[]; private combR: Comb[];
  private apL: Allpass[]; private apR: Allpass[];
  private preL: DelayLine; private preR: DelayLine;
  private hpL = new Biquad(); private hpR = new Biquad();
  private predelaySamples: number;
  private feedback: number;
  private damp: number;
  private width: number;

  constructor(spec: { size?: number; damp?: number; width?: number; predelay?: number; lowcut?: number } = {}, sr = 44100) {
    const scale = sr / 44100;
    this.combL = COMB_TUNING.map((t) => new Comb(Math.round(t * scale)));
    this.combR = COMB_TUNING.map((t) => new Comb(Math.round((t + STEREO_SPREAD) * scale)));
    this.apL = ALLPASS_TUNING.map((t) => new Allpass(Math.round(t * scale)));
    this.apR = ALLPASS_TUNING.map((t) => new Allpass(Math.round((t + STEREO_SPREAD) * scale)));
    this.feedback = 0.7 + clamp(spec.size ?? 0.85, 0, 1) * 0.28;
    this.damp = clamp(spec.damp ?? 0.35, 0, 1) * 0.4;
    this.width = clamp(spec.width ?? 1, 0, 1);
    this.predelaySamples = Math.max(1, Math.round(((spec.predelay ?? 20) / 1000) * sr));
    this.preL = new DelayLine(this.predelaySamples + 4);
    this.preR = new DelayLine(this.predelaySamples + 4);
    this.hpL.setHighpass(spec.lowcut ?? 180, 0.707, sr);
    this.hpR.setHighpass(spec.lowcut ?? 180, 0.707, sr);
  }

  /** returns [l, r] wet signal */
  tick(inL: number, inR: number): [number, number] {
    this.preL.write(this.hpL.tick(inL));
    this.preR.write(this.hpR.tick(inR));
    const l0 = this.preL.read(this.predelaySamples);
    const r0 = this.preR.read(this.predelaySamples);
    const input = (l0 + r0) * 0.015;

    let l = 0, r = 0;
    for (let i = 0; i < this.combL.length; i++) {
      l += this.combL[i].tick(input, this.feedback, this.damp);
      r += this.combR[i].tick(input, this.feedback, this.damp);
    }
    for (let i = 0; i < this.apL.length; i++) {
      l = this.apL[i].tick(l);
      r = this.apR[i].tick(r);
    }
    const w = this.width;
    return [l * (0.5 + w * 0.5) + r * (0.5 - w * 0.5), r * (0.5 + w * 0.5) + l * (0.5 - w * 0.5)];
  }
}

/* ------------------------------------------------------------------ *
 * FDN reverb — opt-in with `algo: "fdn"`. Freeverb stays the default.
 * ------------------------------------------------------------------ */

export interface ReverbParams {
  size?: number; damp?: number; width?: number; predelay?: number; lowcut?: number;
  algo?: "freeverb" | "fdn";
  /** fdn: RT60 in seconds (default derived from size) */
  decay?: number;
  /** fdn: delay-line modulation depth, 0..1 (default 0.3) */
  mod?: number;
  /** fdn: semitones the tail is shifted on each pass through the network */
  shift?: number;
  /** fdn: share of the tail recirculated through the shifter, 0..0.9 */
  shiftMix?: number;
}

export interface ReverbUnit { tick(inL: number, inR: number): [number, number] }

const FDN_LENGTHS = [1433, 1601, 1867, 2053, 2251, 2399, 2687, 2903];
const DIFFUSER_LENGTHS = [142, 107, 379, 277];

/** In-place fast Walsh–Hadamard transform over 8 values, energy-preserving. */
function hadamard8(v: Float64Array): void {
  for (let h = 1; h < 8; h <<= 1) {
    for (let i = 0; i < 8; i += h << 1) {
      for (let j = i; j < i + h; j++) {
        const a = v[j], b = v[j + h];
        v[j] = a + b;
        v[j + h] = a - b;
      }
    }
  }
  const n = 1 / Math.sqrt(8);
  for (let i = 0; i < 8; i++) v[i] *= n;
}

/**
 * Eight-line feedback delay network with Hadamard mixing, an input diffuser,
 * per-line damping and slow modulation on half the lines.
 *
 * Freeverb's parallel combs ring at their own pitches, which is audible as a
 * metallic flutter on anything sustained — a stab tail, a pad. The FDN mixes
 * every line into every other on each pass, so echo density builds fast and
 * the tail is smooth noise rather than eight tuned resonators. Decay is set as
 * a real RT60 in seconds.
 */
export class FdnReverb implements ReverbUnit {
  private lines: DelayLine[];
  private lens: number[];
  private gains: number[];
  private lp = new Float64Array(8);
  private v = new Float64Array(8);
  private lpCoef: number;
  private diffL: Allpass[]; private diffR: Allpass[];
  private preL: DelayLine; private preR: DelayLine;
  private hpL = new Biquad(); private hpR = new Biquad();
  private predelaySamples: number;
  private width: number;
  private modDepth: number;
  private modPhase = new Float64Array(8);
  private modInc = new Float64Array(8);
  /** the falling loop: tail -> shifter -> back into the network's input */
  private shiftL?: PitchShifter; private shiftR?: PitchShifter;
  private shiftHpL = new Biquad(); private shiftHpR = new Biquad();
  private shiftGain = 0;
  private shiftedL = 0; private shiftedR = 0;

  constructor(spec: ReverbParams = {}, sr = 44100, period?: number) {
    const size = clamp(spec.size ?? 0.85, 0, 1);
    const scale = (sr / 44100) * (0.55 + size * 0.9);
    this.lens = FDN_LENGTHS.map((l) => Math.round(l * scale));
    const rt60 = Math.max(0.1, spec.decay ?? 0.3 + size * size * 5);
    this.gains = this.lens.map((l) => Math.pow(10, (-3 * l) / (rt60 * sr)));
    const damp = clamp(spec.damp ?? 0.35, 0, 1);
    const fc = 800 + 17000 * Math.pow(1 - damp, 1.5);
    this.lpCoef = Math.exp((-2 * Math.PI * fc) / sr);
    this.modDepth = clamp(spec.mod ?? 0.3, 0, 1) * 14 * (sr / 44100);
    this.lines = this.lens.map((l) => new DelayLine(l + this.modDepth * 2 + 8));
    for (let i = 0; i < 8; i++) {
      this.modPhase[i] = i / 8;
      this.modInc[i] = loopRate(0.21 + 0.137 * i, period) / sr;
    }
    this.diffL = DIFFUSER_LENGTHS.map((t) => new Allpass(Math.round(t * sr / 44100)));
    this.diffR = DIFFUSER_LENGTHS.map((t) => new Allpass(Math.round((t + 19) * sr / 44100)));
    this.width = clamp(spec.width ?? 1, 0, 1);
    this.predelaySamples = Math.max(1, Math.round(((spec.predelay ?? 20) / 1000) * sr));
    this.preL = new DelayLine(this.predelaySamples + 4);
    this.preR = new DelayLine(this.predelaySamples + 4);
    this.hpL.setHighpass(spec.lowcut ?? 180, 0.707, sr);
    this.hpR.setHighpass(spec.lowcut ?? 180, 0.707, sr);
    const shift = clamp(spec.shift ?? 0, -12, 12);
    if (shift !== 0) {
      this.shiftGain = clamp(spec.shiftMix ?? 0.6, 0, 0.9);
      // Slightly different windows per side keep the two shifters' grain
      // boundaries from lining up into a common flutter.
      this.shiftL = new PitchShifter(shift, 90, sr);
      this.shiftR = new PitchShifter(shift, 103, sr);
      // A falling tail piles up in the bass; this lets the bottom of the
      // spiral drain away instead of turning into rumble.
      this.shiftHpL.setHighpass(45, 0.707, sr);
      this.shiftHpR.setHighpass(45, 0.707, sr);
    }
  }

  tick(inL: number, inR: number): [number, number] {
    this.preL.write(this.hpL.tick(inL));
    this.preR.write(this.hpR.tick(inR));
    let l = this.preL.read(this.predelaySamples);
    let r = this.preR.read(this.predelaySamples);
    if (this.shiftL) {
      // last sample's shifted tail re-enters ahead of the diffuser, so every
      // recirculation is shifted again
      l += this.shiftedL;
      r += this.shiftedR;
    }
    for (let i = 0; i < this.diffL.length; i++) {
      l = this.diffL[i].tick(l, 0.6);
      r = this.diffR[i].tick(r, 0.6);
    }

    const v = this.v, c = this.lpCoef;
    let outL = 0, outR = 0;
    for (let i = 0; i < 8; i++) {
      let d = this.lens[i];
      if (i < 4 && this.modDepth > 0) {
        this.modPhase[i] += this.modInc[i];
        if (this.modPhase[i] >= 1) this.modPhase[i] -= 1;
        d += this.modDepth * (1 + Math.sin(2 * Math.PI * this.modPhase[i]));
      }
      const y = this.lines[i].read(d);
      this.lp[i] = y * (1 - c) + this.lp[i] * c;
      v[i] = this.lp[i] * this.gains[i];
      if (i & 1) outR += (i & 2 ? -1 : 1) * this.lp[i];
      else outL += (i & 2 ? -1 : 1) * this.lp[i];
    }
    hadamard8(v);
    for (let i = 0; i < 8; i++) {
      const input = i & 1 ? r : l;
      this.lines[i].write(v[i] + input * (i & 4 ? -0.5 : 0.5));
    }
    const w = this.width;
    // Calibrated so a send level means the same loudness as on the freeverb bus.
    outL *= 0.107; outR *= 0.107;
    if (this.shiftL && this.shiftR) {
      // tanh keeps the recirculation bounded whatever the shift and gain do
      this.shiftedL = Math.tanh(this.shiftHpL.tick(this.shiftL.tick(outL)) * this.shiftGain * 2.2) / 2.2;
      this.shiftedR = Math.tanh(this.shiftHpR.tick(this.shiftR.tick(outR)) * this.shiftGain * 2.2) / 2.2;
    }
    return [outL * (0.5 + w * 0.5) + outR * (0.5 - w * 0.5), outR * (0.5 + w * 0.5) + outL * (0.5 - w * 0.5)];
  }
}

/**
 * Freeverb unless the spec asks for the FDN, or for a `shift` only the FDN has.
 * `period` (seconds) retunes the FDN's delay modulation to close a loop of that length.
 */
export function makeReverb(spec: ReverbParams = {}, sr = 44100, period?: number): ReverbUnit {
  // `shift` lives in the FDN's loop, so asking for it asks for the FDN
  return spec.algo === "fdn" || spec.shift ? new FdnReverb(spec, sr, period) : new Reverb(spec, sr);
}

/* ------------------------------------------------------------------ *
 * Oversampling
 * ------------------------------------------------------------------ */

/**
 * Runs a stereo per-sample nonlinearity at `factor` times the sample rate.
 *
 * A waveshaper creates harmonics above Nyquist that fold back down as
 * inharmonic aliases — the grainy, cheap edge a hard-driven kick or clipper
 * gets in naive software. Upsampling first gives those harmonics somewhere to
 * go, and the anti-alias low-pass removes them before decimation.
 */
export function oversampled(
  buf: StereoBuffer, factor: number, fn: (l: number, r: number, out: [number, number]) => void,
): void {
  const n = buf.length;
  const f = Math.max(1, Math.round(factor));
  const tmp: [number, number] = [0, 0];
  if (f === 1) {
    for (let i = 0; i < n; i++) {
      fn(buf.left[i], buf.right[i], tmp);
      buf.left[i] = tmp[0]; buf.right[i] = tmp[1];
    }
    return;
  }
  const hi = buf.sampleRate * f;
  const cut = buf.sampleRate * 0.45;
  const mk = () => { const b = new Biquad(); b.setLowpass(cut, 0.707, hi); return b; };
  const upL = [mk(), mk(), mk()], upR = [mk(), mk(), mk()];
  const dnL = [mk(), mk(), mk()], dnR = [mk(), mk(), mk()];
  for (let i = 0; i < n; i++) {
    let outL = 0, outR = 0;
    for (let k = 0; k < f; k++) {
      // zero-stuffing, gain-compensated; the interpolation is the low-pass
      let l = k === 0 ? buf.left[i] * f : 0;
      let r = k === 0 ? buf.right[i] * f : 0;
      for (let j = 0; j < 3; j++) { l = upL[j].tick(l); r = upR[j].tick(r); }
      fn(l, r, tmp);
      l = tmp[0]; r = tmp[1];
      for (let j = 0; j < 3; j++) { l = dnL[j].tick(l); r = dnR[j].tick(r); }
      if (k === 0) { outL = l; outR = r; }
    }
    buf.left[i] = outL; buf.right[i] = outR;
  }
}

/**
 * A plucked string (extended Karplus-Strong): a burst of pick noise circulating
 * in a delay line one period long, losing top on every pass. The delay length
 * follows the frequency every sample, so glides and note bends work, and each
 * string's burst comes from its own seed, so two tracks of one patch are two
 * takes.
 */
export class PluckedString {
  private buf: Float32Array;
  private w = 0;
  private lp = 0;
  private started = false;
  private state: number;
  private k: number;

  /**
   * `decay` seconds to -60 dB, `damp` 0..1 loop brightness (1 brightest),
   * `pick` 0..0.5 picking position along the string (0.5 hollow, 0.1 bright)
   */
  constructor(seed: number, private sr: number, private decay = 5, damp = 0.6, private pick = 0.13) {
    this.buf = new Float32Array(Math.ceil(sr / 16) + 8);
    this.state = seed >>> 0 || 1;
    this.k = clamp(0.25 + 0.72 * damp, 0.05, 0.98);
  }

  private rand(): number {
    let x = this.state;
    x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0;
    this.state = x;
    return x / 0x80000000 - 1;
  }

  private pluck(freq: number): void {
    const n = Math.min(this.buf.length - 4, Math.max(2, Math.round(this.sr / freq)));
    const tmp = new Float32Array(n);
    let lp = 0;
    // a pick is not white: soften the burst a little
    for (let i = 0; i < n; i++) { lp += 0.55 * (this.rand() - lp); tmp[i] = lp; }
    // picking at `pick` along the string cancels the harmonics with a node there
    const off = Math.max(1, Math.round(clamp(this.pick, 0.02, 0.5) * n));
    let mean = 0;
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) { out[i] = tmp[i] - tmp[(i - off + n) % n]; mean += out[i]; }
    mean /= n;
    let peak = 1e-9;
    for (let i = 0; i < n; i++) { out[i] -= mean; peak = Math.max(peak, Math.abs(out[i])); }
    const len = this.buf.length;
    for (let i = 0; i < n; i++) this.buf[(this.w - n + i + len) % len] = out[i] / peak;
    this.started = true;
  }

  tick(freq: number): number {
    const f = clamp(freq, 17, this.sr * 0.45);
    if (!this.started) this.pluck(f);
    const len = this.buf.length;
    // the loop low-pass delays the low partials by (1-k)/k samples; take it off the line
    const d = Math.max(2, this.sr / f - (1 - this.k) / this.k);
    const pos = this.w - d;
    const i0 = Math.floor(pos);
    const fr = pos - i0;
    const at = (j: number) => this.buf[((i0 + j) % len + len) % len];
    // cubic (Catmull-Rom) read: linear would damp the top by how far between samples it lands
    const a = at(-1), b = at(0), c = at(1), e = at(2);
    const y = b + 0.5 * fr * (c - a + fr * (2 * a - 5 * b + 4 * c - e + fr * (3 * (b - c) + e - a)));
    this.lp += this.k * (y - this.lp);
    const g = Math.pow(10, -3 / (Math.max(0.05, this.decay) * f));
    this.buf[this.w] = this.lp * g;
    this.w = (this.w + 1) % len;
    return y;
  }
}
