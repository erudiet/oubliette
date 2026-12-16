/** Pitch and vowel: formant filter, pitch shifter, subharmonic generator. */

import {
  Biquad, DelayLine, Noise, PitchShifter, Reverb, SVF, clamp, dbToLin, linToDb, makeBuffer, makeReverb,
  oversampled, type StereoBuffer,
} from "../dsp.js";
import { Rng } from "../util/rng.js";
import { midiToHz, noteToMidi } from "../util/theory.js";
import type { FxSpec } from "../types/index.js";
import { type FxCurves, softClip, syncToSeconds } from "./common.js";

/**
 * Vowel formants of an adult male voice (Peterson & Barney / the Csound
 * table): centre Hz, level dB, bandwidth Hz for the first four formants.
 *
 * Ordered u o a e i: round the vowel triangle from back to front, with the
 * second formant rising all the way. That is the axis `vowel` positions run
 * along, so any glide on it is one a mouth can make — "oo-oh-ah" and
 * "ah-eh-ee" — instead of passing through unrelated vowels.
 */
const FORMANTS: [number, number, number][][] = [
  [[350, 0, 40], [600, -20, 80], [2400, -32, 100], [2675, -28, 120]],
  [[400, 0, 40], [750, -11, 80], [2400, -21, 100], [2600, -20, 120]],
  [[600, 0, 60], [1040, -7, 70], [2250, -9, 110], [2450, -9, 120]],
  [[400, 0, 40], [1620, -12, 80], [2400, -9, 100], [2800, -12, 120]],
  [[250, 0, 60], [1750, -30, 90], [2600, -16, 100], [3050, -22, 120]],
];
const VOWELS = "uoaei";
/** per-vowel output trim, dB: "i" and "u" put a low first formant on a strong harmonic */
const VOWEL_TRIM = [-3.5, 0, 0, 0, -7.5];

/** "u" -> 0, "o" 1, "a" 2, "e" 3, "i" 4; a number passes through, clamped to the axis. */
function vowelPosition(v: string | number | undefined): number {
  if (typeof v === "number") return clamp(v, 0, 4);
  const i = VOWELS.indexOf((v ?? "a").toLowerCase());
  if (i < 0) throw new Error(`formant: unknown vowel "${v}" (expected one of u o a e i, or 0..4 along that axis)`);
  return i;
}

/**
 * Formant filter: four resonant band-passes at the formants of a sung vowel,
 * morphing along u–o–a–e–i. A buzzy source (a saw, a pulse, a driven bass)
 * comes out talking. That is the barked chant and the "yoi" bass of EBM, the
 * vocoder-less robot voice, and a way to give a drone a throat.
 *
 * The vowel is fixed, stepped by `pattern` on the beat grid (aligned to the
 * top of the piece like `gate`, so a preview chops on the same grid), or
 * driven by a `vowel` automation lane, which wins over both.
 */
export function applyFormant(
  buf: StereoBuffer, spec: Extract<FxSpec, { type: "formant" }>, bpm: number, curves?: FxCurves,
): void {
  const sr = buf.sampleRate;
  const mix = clamp(spec.mix ?? 1, 0, 1);
  const shift = clamp(spec.shift ?? 1, 0.25, 4);
  const bwScale = clamp(spec.bandwidth ?? 1.5, 0.3, 8);
  const glide = Math.exp(-1 / (Math.max(0.0005, spec.glide ?? 0.03) * sr));
  const fixed = vowelPosition(spec.vowel);

  const pattern = spec.pattern ? [...spec.pattern.replace(/\s+/g, "")].map((c) => {
    if (c === "-") return -1;
    return vowelPosition(c);
  }) : undefined;
  const stepSamples = syncToSeconds(spec.step ?? "1/4", bpm) * sr;
  const offset = curves?.offset ?? 0;

  const filters = [0, 1, 2, 3].map(() => [new SVF(), new SVF()] as const);
  // Four unity-peak bands pass far less than a broadband input; this puts a
  // saw through any vowel back at roughly its own level.
  const makeup = dbToLin(spec.gain ?? 15.5);
  let pos = fixed;
  let heldPattern = fixed;

  for (let i = 0; i < buf.length; i++) {
    let target = fixed;
    if (curves?.vowel) target = clamp(curves.vowel[i], 0, 4);
    else if (pattern) {
      const step = Math.floor((i + offset) / stepSamples) % pattern.length;
      const v = pattern[step];
      if (v >= 0) heldPattern = v;
      target = heldPattern;
    }
    pos = target + (pos - target) * glide;

    const lo = Math.min(3, Math.floor(pos));
    const frac = pos - lo;
    const a = FORMANTS[lo], b = FORMANTS[lo + 1];
    const inL = buf.left[i], inR = buf.right[i];
    const trim = dbToLin(VOWEL_TRIM[lo] + (VOWEL_TRIM[lo + 1] - VOWEL_TRIM[lo]) * frac);
    let l = 0, r = 0;
    for (let f = 0; f < 4; f++) {
      const hz = (a[f][0] + (b[f][0] - a[f][0]) * frac) * shift;
      const db = a[f][1] + (b[f][1] - a[f][1]) * frac;
      const bw = (a[f][2] + (b[f][2] - a[f][2]) * frac) * bwScale * shift;
      // SVF band-pass peaks at 1/k with k = 2 - 2q; k = bw/hz is a band of bw Hz,
      // and scaling by k brings the peak back to unity.
      const k = clamp(bw / hz, 0.01, 2);
      const q = 1 - k / 2;
      const g = dbToLin(db) * k;
      l += filters[f][0].tick(inL, hz, q, sr, "bp") * g;
      r += filters[f][1].tick(inR, hz, q, sr, "bp") * g;
    }
    buf.left[i] = inL * (1 - mix) + l * makeup * trim * mix;
    buf.right[i] = inR * (1 - mix) + r * makeup * trim * mix;
  }
}

/**
 * Delay-line pitch shifter (see `PitchShifter`). Feedback re-enters the
 * shifter, so each pass moves another `semis` — a spiral that `damp` darkens
 * as it goes.
 */
export function applyPitchShift(buf: StereoBuffer, spec: Extract<FxSpec, { type: "pitchShift" }>): void {
  const sr = buf.sampleRate;
  const semis = clamp(spec.semis ?? -12, -24, 24);
  const windowMs = clamp(spec.window ?? 70, 10, 400);
  const fb = clamp(spec.feedback ?? 0, 0, 0.9);
  const mix = clamp(spec.mix ?? 0.5, 0, 1);
  for (const ch of [buf.left, buf.right]) {
    const shifter = new PitchShifter(semis, windowMs, sr);
    const damp = new Biquad(); damp.setLowpass(spec.damp ?? 6000, 0.707, sr);
    let wetPrev = 0;
    for (let i = 0; i < ch.length; i++) {
      const x = ch[i];
      const wet = shifter.tick(x + damp.tick(wetPrev) * fb);
      wetPrev = wet;
      ch[i] = x * (1 - mix) + wet * mix;
    }
  }
}

/**
 * Subharmonic generator. A low-passed copy of the input drives a Schmitt
 * trigger; every rising crossing measures one period of the fundamental, and
 * every `divide`-th one restarts a tone running at the measured period times
 * `divide`, so the undertone stays phase-locked to the source. Its level
 * follows the input's envelope. With `rough` each new undertone cycle gets a
 * seeded nudge to its length and level — the irregular period-doubling that
 * makes a growl rasp instead of hum. After 50 ms without a crossing (a rest,
 * or a pitch below 20 Hz) the tone fades out rather than drone on.
 */
export function applySubharmonic(buf: StereoBuffer, spec: Extract<FxSpec, { type: "subharmonic" }>, seed: number): void {
  const sr = buf.sampleRate;
  const divide = spec.divide === 3 ? 3 : 2;
  const square = (spec.shape ?? "square") === "square";
  const track = clamp(spec.track ?? 900, 60, 5000);
  const rough = clamp(spec.rough ?? 0, 0, 1);
  const level = dbToLin(spec.gain ?? 0) * (square ? 1.1 : 1.57);
  const mix = clamp(spec.mix ?? 0.5, 0, 1);
  const maxPeriod = sr / 20;
  const minPeriod = sr / (track * 1.5);
  const envAtk = Math.exp(-1 / (0.003 * sr));
  const envRel = Math.exp(-1 / (0.05 * sr));
  const gateRate = 1 / (0.01 * sr);
  const rng = new Rng(seed);
  [buf.left, buf.right].forEach((ch, c) => {
    const r = rng.fork(c + 1);
    const det = [new Biquad(), new Biquad()];
    for (const b of det) b.setLowpass(track, 0.707, sr);
    const hp = new Biquad(); hp.setHighpass(30, 0.707, sr);
    const tone = [new Biquad(), new Biquad()];
    for (const b of tone) b.setLowpass(clamp(spec.tone ?? 2500, 100, sr * 0.45), 0.707, sr);
    let env = 0, detEnv = 0, armed = false;
    let last = -Infinity, count = 0;
    let phase = 0, inc = 0, jitter = 1, gate = 0;
    for (let i = 0; i < ch.length; i++) {
      const x = ch[i];
      const ax = Math.abs(x);
      env = ax > env ? ax + (env - ax) * envAtk : ax + (env - ax) * envRel;
      const v = hp.tick(det[1].tick(det[0].tick(x)));
      const av = Math.abs(v);
      detEnv = av > detEnv ? av + (detEnv - av) * envAtk : av + (detEnv - av) * envRel;
      const h = detEnv * 0.1;
      if (v < -h) armed = true;
      else if (armed && v > h && detEnv > 1e-5) {
        armed = false;
        const period = i - last;
        last = i;
        if (period >= minPeriod && period <= maxPeriod) {
          if (++count % divide === 0) {
            phase = 0;
            inc = 1 / (period * divide * (1 + rough * 0.12 * r.bi()));
            jitter = 1 + rough * 0.5 * r.bi();
          }
        } else {
          count = 0;
        }
      }
      const live = inc > 0 && i - last < 0.05 * sr;
      gate = live ? Math.min(1, gate + gateRate) : Math.max(0, gate - gateRate);
      let sub = 0;
      if (gate > 0) {
        phase += inc;
        const p = phase - Math.floor(phase);
        sub = (square ? (p < 0.5 ? 1 : -1) : Math.sin(2 * Math.PI * p)) * env * jitter * level * gate;
      }
      sub = tone[1].tick(tone[0].tick(sub));
      ch[i] = x * (1 - mix) + sub * mix;
    }
  });
}
