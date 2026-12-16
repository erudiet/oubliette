/** Shared by the insert effects: automation curves, tempo sync, soft clipping. */

import {
  Biquad, DelayLine, Noise, PitchShifter, Reverb, SVF, clamp, dbToLin, linToDb, makeBuffer, makeReverb,
  oversampled, type StereoBuffer,
} from "../dsp.js";
import { Rng } from "../util/rng.js";
import { midiToHz, noteToMidi } from "../util/theory.js";
import type { FxSpec } from "../types/index.js";

/** Per-sample control signals an automation lane feeds into an insert. */
export interface FxCurves {
  cutoff?: Float32Array;
  q?: Float32Array;
  /** drives every `delay` insert in the chain it is passed to, 0..0.95 */
  feedback?: Float32Array;
  /** same, for the delay's wet level, 0..1 */
  delayMix?: Float32Array;
  /**
   * drives every `distort` insert's `amount` in the chain it is passed to,
   * and every `resonator`'s `drive` (clamped to 0..1)
   */
  drive?: Float32Array;
  /** vowel position 0..4 (u o a e i) for every `formant` insert */
  vowel?: Float32Array;
  /** Hz, replaces the `hz` of every `freqShift` insert */
  shift?: Float32Array;
  /** 0 slow .. 1 fast, the speed switch of every `rotary` insert */
  rotor?: Float32Array;
  /**
   * Where sample 0 of the buffer sits on the source timeline, in samples.
   * Tempo-synced inserts (`gate`) use it so a preview rendered from bar 64
   * chops on the same grid as the full render.
   */
  offset?: number;
  /**
   * Set when the buffer is a loop of this many seconds. Every free-running
   * modulator (chorus, ensemble, tremolo, phaser, flanger, rotary, tape wow,
   * frequency shifter) is retuned to a whole number of cycles per loop, so the
   * last sample of the loop leads seamlessly into the first.
   */
  period?: number;
}

export { loopRate } from "../dsp.js";

/** "1/8", "1/8." (dotted), "1/8t" (triplet), "3/16" -> seconds */
export function syncToSeconds(sync: string, bpm: number): number {
  const beat = 60 / bpm;
  const m = /^(\d+)\/(\d+)([.t]?)$/.exec(sync.trim());
  if (!m) throw new Error(`bad sync value "${sync}" (expected e.g. "1/8", "3/16", "1/4.", "1/8t")`);
  let beats = (parseInt(m[1], 10) / parseInt(m[2], 10)) * 4;
  if (m[3] === ".") beats *= 1.5;
  if (m[3] === "t") beats *= 2 / 3;
  return beats * beat;
}

export function softClip(x: number): number {
  // tanh-ish, cheaper and with a slightly harder knee that suits tape
  if (x > 3) return 1;
  if (x < -3) return -1;
  return (x * (27 + x * x)) / (27 + 9 * x * x);
}
