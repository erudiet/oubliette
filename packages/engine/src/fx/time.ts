/** Effects built on delay lines and modulation: delay, chorus, ensemble, phaser, flanger, tremolo, gate, rotary, frequency shifter. */

import {
  Biquad, DelayLine, Noise, PitchShifter, Reverb, SVF, clamp, dbToLin, linToDb, makeBuffer, makeReverb,
  oversampled, type StereoBuffer,
} from "../dsp.js";
import { Rng } from "../util/rng.js";
import { midiToHz, noteToMidi } from "../util/theory.js";
import type { FxSpec } from "../types/index.js";
import { type FxCurves, loopRate, softClip, syncToSeconds } from "./common.js";

export function applyDelay(
  buf: StereoBuffer, spec: Extract<FxSpec, { type: "delay" }>, bpm: number, curves?: FxCurves,
): void {
  const sr = buf.sampleRate;
  const seconds = spec.sync ? syncToSeconds(spec.sync, bpm) : (spec.time ?? 0.375);
  const d = Math.max(1, Math.round(seconds * sr));
  const fbStatic = clamp(spec.feedback ?? 0.4, 0, 0.95);
  const mixStatic = clamp(spec.mix ?? 0.3, 0, 1);
  const fbCurve = curves?.feedback;
  const mixCurve = curves?.delayMix;
  const dl = new DelayLine(d + 8);
  const dr = new DelayLine(d + 8);
  const dampL = new Biquad(); dampL.setLowpass(spec.damp ?? 4000, 0.707, sr);
  const dampR = new Biquad(); dampR.setLowpass(spec.damp ?? 4000, 0.707, sr);
  // A high-pass inside the loop as well as the low-pass: each repeat loses
  // bottom as well as top, which is what makes a dub echo thin out and recede
  // instead of piling up mud under a high feedback setting.
  const lowcut = spec.lowcut;
  const hpL = new Biquad(); const hpR = new Biquad();
  if (lowcut) { hpL.setHighpass(lowcut, 0.707, sr); hpR.setHighpass(lowcut, 0.707, sr); }
  const loopL = (x: number) => (lowcut ? hpL.tick(dampL.tick(x)) : dampL.tick(x));
  const loopR = (x: number) => (lowcut ? hpR.tick(dampR.tick(x)) : dampR.tick(x));

  for (let i = 0; i < buf.length; i++) {
    const fb = fbCurve && i < fbCurve.length ? clamp(fbCurve[i], 0, 0.95) : fbStatic;
    const mix = mixCurve && i < mixCurve.length ? clamp(mixCurve[i], 0, 1) : mixStatic;
    const wl = dl.read(d);
    const wr = dr.read(d);
    if (spec.pingpong) {
      dl.write(buf.left[i] + loopR(wr) * fb);
      dr.write(buf.right[i] + loopL(wl) * fb);
    } else {
      dl.write(buf.left[i] + loopL(wl) * fb);
      dr.write(buf.right[i] + loopR(wr) * fb);
    }
    buf.left[i] += wl * mix;
    buf.right[i] += wr * mix;
  }
}

export function applyChorus(buf: StereoBuffer, spec: Extract<FxSpec, { type: "chorus" }>, period?: number): void {
  const sr = buf.sampleRate;
  const rate = loopRate(spec.rate ?? 0.5, period);
  const depthMs = spec.depth ?? 4;
  const mix = clamp(spec.mix ?? 0.35, 0, 1);
  const voices = Math.max(1, spec.voices ?? 2);
  const base = 0.018 * sr;
  const depth = (depthMs / 1000) * sr;
  const dl = new DelayLine(base + depth * 2 + 8);
  const dr = new DelayLine(base + depth * 2 + 8);

  for (let i = 0; i < buf.length; i++) {
    const t = i / sr;
    let wl = 0, wr = 0;
    for (let v = 0; v < voices; v++) {
      const ph = 2 * Math.PI * (rate * t + v / voices);
      wl += dl.read(base + depth * (1 + Math.sin(ph)));
      wr += dr.read(base + depth * (1 + Math.sin(ph + Math.PI / 3)));
    }
    wl /= voices; wr /= voices;
    dl.write(buf.left[i]);
    dr.write(buf.right[i]);
    buf.left[i] = buf.left[i] * (1 - mix * 0.5) + wl * mix;
    buf.right[i] = buf.right[i] * (1 - mix * 0.5) + wr * mix;
  }
}

/**
 * Bucket-brigade ensemble. All three modes keep the dry signal and add swept
 * delays through a dark wet path; what differs is how the sweeps are arranged.
 *
 * - `strings` gives each side three taps whose LFOs sit 120° apart. Their
 *   delays always average to the centre, so the sum thickens and shimmers but
 *   its pitch never drifts as a whole — the reason a string ensemble sounds
 *   lush where a single chorus sounds seasick.
 * - `juno` is one triangle-swept tap per side, the right swept in antiphase.
 * - `dimension` sweeps two taps in antiphase and cross-mixes them, partly
 *   cancelling, so the image widens without the centre moving.
 */
export function applyEnsemble(buf: StereoBuffer, spec: Extract<FxSpec, { type: "ensemble" }>, period?: number): void {
  const sr = buf.sampleRate;
  const mode = spec.mode ?? "strings";
  const rate = loopRate(spec.rate ?? (mode === "juno" ? 0.513 : mode === "dimension" ? 0.3 : 0.6), period);
  const depthMs = spec.depth ?? (mode === "juno" ? 1.85 : mode === "dimension" ? 0.9 : 2.4);
  const mix = clamp(spec.mix ?? (mode === "strings" ? 0.6 : 0.5), 0, 1);
  const depth = (depthMs / 1000) * sr;
  // The fast LFO is a vibrato on every tap that the 120° spread does not
  // cancel: at 0.2 of the depth it swung a held note by ±19 cents at mix 0.55.
  const fast = mode === "strings" ? clamp(spec.shimmer ?? 0.08, 0, 1) * depth : 0;
  // the centre delay never lets a deep sweep reach zero
  const base = Math.max((mode === "juno" ? 0.0035 : mode === "dimension" ? 0.004 : 0.008) * sr, depth + fast + 0.001 * sr);
  const fastRate = loopRate(6.1, period);
  const dl = new DelayLine(base + depth + fast + 8);
  const dr = new DelayLine(base + depth + fast + 8);
  const toneHz = spec.tone ?? 9000;
  const tone = [new Biquad(), new Biquad()];
  tone[0].setLowpass(toneHz, 0.707, sr);
  tone[1].setLowpass(toneHz, 0.707, sr);
  // the swept copies partly cancel each other and the dry; measured on a
  // detuned-saw chord, this keeps the effect at about unity at any mix
  const makeup = 1 + mix * (mode === "strings" ? 0.4 : 0.32);
  const tri = (ph: number) => { const p = ph - Math.floor(ph); return 1 - 4 * Math.abs(p - 0.5); };
  const third = 2 * Math.PI / 3;

  for (let i = 0; i < buf.length; i++) {
    const t = i / sr;
    const inL = buf.left[i], inR = buf.right[i];
    dl.write(inL);
    dr.write(inR);
    let wl: number, wr: number;
    if (mode === "juno") {
      const m = tri(rate * t) * depth;
      wl = dl.read(base + m);
      wr = dr.read(base - m);
    } else if (mode === "dimension") {
      const m = tri(rate * t) * depth;
      const a = (dl.read(base + m) + dr.read(base + m)) * 0.5;
      const b = (dl.read(base - m) + dr.read(base - m)) * 0.5;
      wl = a - 0.4 * b;
      wr = b - 0.4 * a;
    } else {
      wl = 0; wr = 0;
      const slow = 2 * Math.PI * rate * t;
      const quick = 2 * Math.PI * fastRate * t;
      for (let k = 0; k < 3; k++) {
        // the right side's taps sit 60° off the left's, so the sides decorrelate
        const ml = depth * Math.sin(slow + k * third) + fast * Math.sin(quick + k * third);
        const mr = depth * Math.sin(slow + k * third + Math.PI / 3) + fast * Math.sin(quick + k * third + Math.PI / 3);
        wl += dl.read(base + ml);
        wr += dr.read(base + mr);
      }
      wl /= 3; wr /= 3;
    }
    wl = tone[0].tick(wl);
    wr = tone[1].tick(wr);
    buf.left[i] = (inL * (1 - mix * 0.5) + wl * mix) * makeup;
    buf.right[i] = (inR * (1 - mix * 0.5) + wr * mix) * makeup;
  }
}

export function applyTremolo(buf: StereoBuffer, spec: Extract<FxSpec, { type: "tremolo" }>, period?: number): void {
  const rate = loopRate(spec.rate ?? 5, period);
  const depth = clamp(spec.depth ?? 0.4, 0, 1);
  for (let i = 0; i < buf.length; i++) {
    const ph = (rate * i) / buf.sampleRate;
    const raw = spec.shape === "square" ? (ph % 1 < 0.5 ? 1 : -1) : Math.sin(2 * Math.PI * ph);
    const g = 1 - depth * 0.5 * (1 - raw);
    buf.left[i] *= g;
    buf.right[i] *= g;
  }
}

/**
 * The trance gate: a tempo-synced step pattern chopping the signal. `x` opens
 * the gate for `length` of the step, `o` opens it at half level, `.` closes
 * it, and `-` ties the previous open step through this one without a new
 * chop. Whitespace is ignored, so `"x.xx .x-x"` reads in beats.
 *
 * The grid is the theme's tempo counted from the top of the piece (via
 * `curves.offset`), not from the start of the buffer, so previews line up.
 */
export function applyGate(buf: StereoBuffer, spec: Extract<FxSpec, { type: "gate" }>, bpm: number, offset = 0): void {
  const sr = buf.sampleRate;
  const raw = (spec.pattern ?? "x.x.x.x.x.x.x.x.").replace(/\s+/g, "");
  if (!raw.length) return;
  const stepSamples = syncToSeconds(spec.step ?? "1/16", bpm) * sr;
  const length = clamp(spec.length ?? 0.7, 0.05, 1);
  const depth = clamp(spec.depth ?? 1, 0, 1);
  const mix = clamp(spec.mix ?? 1, 0, 1);
  const levels: number[] = [];
  for (let k = 0; k < raw.length; k++) {
    const ch = raw[k];
    if (ch === "-") levels.push(k > 0 ? levels[k - 1] : 0);
    else levels.push(ch === "x" || ch === "X" ? 1 : ch === "o" ? 0.5 : 0);
  }
  const tiedNext = levels.map((_, k) => raw[(k + 1) % raw.length] === "-" && levels[k] > 0);
  const aCoef = 1 - Math.exp(-1 / Math.max(1, (spec.attack ?? 0.002) * sr));
  const rCoef = 1 - Math.exp(-1 / Math.max(1, (spec.release ?? 0.018) * sr));
  let g = 0;
  for (let i = 0; i < buf.length; i++) {
    const pos = (offset + i) / stepSamples;
    const step = Math.floor(pos);
    const frac = pos - step;
    const k = ((step % levels.length) + levels.length) % levels.length;
    const target = levels[k] > 0 && (tiedNext[k] || frac < length) ? levels[k] : 0;
    g += (target - g) * (target > g ? aCoef : rCoef);
    const gain = 1 - depth + depth * g;
    const w = 1 - mix + mix * gain;
    buf.left[i] *= w;
    buf.right[i] *= w;
  }
}

/** Phaser: all-pass stages swept by a sine that is locked to the timeline, so previews match. */
export function applyPhaser(buf: StereoBuffer, spec: Extract<FxSpec, { type: "phaser" }>, bpm: number, offset = 0, period?: number): void {
  const sr = buf.sampleRate;
  const stages = clamp(Math.round(spec.stages ?? 6), 2, 12);
  const rate = spec.sync ? 1 / Math.max(0.01, syncToSeconds(spec.sync, bpm)) : loopRate(Math.max(0.005, spec.rate ?? 0.3), period);
  const lo = Math.log(clamp(spec.min ?? 180, 20, sr * 0.4));
  const hi = Math.log(clamp(spec.max ?? 2400, 20, sr * 0.4));
  const fb = clamp(spec.feedback ?? 0.4, 0, 0.95);
  const mix = clamp(spec.mix ?? 1, 0, 1);
  const stereo = spec.stereo ?? 0;
  const x1 = [new Float64Array(stages), new Float64Array(stages)];
  const y1 = [new Float64Array(stages), new Float64Array(stages)];
  const last = [0, 0];
  let a = [0, 0];
  for (let i = 0; i < buf.length; i++) {
    // the coefficient moves slowly; every 16 samples is plenty
    if ((i & 15) === 0) {
      const ph = ((offset + i) / sr) * rate;
      a = [0, 1].map((ch) => {
        const s = 0.5 - 0.5 * Math.cos(2 * Math.PI * (ph + ch * stereo));
        const t = Math.tan((Math.PI * Math.exp(lo + (hi - lo) * s)) / sr);
        return (t - 1) / (t + 1);
      });
    }
    for (let ch = 0; ch < 2; ch++) {
      const data = ch === 0 ? buf.left : buf.right;
      const dry = data[i];
      let v = dry + last[ch] * fb;
      for (let k = 0; k < stages; k++) {
        const y = a[ch] * v + x1[ch][k] - a[ch] * y1[ch][k];
        x1[ch][k] = v; y1[ch][k] = y; v = y;
      }
      last[ch] = v;
      // equal parts dry and swept is the deepest notch, so that is mix 1
      data[i] = dry * (1 - mix * 0.5) + v * mix * 0.5;
    }
  }
}

/**
 * Flanger. The sweep is exponential in delay time, so the notches move at an
 * even rate in pitch, and it is locked to the timeline like the phaser's.
 */
export function applyFlanger(buf: StereoBuffer, spec: Extract<FxSpec, { type: "flanger" }>, bpm: number, offset = 0, period?: number): void {
  const sr = buf.sampleRate;
  const rate = spec.sync ? 1 / Math.max(0.01, syncToSeconds(spec.sync, bpm)) : loopRate(Math.max(0.002, spec.rate ?? 0.15), period);
  const lo = clamp(spec.delay ?? 0.4, 0.05, 20) * 0.001 * sr;
  const hi = lo + clamp(spec.depth ?? 5, 0, 30) * 0.001 * sr;
  const fb = clamp(spec.feedback ?? 0.6, -0.95, 0.95);
  const mix = clamp(spec.mix ?? 1, 0, 1);
  const stereo = spec.stereo ?? 0;
  const lines = [new DelayLine(hi + 8), new DelayLine(hi + 8)];
  const ratio = Math.log(hi / lo);
  for (let i = 0; i < buf.length; i++) {
    const ph = ((offset + i) / sr) * rate;
    for (let ch = 0; ch < 2; ch++) {
      const data = ch === 0 ? buf.left : buf.right;
      const s = 0.5 - 0.5 * Math.cos(2 * Math.PI * (ph + ch * stereo));
      const dry = data[i];
      // read before write, so the shortest delay is one sample
      const wet = lines[ch].read(Math.max(1, lo * Math.exp(ratio * s)));
      lines[ch].write(dry + softClip(wet * fb));
      data[i] = dry * (1 - mix * 0.5) + wet * mix * 0.5;
    }
  }
}

/**
 * A 90° phase-difference network: two chains of four second-order all-passes
 * (Olli Niemitalo's coefficients), the first followed by one sample of delay.
 * Their outputs are in quadrature from about 20 Hz to within 20 Hz of
 * Nyquist at 44.1 kHz, which is what a single-sideband shifter needs.
 */
const HILBERT_A = [0.6923878, 0.9360654322959, 0.988229522686, 0.9987488452737].map((a) => a * a);
const HILBERT_B = [0.4021921162426, 0.856171088242, 0.9722909545651, 0.9952884791278].map((a) => a * a);
class Hilbert {
  private xa = new Float64Array(12); private ya = new Float64Array(12);
  private xb = new Float64Array(12); private yb = new Float64Array(12);
  private hold = 0;
  i = 0; q = 0;
  tick(x: number): void {
    let a = x, b = x;
    for (let k = 0; k < 4; k++) {
      const j = k * 2;
      const oa = HILBERT_A[k] * (a + this.ya[j + 1]) - this.xa[j + 1];
      this.xa[j + 1] = this.xa[j]; this.xa[j] = a; this.ya[j + 1] = this.ya[j]; this.ya[j] = oa; a = oa;
      const ob = HILBERT_B[k] * (b + this.yb[j + 1]) - this.xb[j + 1];
      this.xb[j + 1] = this.xb[j]; this.xb[j] = b; this.yb[j + 1] = this.yb[j]; this.yb[j] = ob; b = ob;
    }
    this.i = this.hold; this.hold = a; this.q = b;
  }
}

/**
 * Frequency shifter: the analytic signal times a complex carrier. Without a
 * `shift` lane the carrier's phase is a function of the timeline, so a
 * preview from bar 40 beats where the full render does.
 */
export function applyFreqShift(buf: StereoBuffer, spec: Extract<FxSpec, { type: "freqShift" }>, curves?: FxCurves): void {
  const sr = buf.sampleRate;
  const hz = loopRate(spec.hz ?? -12, curves?.period);
  const fb = clamp(spec.feedback ?? 0, 0, 0.9);
  const mix = clamp(spec.mix ?? 1, 0, 1);
  const stereo = spec.stereo ?? 0;
  const delay = clamp(spec.time ?? 0.045, 0.001, 2) * sr;
  const lane = curves?.shift;
  const offset = curves?.offset ?? 0;
  const hil = [new Hilbert(), new Hilbert()];
  const lines = fb > 0 ? [new DelayLine(delay + 8), new DelayLine(delay + 8)] : undefined;
  // A lane in a loop: the carrier must turn a whole number of times per pass, or each pass starts on
  // another phase and the loop does not close. Trim the lane by a constant, at most half a cycle per loop.
  let trim = 0;
  if (lane && curves?.period) {
    const n = Math.min(lane.length, Math.round(curves.period * sr));
    let cycles = 0;
    for (let i = 0; i < n; i++) cycles += lane[i] / sr;
    trim = (Math.round(cycles) - cycles) / curves.period;
  }
  let phase = lane ? 0 : ((offset * hz) / sr) % 1;
  for (let i = 0; i < buf.length; i++) {
    for (let ch = 0; ch < 2; ch++) {
      const data = ch === 0 ? buf.left : buf.right;
      const dry = data[i];
      const back = lines ? softClip(lines[ch].read(delay) * fb) : 0;
      hil[ch].tick(dry + back);
      const w = 2 * Math.PI * (phase + ch * stereo);
      // q leads i by a quarter-cycle, so this is the upper sideband for a positive shift
      const wet = hil[ch].i * Math.cos(w) + hil[ch].q * Math.sin(w);
      if (lines) lines[ch].write(wet);
      data[i] = dry * (1 - mix) + wet * mix;
    }
    phase += (lane ? lane[Math.min(i, lane.length - 1)] + trim : hz) / sr;
    phase -= Math.floor(phase);
  }
}

/** rotor speeds in Hz: [stop, slow, fast], and seconds to cover most of a change */
const ROTARY_HORN = { hz: [0, 0.8, 6.9], up: 0.7, down: 1.1 };
const ROTARY_DRUM = { hz: [0, 0.67, 5.8], up: 4.2, down: 5.5 };

/**
 * Rotary speaker. Each rotor is heard by two microphones `width` apart round
 * the cabinet; a rotor coming towards a microphone is louder, brighter (the
 * horn only) and, through a swept delay, sharp. The horn's throw is 0.45 ms
 * each way and the drum's a quarter of that: the drum mostly throbs.
 */
export function applyRotary(buf: StereoBuffer, spec: Extract<FxSpec, { type: "rotary" }>, curves?: FxCurves): void {
  const sr = buf.sampleRate;
  const depth = clamp(spec.depth ?? 0.7, 0, 1);
  const drive = clamp(spec.drive ?? 0, 0, 4);
  const mix = clamp(spec.mix ?? 1, 0, 1);
  const micAngle = clamp(spec.width ?? 0.8, 0, 1) * 0.25;
  const lane = curves?.rotor;
  const offset = curves?.offset ?? 0;
  const speedOf = (v: number, r: typeof ROTARY_HORN) =>
    loopRate(r.hz[1] + (r.hz[2] - r.hz[1]) * clamp(v, 0, 1), curves?.period);
  const fixed = spec.speed === "stop" ? -1 : spec.speed === "fast" ? 1 : typeof spec.speed === "number" ? spec.speed : 0;
  const target = (i: number, r: typeof ROTARY_HORN) =>
    lane ? speedOf(lane[Math.min(i, lane.length - 1)], r) : fixed < 0 ? 0 : speedOf(fixed, r);
  // rotor state: current speed and angle, in cycles
  const rotors = [ROTARY_HORN, ROTARY_DRUM].map((r) => {
    const hz = target(0, r);
    return { r, hz, ph: lane ? 0 : ((offset / sr) * hz) % 1 };
  });
  const lpL = new Biquad(), lpR = new Biquad(), hpL = new Biquad(), hpR = new Biquad();
  for (const f of [lpL, lpR]) f.setLowpass(800, Math.SQRT1_2, sr);
  for (const f of [hpL, hpR]) f.setHighpass(800, Math.SQRT1_2, sr);
  const hornThrow = 0.00045 * sr * depth, drumThrow = 0.00011 * sr * depth;
  const base = 0.0012 * sr;
  const hornLine = new DelayLine(base * 2 + 16), drumLine = new DelayLine(base * 2 + 16);
  // the horn's treble falls away as it turns from the microphone: one-pole per mic
  const dull = [0, 0];
  const g = drive > 0 ? 1 + drive * 3 : 1;
  const norm = drive > 0 ? 1 / Math.tanh(g * 0.5) * 0.5 : 1;
  for (let i = 0; i < buf.length; i++) {
    let l = buf.left[i], r = buf.right[i];
    if (drive > 0) { l = Math.tanh(l * g) * norm; r = Math.tanh(r * g) * norm; }
    const mono = 0.5 * (l + r);
    // fourth-order Linkwitz-Riley split: the two bands sum flat
    const low = lpR.tick(lpL.tick(mono));
    const high = hpR.tick(hpL.tick(mono));
    hornLine.write(high); drumLine.write(low);
    for (const s of rotors) {
      const want = target(i, s.r);
      const tau = (want > s.hz ? s.r.up : s.r.down) * 0.4 * sr;
      s.hz += (want - s.hz) / tau;
      s.ph += s.hz / sr; s.ph -= Math.floor(s.ph);
    }
    const out = [0, 0];
    for (let m = 0; m < 2; m++) {
      const side = m === 0 ? -micAngle : micAngle;
      // 1 when the rotor faces this microphone, -1 when it faces away
      const hf = Math.cos(2 * Math.PI * (rotors[0].ph - side));
      const df = Math.cos(2 * Math.PI * (rotors[1].ph - side));
      // the delay is shortest a quarter-turn before facing: approaching
      const hv = hornLine.read(base - hornThrow * Math.sin(2 * Math.PI * (rotors[0].ph - side)));
      const dv = drumLine.read(base - drumThrow * Math.sin(2 * Math.PI * (rotors[1].ph - side)));
      const k = 0.25 + 0.75 * (1 - depth * 0.5 * (1 - hf));
      dull[m] += (hv - dull[m]) * k;
      const horn = dull[m] * (1 - depth * 0.3 * (1 - hf));
      const drum = dv * (1 - depth * 0.22 * (1 - df));
      out[m] = horn + drum;
    }
    buf.left[i] = buf.left[i] * (1 - mix) + out[0] * mix;
    buf.right[i] = buf.right[i] * (1 - mix) + out[1] * mix;
  }
}
