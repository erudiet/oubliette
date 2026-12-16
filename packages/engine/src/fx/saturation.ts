/** Nonlinear colour: drive, bitcrush, tape, distortion, amp and cabinet, clipper. */

import {
  Biquad, DelayLine, Noise, PitchShifter, Reverb, SVF, clamp, dbToLin, linToDb, makeBuffer, makeReverb,
  oversampled, type StereoBuffer,
} from "../dsp.js";
import { Rng } from "../util/rng.js";
import { midiToHz, noteToMidi } from "../util/theory.js";
import type { FxSpec } from "../types/index.js";
import { type FxCurves, loopRate, softClip, syncToSeconds } from "./common.js";

export function applyDrive(buf: StereoBuffer, spec: Extract<FxSpec, { type: "drive" }>): void {
  const amount = Math.max(0, spec.amount ?? 2);
  const mix = clamp(spec.mix ?? 1, 0, 1);
  const comp = 1 / softClip(amount);
  const toneL = new Biquad(); const toneR = new Biquad();
  const toneHz = spec.tone ?? 8000;
  toneL.setLowpass(toneHz, 0.707, buf.sampleRate);
  toneR.setLowpass(toneHz, 0.707, buf.sampleRate);
  for (let i = 0; i < buf.length; i++) {
    const l = toneL.tick(softClip(buf.left[i] * amount) * comp);
    const r = toneR.tick(softClip(buf.right[i] * amount) * comp);
    buf.left[i] = buf.left[i] * (1 - mix) + l * mix;
    buf.right[i] = buf.right[i] * (1 - mix) + r * mix;
  }
}

export function applyBitcrush(buf: StereoBuffer, spec: Extract<FxSpec, { type: "bitcrush" }>): void {
  const bits = clamp(spec.bits ?? 12, 1, 24);
  const levels = Math.pow(2, bits) / 2;
  const mix = clamp(spec.mix ?? 1, 0, 1);
  const targetRate = spec.rate ?? buf.sampleRate;
  const hold = Math.max(1, Math.round(buf.sampleRate / targetRate));
  let hl = 0, hr = 0;
  for (let i = 0; i < buf.length; i++) {
    if (i % hold === 0) {
      hl = Math.round(buf.left[i] * levels) / levels;
      hr = Math.round(buf.right[i] * levels) / levels;
    }
    buf.left[i] = buf.left[i] * (1 - mix) + hl * mix;
    buf.right[i] = buf.right[i] * (1 - mix) + hr * mix;
  }
}

/**
 * Tape: the single most important effect for this genre. Combines soft
 * saturation, wow (slow pitch drift), flutter (fast pitch wobble), hiss and a
 * gentle high rolloff — i.e. everything that makes a 1993 cassette dub sound
 * like a 1993 cassette dub.
 *
 * `wow` and `flutter` are what a deck's spec sheet quotes: the peak deviation
 * of tape speed, as a fraction. Pitch follows the *rate of change* of the read
 * delay, so the delay is built as a sum of sines whose amplitudes are each
 * component's speed share divided by its angular rate — the deviation can
 * never exceed what was asked for, however the components line up. Wow is
 * three incommensurate slow sines with seeded phases, so it never settles into
 * a metronomic vibrato; flutter is two fast ones, the capstan and the idler.
 * (An earlier version drove the delay from leaky-integrated pink noise; its
 * fast edges turned `wow: 0.001` into ±60 cents of pitch jitter.)
 */
export function applyTape(buf: StereoBuffer, spec: Extract<FxSpec, { type: "tape" }>, seed: number, period?: number): void {
  const sr = buf.sampleRate;
  const drive = spec.drive ?? 1.4;
  const wow = spec.wow ?? 0.0025;
  const flutter = spec.flutter ?? 0.0008;
  const hiss = spec.hiss ?? 0.0006;
  const rolloff = spec.rolloff ?? 12000;

  const maxDelay = 0.02 * sr;
  const dl = new DelayLine(maxDelay + 8);
  const dr = new DelayLine(maxDelay + 8);
  const base = 0.01 * sr;
  const noise = new Noise(seed, "pink");
  const lpL = new Biquad(); const lpR = new Biquad();
  lpL.setLowpass(rolloff, 0.707, sr);
  lpR.setLowpass(rolloff, 0.707, sr);
  const comp = 1 / softClip(drive);

  // Record crackle: sparse, short noise bursts at a skewed random level, so
  // most clicks are faint ticks and a few are pops. Its own generators, made
  // only when asked for, so a tape without crackle renders the bytes it
  // always did.
  const crackleRate = Math.max(0, spec.crackle ?? 0);
  const crackleRng = crackleRate > 0 ? new Rng(seed ^ 0x2c1b3c6d) : undefined;
  const crackleNoise = crackleRate > 0 ? new Noise(seed ^ 0x68e31da4, "white") : undefined;
  const clickP = crackleRate / sr;
  const clickPeak = dbToLin(spec.crackleLevel ?? -30);
  let clickEnv = 0, clickDecay = 0, clickL = 0, clickR = 0, clickPrev = 0;

  // [Hz, share of the peak speed deviation]; the shares of each sum to 1
  const WOW: [number, number][] = [[0.43, 0.5], [0.71, 0.33], [1.27, 0.17]];
  const FLUTTER: [number, number][] = [[6.3, 0.6], [11.3, 0.4]];
  const phaseRng = new Rng(seed ^ 0x5f3759df);
  const mods = [
    ...WOW.map(([hz, share]) => ({ w: 2 * Math.PI * loopRate(hz, period), depth: clamp(wow, 0, 0.02) * share, ph: phaseRng.next() * 2 * Math.PI })),
    ...FLUTTER.map(([hz, share]) => ({ w: 2 * Math.PI * loopRate(hz, period), depth: clamp(flutter, 0, 0.02) * share, ph: phaseRng.next() * 2 * Math.PI })),
  ].map((m) => ({ ...m, amp: (m.depth / m.w) * sr })); // delay amplitude in samples for that speed deviation

  for (let i = 0; i < buf.length; i++) {
    const t = i / sr;
    let mod = base;
    for (const m of mods) mod += m.amp * Math.sin(m.w * t + m.ph);
    dl.write(buf.left[i]);
    dr.write(buf.right[i]);
    let l = dl.read(mod);
    let r = dr.read(mod * 1.003);
    let cl = 0, cr = 0;
    if (crackleRng && crackleNoise) {
      if (crackleRng.next() < clickP) {
        const level = clickPeak * (0.04 + 0.96 * Math.pow(crackleRng.next(), 4));
        const pan = crackleRng.bi() * 0.6;
        clickL = level * (1 - pan);
        clickR = level * (1 + pan);
        clickEnv = 1;
        // 0.15-1.2 ms: a tick, occasionally a pop
        clickDecay = Math.exp(-1 / (sr * (0.00015 + 0.00105 * crackleRng.next())));
      }
      if (clickEnv > 1e-4) {
        // First difference of the noise: the pop is all edge and no thud.
        const w = crackleNoise.tick();
        const c = (w - clickPrev) * clickEnv;
        clickPrev = w;
        cl = c * clickL;
        cr = c * clickR;
        clickEnv *= clickDecay;
      }
    }
    l = lpL.tick(softClip(l * drive) * comp + cl) + noise.tick() * hiss;
    r = lpR.tick(softClip(r * drive) * comp + cr) + noise.tick() * hiss;
    buf.left[i] = l;
    buf.right[i] = r;
  }
}

function fold(x: number): number {
  let y = x;
  for (let i = 0; i < 4 && (y > 1 || y < -1); i++) {
    if (y > 1) y = 2 - y;
    else if (y < -1) y = -2 - y;
  }
  return y;
}

/**
 * Distortion with teeth. `drive` is a gentle tape-ish saturator; this is the
 * one that turns two detuned saws into a reese and a sine into a hard kick.
 */
export function applyDistort(
  buf: StereoBuffer, spec: Extract<FxSpec, { type: "distort" }>, driveCurve?: Float32Array,
): void {
  const sr = buf.sampleRate;
  const amount = Math.max(0.01, spec.amount ?? 3);
  const mix = clamp(spec.mix ?? 1, 0, 1);
  const mode = spec.mode ?? "tanh";
  const toneL = new Biquad(); const toneR = new Biquad();
  const toneHz = spec.tone ?? 12000;
  toneL.setLowpass(Math.min(toneHz, sr * 0.45), 0.707, sr);
  toneR.setLowpass(Math.min(toneHz, sr * 0.45), 0.707, sr);

  const shape = (x: number): number => {
    switch (mode) {
      case "clip": return clamp(x, -1, 1);
      case "fold": return fold(x);
      // Asymmetric, so it generates even harmonics as well as odd — the
      // difference between "distorted" and "thick".
      case "rectify": return x >= 0 ? Math.tanh(x) : Math.tanh(x * 0.35);
      default: return Math.tanh(x);
    }
  };
  // Normalising by the shaper's response to the drive level keeps the fader
  // where it was when you turn the knob up.
  const comp = 1 / Math.max(0.05, Math.abs(shape(amount)));
  // An automated drive re-derives the loudness compensation per sample, so a
  // lane that pushes the rumble from 3 to 9 changes its grit, not its level.
  const amountAt = driveCurve
    ? (i: number) => Math.max(0.01, driveCurve[Math.min(i, driveCurve.length - 1)])
    : () => amount;
  const compAt = driveCurve
    ? (a: number) => 1 / Math.max(0.05, Math.abs(shape(a)))
    : () => comp;
  if ((spec.oversample ?? 1) > 1) {
    applyDistortOversampled(buf, spec, shape, amountAt, compAt, mix, toneL, toneR);
    return;
  }
  // Asymmetric and folding shapers both make DC; left in, it eats headroom on
  // the master and shifts every peak reading.
  let x1L = 0, y1L = 0, x1R = 0, y1R = 0;
  const dc = Math.exp(-2 * Math.PI * 12 / sr);

  for (let i = 0; i < buf.length; i++) {
    const a = amountAt(i);
    const c = compAt(a);
    let l = toneL.tick(shape(buf.left[i] * a) * c);
    let r = toneR.tick(shape(buf.right[i] * a) * c);
    const l0 = l, r0 = r;
    l = l - x1L + dc * y1L; x1L = l0; y1L = l;
    r = r - x1R + dc * y1R; x1R = r0; y1R = r;
    buf.left[i] = buf.left[i] * (1 - mix) + l * mix;
    buf.right[i] = buf.right[i] * (1 - mix) + r * mix;
  }
}

export function applyDistortOversampled(
  buf: StereoBuffer, spec: Extract<FxSpec, { type: "distort" }>, shape: (x: number) => number,
  amountAt: (i: number) => number, compAt: (a: number) => number, mix: number, toneL: Biquad, toneR: Biquad,
): void {
  const sr = buf.sampleRate;
  const dry = mix < 1 ? { l: new Float32Array(buf.left), r: new Float32Array(buf.right) } : undefined;
  const factor = Math.max(1, Math.round(spec.oversample ?? 2));
  // `oversampled` calls back `factor` times per input sample, in order.
  let calls = 0;
  oversampled(buf, factor, (l, r, out) => {
    const a = amountAt(Math.floor(calls++ / factor));
    const c = compAt(a);
    out[0] = shape(l * a) * c;
    out[1] = shape(r * a) * c;
  });
  let x1L = 0, y1L = 0, x1R = 0, y1R = 0;
  const dc = Math.exp(-2 * Math.PI * 12 / sr);
  for (let i = 0; i < buf.length; i++) {
    let l = toneL.tick(buf.left[i]);
    let r = toneR.tick(buf.right[i]);
    const l0 = l, r0 = r;
    l = l - x1L + dc * y1L; x1L = l0; y1L = l;
    r = r - x1R + dc * y1R; x1R = r0; y1R = r;
    buf.left[i] = dry ? dry.l[i] * (1 - mix) + l * mix : l;
    buf.right[i] = dry ? dry.r[i] * (1 - mix) + r * mix : r;
  }
}

/** One channel of the `amp` insert's linear parts, so L and R keep separate filter state. */
class AmpChannel {
  tight = new Biquad(); hump = new Biquad();
  stack = [new Biquad(), new Biquad(), new Biquad()];
  cab: Biquad[] = [];
  /** interstage one-pole states at the oversampled rate: [lp, dcX, dcY] per stage */
  st = new Float64Array(9);
  env = 0;
}

/** cabinet voicings: hp, [peak hz, dB, q]..., lp (24 dB/oct) */
const AMP_CABS: Record<string, { hp: number; peaks: [number, number, number][]; lp: number }> = {
  "4x12": { hp: 72, peaks: [[112, 4.5, 1.3], [420, -3.5, 0.9], [1350, 2, 2.2], [2400, 4, 1.6], [3500, -6, 3.5]], lp: 4900 },
  "2x15": { hp: 38, peaks: [[68, 4.5, 1.2], [480, -4, 0.8], [1500, 2.5, 1.2]], lp: 3100 },
  radio: { hp: 330, peaks: [[900, 5, 1.6], [2100, 4, 2.2]], lp: 2900 },
};

/**
 * Amplifier and cabinet. The shaping runs at 4x: three stages at 40 dB make
 * harmonics far past Nyquist, and the cabinet low-pass cannot remove what has
 * already folded down under it.
 */
export function applyAmp(buf: StereoBuffer, spec: Extract<FxSpec, { type: "amp" }>): void {
  const sr = buf.sampleRate;
  const OS = 4;
  const hi = sr * OS;
  const mix = clamp(spec.mix ?? 1, 0, 1);
  const gainDb = clamp(spec.gain ?? 30, 0, 66);
  // the first stage takes the most, as in a cascaded preamp
  const g = [dbToLin(gainDb * 0.45), dbToLin(gainDb * 0.3), dbToLin(gainDb * 0.25)];
  const bias = clamp(spec.bias ?? 0.3, 0, 1) * 0.6;
  const sag = clamp(spec.sag ?? 0, 0, 1);
  const cab = spec.cab && spec.cab !== "none" ? AMP_CABS[spec.cab] : spec.cab === "none" ? undefined : AMP_CABS["4x12"];
  const level = dbToLin((spec.level ?? 0) - 12);
  const chans = [new AmpChannel(), new AmpChannel()];
  for (const c of chans) {
    c.tight.setHighpass(clamp(spec.tight ?? 80, 20, 800), 0.707, sr);
    c.hump.setPeak(780, 5, 0.6, sr);
    c.stack[0].setLowShelf(120, spec.bass ?? 0, sr);
    c.stack[1].setPeak(650, spec.mid ?? 0, 0.7, sr);
    c.stack[2].setHighShelf(3000, spec.treble ?? 0, sr);
    if (cab) {
      const hp = new Biquad(); hp.setHighpass(cab.hp, 0.9, sr); c.cab.push(hp);
      for (const [f, db, q] of cab.peaks) { const b = new Biquad(); b.setPeak(f, db, q, sr); c.cab.push(b); }
      for (const q of [0.54, 1.31]) { const b = new Biquad(); b.setLowpass(cab.lp, q, sr); c.cab.push(b); }
    }
    const pr = new Biquad(); pr.setPeak(3600, spec.presence ?? 0, 1.1, sr); c.cab.push(pr);
  }
  const dry = mix < 1 ? { l: new Float32Array(buf.left), r: new Float32Array(buf.right) } : undefined;
  const envA = Math.exp(-1 / (0.004 * sr)), envR = Math.exp(-1 / (0.15 * sr));
  // pre-shaping at the base rate; the sag follower rides the tightened input
  const sagL = sag > 0 ? new Float32Array(buf.length) : undefined;
  const sagR = sag > 0 ? new Float32Array(buf.length) : undefined;
  for (let i = 0; i < buf.length; i++) {
    for (let ch = 0; ch < 2; ch++) {
      const c = chans[ch];
      const data = ch === 0 ? buf.left : buf.right;
      const x = c.hump.tick(c.tight.tick(data[i]));
      data[i] = x;
      if (sag > 0) {
        const a = Math.abs(x);
        c.env = a > c.env ? a + (c.env - a) * envA : a + (c.env - a) * envR;
        (ch === 0 ? sagL! : sagR!)[i] = 1 / (1 + sag * 3 * Math.min(1, c.env * 2));
      }
    }
  }
  const lpK = 1 - Math.exp(-2 * Math.PI * 7200 / hi);
  const dcK = Math.exp(-2 * Math.PI * 30 / hi);
  const off = Math.tanh(bias);
  const stage = (c: AmpChannel, k: number, x: number): number => {
    // asymmetric: the positive half clips sooner than the negative
    let y = Math.tanh(x * g[k] + bias) - off;
    const o = k * 3;
    c.st[o] += lpK * (y - c.st[o]); y = c.st[o];
    const d = y - c.st[o + 1] + dcK * c.st[o + 2];
    c.st[o + 1] = y; c.st[o + 2] = d;
    return d;
  };
  let calls = 0;
  oversampled(buf, OS, (l, r, out) => {
    const i = Math.floor(calls++ / OS);
    const sl = sagL ? sagL[i] : 1, sR = sagR ? sagR[i] : 1;
    out[0] = stage(chans[0], 2, stage(chans[0], 1, stage(chans[0], 0, l * sl)));
    out[1] = stage(chans[1], 2, stage(chans[1], 1, stage(chans[1], 0, r * sR)));
  });
  for (let i = 0; i < buf.length; i++) {
    for (let ch = 0; ch < 2; ch++) {
      const c = chans[ch];
      const data = ch === 0 ? buf.left : buf.right;
      let y = data[i];
      for (const b of c.stack) y = b.tick(y);
      for (const b of c.cab) y = b.tick(y);
      y *= level;
      data[i] = dry ? (ch === 0 ? dry.l : dry.r)[i] * (1 - mix) + y * mix : y;
    }
  }
}

/** Soft clipper with a tanh knee into a hard ceiling, oversampled. */
export function applyClipper(buf: StereoBuffer, spec: Extract<FxSpec, { type: "clipper" }>): void {
  const drive = dbToLin(spec.drive ?? 0);
  const ceil = dbToLin(spec.ceiling ?? -0.3);
  const knee = clamp(spec.knee ?? 0.5, 0, 1);
  const mix = clamp(spec.mix ?? 1, 0, 1);
  const t = ceil * (1 - knee * 0.6);
  const span = Math.max(1e-6, ceil - t);
  const clip = (x: number): number => {
    const a = Math.abs(x);
    if (a <= t) return x;
    const y = knee > 0 ? t + span * Math.tanh((a - t) / span) : ceil;
    return x < 0 ? -y : y;
  };
  const dry = mix < 1 ? { l: new Float32Array(buf.left), r: new Float32Array(buf.right) } : undefined;
  oversampled(buf, spec.oversample ?? 4, (l, r, out) => {
    out[0] = clip(l * drive);
    out[1] = clip(r * drive);
  });
  if (dry) {
    for (let i = 0; i < buf.length; i++) {
      buf.left[i] = dry.l[i] * drive * (1 - mix) + buf.left[i] * mix;
      buf.right[i] = dry.r[i] * drive * (1 - mix) + buf.right[i] * mix;
    }
  }
}
