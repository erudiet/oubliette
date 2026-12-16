/** Reverb inserts and resonant rooms: reverb, reverse and gated reverb, tuned resonator. */

import {
  Biquad, DelayLine, Noise, PitchShifter, Reverb, SVF, clamp, dbToLin, linToDb, makeBuffer, makeReverb,
  oversampled, type StereoBuffer,
} from "../dsp.js";
import { Rng } from "../util/rng.js";
import { midiToHz, noteToMidi } from "../util/theory.js";
import type { FxSpec } from "../types/index.js";
import { type FxCurves, softClip, syncToSeconds } from "./common.js";

/** A reverb on one track, for sound design — see the `reverb` FxSpec. */
export function applyReverbInsert(buf: StereoBuffer, spec: Extract<FxSpec, { type: "reverb" }>, period?: number): void {
  const rv = makeReverb(spec, buf.sampleRate, period);
  const wet = spec.mix ?? 0.5;
  const dry = spec.dry ?? 1;
  for (let i = 0; i < buf.length; i++) {
    const [wl, wr] = rv.tick(buf.left[i], buf.right[i]);
    buf.left[i] = buf.left[i] * dry + wl * wet;
    buf.right[i] = buf.right[i] * dry + wr * wet;
  }
}

/**
 * Reverse reverb: flip the buffer, reverb it, flip it back. The tail arrives
 * *before* the hit that caused it, which is the swell that runs into a drop.
 * Only possible because the whole render is offline.
 */
export function applyReverseReverb(buf: StereoBuffer, spec: Extract<FxSpec, { type: "reverseReverb" }>): void {
  const n = buf.length;
  const mix = clamp(spec.mix ?? 0.5, 0, 1);
  const rev = new Reverb({ size: spec.size ?? 0.8, damp: spec.damp ?? 0.4, predelay: 0 }, buf.sampleRate);
  const wet = makeBuffer(n, buf.sampleRate);
  for (let i = 0; i < n; i++) {
    const j = n - 1 - i;
    const [wl, wr] = rev.tick(buf.left[j], buf.right[j]);
    wet.left[j] = wl;
    wet.right[j] = wr;
  }
  for (let i = 0; i < n; i++) {
    buf.left[i] += wet.left[i] * mix;
    buf.right[i] += wet.right[i] * mix;
  }
}

/**
 * Gated reverb. The reverb runs on the whole signal; a gate keyed from the dry
 * input opens on each hit, stays open for `hold` seconds, then closes in
 * `release`. The key is the input itself, so it is deterministic and needs no
 * note schedule — one lane of a kit is one hit source.
 */
export function applyGatedReverb(buf: StereoBuffer, spec: Extract<FxSpec, { type: "gatedReverb" }>): void {
  const sr = buf.sampleRate;
  const mix = Math.max(0, spec.mix ?? 0.6);
  const hold = Math.max(0.005, spec.hold ?? 0.22) * sr;
  const threshold = Math.pow(10, (spec.threshold ?? -30) / 20);
  const rel = Math.exp(-1 / (Math.max(0.001, spec.release ?? 0.012) * sr));
  const att = Math.exp(-1 / (0.0008 * sr));
  const keyRel = Math.exp(-1 / (0.004 * sr));
  const rev = new Reverb(
    { size: spec.size ?? 0.82, damp: spec.damp ?? 0.3, width: 1, predelay: 4, lowcut: spec.lowcut ?? 250 },
    sr,
  );
  let key = 0, timer = 0, gain = 0;
  for (let i = 0; i < buf.length; i++) {
    const inL = buf.left[i], inR = buf.right[i];
    const a = Math.max(Math.abs(inL), Math.abs(inR));
    key = a > key ? a : key * keyRel;
    if (key > threshold) timer = hold;
    else if (timer > 0) timer--;
    const target = timer > 0 ? 1 : 0;
    gain = target > gain ? target + (gain - target) * att : target + (gain - target) * rel;
    const [wl, wr] = rev.tick(inL, inR);
    buf.left[i] = inL + wl * gain * mix;
    buf.right[i] = inR + wr * gain * mix;
  }
}

/**
 * Output scale that brings a damped feedback comb back to unity power gain.
 * Averaged over the comb's ripple, a loop gain r passes 1 / (1 - r²) of the
 * power; r falls with frequency through the one-pole `a`, so the average is
 * taken over a pink-weighted spectrum (equal weight per octave, 30 Hz up),
 * which is how most of what goes into a resonator is distributed.
 */
function combNorm(g: number, a: number, sr: number): number {
  const lo = Math.log(30), hi = Math.log(sr * 0.45);
  const n = 96;
  let sum = 0;
  for (let k = 0; k < n; k++) {
    const w = (2 * Math.PI * Math.exp(lo + ((k + 0.5) / n) * (hi - lo))) / sr;
    const h2 = ((1 - a) ** 2) / (1 - 2 * a * Math.cos(w) + a * a);
    sum += 1 / (1 - g * g * h2);
  }
  return Math.sqrt(n / sum);
}

/**
 * Loop gain of a driven comb. Linear from the comb's own `g` at drive 0 to
 * unity at 0.9, so the lower range only lengthens the ring; then steeply on
 * to 1.25 at drive 1. A loop gain only just over unity settles where
 * tanh(G·y) = y, which for G = 1.02 is a quarter of full scale — too faint
 * to be the howl — while 1.25 holds it near three quarters, saturated
 * enough to growl.
 */
function loopGain(g: number, drive: number): number {
  return drive <= 0.9 ? g + ((1 - g) * drive) / 0.9 : 1 + (drive - 0.9) * 2.5;
}

/**
 * Tuned resonator: one feedback comb per note, each with a one-pole low-pass
 * in its loop. The loop gain is set from `decay` per comb, so every pitch
 * rings for the same time, and each comb is scaled by `combNorm` so a
 * broadband input comes out at about the level it went in.
 *
 * With `drive` the loop saturates through a tanh and its gain is pushed
 * towards and past unity (see `loopGain`): the ring compresses and lengthens,
 * and past 0.9 a comb sustains itself — a howl whose level the tanh holds.
 * `drift` walks each comb's tuning on its own seeded path, so the howl
 * wanders.
 */
export function applyResonator(
  buf: StereoBuffer, spec: Extract<FxSpec, { type: "resonator" }>, seed: number, driveCurve?: Float32Array,
): void {
  const sr = buf.sampleRate;
  const notes = spec.notes ?? [];
  if (!notes.length) return;
  const mix = clamp(spec.mix ?? 1, 0, 1);
  const decay = Math.max(0.05, spec.decay ?? 1.5);
  const width = clamp(spec.width ?? 0.5, 0, 1);
  const drive = clamp(spec.drive ?? 0, 0, 1);
  const drift = clamp(spec.drift ?? 0, 0, 100);
  const saturate = drive > 0 || !!driveCurve;
  const a = Math.exp((-2 * Math.PI * clamp(spec.damp ?? 5000, 200, sr * 0.45)) / sr);
  // the one-pole's group delay at low frequencies, taken off the comb length
  // so the loop stays in tune
  const lpDelay = a / (1 - a);
  const trim = dbToLin(spec.gain ?? 0) / Math.sqrt(notes.length);
  // drift: a new target every 0.2 s, approached with a 0.5 s lag
  const hop = Math.max(1, Math.round(0.2 * sr));
  const walkCoef = Math.exp(-1 / (0.5 * sr));

  interface Comb {
    dl: DelayLine; d: number; period: number; g: number; norm: number; lp: number; pan: number;
    rng?: Rng; cents: number; target: number;
  }
  const combs: Comb[][] = [[], []];
  const root = new Rng(seed);
  notes.forEach((n, idx) => {
    const hz = midiToHz(noteToMidi(n));
    // each side is detuned a few cents the opposite way and the combs
    // alternate sides, so `width` opens the chord without moving its pitch
    const side = idx % 2 === 0 ? -1 : 1;
    for (let c = 0; c < 2; c++) {
      const cents = (c === 0 ? -1 : 1) * 4 * width;
      const period = sr / (hz * Math.pow(2, cents / 1200));
      const d = Math.max(2, period - lpDelay);
      const g = Math.pow(10, (-3 * (d / sr)) / decay);
      const pan = c === 0 ? 1 - Math.max(0, side) * width : 1 - Math.max(0, -side) * width;
      combs[c].push({
        dl: new DelayLine(period * Math.pow(2, drift / 1200) + 8), d, period, g, norm: combNorm(g, a, sr), lp: 0, pan,
        rng: drift > 0 ? root.fork(idx * 2 + c) : undefined, cents: 0, target: 0,
      });
    }
  });

  const chans = [buf.left, buf.right];
  for (let c = 0; c < 2; c++) {
    const ch = chans[c];
    for (let i = 0; i < ch.length; i++) {
      const x = ch[i];
      let wet = 0;
      const dr = driveCurve ? clamp(driveCurve[i], 0, 1) : drive;
      for (const cb of combs[c]) {
        let d = cb.d;
        if (cb.rng) {
          if (i % hop === 0) cb.target = cb.rng.bi() * drift;
          cb.cents = cb.target + (cb.cents - cb.target) * walkCoef;
          d = Math.max(2, cb.period * Math.pow(2, -cb.cents / 1200) - lpDelay);
        }
        const y = cb.dl.read(d);
        cb.lp = (1 - a) * y + a * cb.lp;
        if (saturate) {
          // past 0.9 the small-signal loop gain is above unity, so a comb
          // keeps itself going; the tanh is what holds its level
          cb.dl.write(Math.tanh(x + cb.lp * loopGain(cb.g, dr)));
        } else {
          cb.dl.write(x + cb.lp * cb.g);
        }
        wet += y * cb.norm * cb.pan;
      }
      ch[i] = x * (1 - mix) + wet * trim * mix;
    }
  }
}
