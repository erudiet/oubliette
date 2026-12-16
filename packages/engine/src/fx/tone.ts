/** Static tone and stereo shaping: EQ, the filter insert, widening. */

import {
  Biquad, DelayLine, Noise, PitchShifter, Reverb, SVF, clamp, dbToLin, linToDb, makeBuffer, makeReverb,
  oversampled, type StereoBuffer,
} from "../dsp.js";
import { Rng } from "../util/rng.js";
import { midiToHz, noteToMidi } from "../util/theory.js";
import type { FxSpec } from "../types/index.js";
import { type FxCurves, softClip, syncToSeconds } from "./common.js";

export function applyEq(buf: StereoBuffer, spec: Extract<FxSpec, { type: "eq" }>): void {
  const sr = buf.sampleRate;
  const chain: [Biquad, Biquad][] = [];
  const add = (setup: (b: Biquad) => void) => {
    const l = new Biquad(); const r = new Biquad();
    setup(l); setup(r);
    chain.push([l, r]);
  };
  if (spec.lowShelf) add((b) => b.setLowShelf(spec.lowShelf![0], spec.lowShelf![1], sr));
  if (spec.highShelf) add((b) => b.setHighShelf(spec.highShelf![0], spec.highShelf![1], sr));
  if (spec.peak) add((b) => b.setPeak(spec.peak![0], spec.peak![1], spec.peak![2] ?? 1, sr));
  for (const [f, db, q] of spec.peaks ?? []) add((b) => b.setPeak(f, db, q ?? 1, sr));
  // Two cascaded Butterworth sections: 24 dB/oct, steep enough to actually
  // clear the kick's fundamental out of a pad instead of just leaning on it.
  if (spec.hp) { add((b) => b.setHighpass(spec.hp!, 0.707, sr)); add((b) => b.setHighpass(spec.hp!, 0.707, sr)); }
  if (spec.lp) { add((b) => b.setLowpass(spec.lp!, 0.707, sr)); add((b) => b.setLowpass(spec.lp!, 0.707, sr)); }
  for (let i = 0; i < buf.length; i++) {
    let l = buf.left[i], r = buf.right[i];
    for (const [bl, br] of chain) { l = bl.tick(l); r = br.tick(r); }
    buf.left[i] = l; buf.right[i] = r;
  }
}

export function applyWiden(buf: StereoBuffer, spec: Extract<FxSpec, { type: "widen" }>): void {
  const a = clamp(spec.amount ?? 0.4, -1, 2);
  // `monoBelow` high-passes the side channel only, so everything under that
  // frequency collapses to the centre while the top keeps its width. Two
  // cascaded biquads: a 12 dB slope leaves too much 60 Hz spread on a wide pad.
  const hz = spec.monoBelow;
  const hp1 = new Biquad(), hp2 = new Biquad();
  if (hz) { hp1.setHighpass(hz, 0.707, buf.sampleRate); hp2.setHighpass(hz, 0.707, buf.sampleRate); }
  for (let i = 0; i < buf.length; i++) {
    const mid = (buf.left[i] + buf.right[i]) * 0.5;
    let side = (buf.left[i] - buf.right[i]) * 0.5 * (1 + a);
    if (hz) side = hp2.tick(hp1.tick(side));
    buf.left[i] = mid + side;
    buf.right[i] = mid - side;
  }
  if (spec.haas) applyHaas(buf, spec.haas, hz ?? 200);
}

/**
 * Haas widening: the right channel's content above `above` Hz arrives `ms`
 * later than the left's. Under ~20 ms the ear fuses the two into one wide
 * source instead of hearing an echo — width from a mono sound, which M/S
 * scaling cannot make. The band split is complementary (low = x − hp(x)), so
 * everything under the split stays exactly where it was.
 */
export function applyHaas(buf: StereoBuffer, ms: number, above: number): void {
  const sr = buf.sampleRate;
  const d = Math.max(1, Math.round((clamp(ms, 0, 30) / 1000) * sr));
  const hp1 = new Biquad(), hp2 = new Biquad();
  hp1.setHighpass(above, 0.707, sr); hp2.setHighpass(above, 0.707, sr);
  const line = new DelayLine(d + 4);
  for (let i = 0; i < buf.length; i++) {
    const x = buf.right[i];
    const hi = hp2.tick(hp1.tick(x));
    line.write(hi);
    buf.right[i] = x - hi + line.read(d);
  }
}

/**
 * A resonant filter across the whole stem. This is what automation drives:
 * unlike the filter inside a patch it works on kits, breaks and soundfont
 * tracks too, so "sweep the break open over sixteen bars" is one lane.
 */
export function applyFilterFx(
  buf: StereoBuffer,
  spec: Extract<FxSpec, { type: "filter" }>,
  curves?: FxCurves,
): void {
  const sr = buf.sampleRate;
  const type = spec.kind ?? "lp";
  const l1 = new SVF(), r1 = new SVF(), l2 = new SVF(), r2 = new SVF();
  const four = (spec.slope ?? 24) === 24;
  const baseCut = spec.cutoff ?? 20000;
  const baseQ = spec.q ?? 0.2;

  for (let i = 0; i < buf.length; i++) {
    const cutoff = curves?.cutoff ? curves.cutoff[i] : baseCut;
    const q = curves?.q ? curves.q[i] : baseQ;
    let l = l1.tick(buf.left[i], cutoff, q, sr, type);
    let r = r1.tick(buf.right[i], cutoff, q, sr, type);
    if (four) {
      l = l2.tick(l, cutoff, q * 0.5, sr, type);
      r = r2.tick(r, cutoff, q * 0.5, sr, type);
    }
    buf.left[i] = l;
    buf.right[i] = r;
  }
}
