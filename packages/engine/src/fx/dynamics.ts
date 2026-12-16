/** Level control: compressor, transient shaper, OTT, limiters. */

import {
  Biquad, DelayLine, Noise, PitchShifter, Reverb, SVF, clamp, dbToLin, linToDb, makeBuffer, makeReverb,
  oversampled, type StereoBuffer,
} from "../dsp.js";
import { Rng } from "../util/rng.js";
import { midiToHz, noteToMidi } from "../util/theory.js";
import type { FxSpec } from "../types/index.js";
import { type FxCurves, softClip, syncToSeconds } from "./common.js";

/**
 * Feed-forward compressor with a soft knee.
 *
 * The detector runs on the signal itself; `sidechainHp` high-passes *the
 * detector only*, which is how a drum bus keeps its glue without the kick
 * modulating the hats. For ducking one track from another, use `track.duck` —
 * that is a different job and it is driven from the note schedule.
 */
export function applyCompressor(buf: StereoBuffer, spec: Extract<FxSpec, { type: "compressor" }>): void {
  const sr = buf.sampleRate;
  const threshold = spec.threshold ?? -18;
  const ratio = Math.max(1, spec.ratio ?? 4);
  const knee = Math.max(0, spec.knee ?? 6);
  const makeup = dbToLin(spec.makeup ?? 0);
  const mix = clamp(spec.mix ?? 1, 0, 1);
  const aCoef = Math.exp(-1 / (Math.max(1e-5, spec.attack ?? 0.01) * sr));
  const rCoef = Math.exp(-1 / (Math.max(1e-4, spec.release ?? 0.15) * sr));

  let hpL: Biquad | undefined, hpR: Biquad | undefined;
  if (spec.sidechainHp) {
    hpL = new Biquad(); hpL.setHighpass(spec.sidechainHp, 0.707, sr);
    hpR = new Biquad(); hpR.setHighpass(spec.sidechainHp, 0.707, sr);
  }
  // ~10 ms window, which is short enough to catch a snare and long enough not
  // to track individual cycles of a bassline.
  const rmsCoef = Math.exp(-1 / (0.01 * sr));
  let ms = 0;
  /** current gain reduction, in dB and always >= 0 */
  let gr = 0;

  for (let i = 0; i < buf.length; i++) {
    const dl = buf.left[i];
    const dr = buf.right[i];
    const kl = hpL ? hpL.tick(dl) : dl;
    const kr = hpR ? hpR.tick(dr) : dr;

    let detect: number;
    if (spec.rms) {
      const sq = (kl * kl + kr * kr) * 0.5;
      ms = rmsCoef * ms + (1 - rmsCoef) * sq;
      detect = Math.sqrt(ms);
    } else {
      detect = Math.max(Math.abs(kl), Math.abs(kr));
    }

    const over = linToDb(detect) - threshold;
    let target: number;
    if (!isFinite(over) || over <= -knee / 2) target = 0;
    else if (over >= knee / 2) target = over - over / ratio;
    else {
      const x = over + knee / 2;
      target = ((1 - 1 / ratio) * x * x) / (2 * knee);
    }
    gr = target > gr ? aCoef * gr + (1 - aCoef) * target : rCoef * gr + (1 - rCoef) * target;

    const g = dbToLin(-gr) * makeup;
    buf.left[i] = dl * (1 - mix) + dl * g * mix;
    buf.right[i] = dr * (1 - mix) + dr * g * mix;
  }
}

/**
 * Transient shaper. Two envelope followers with the same release and different
 * attacks disagree only at the front of a hit, so their difference finds the
 * attack; two with the same attack and different releases disagree only in the
 * tail. Each difference, in dB, scales a gain — independent of absolute level.
 */
export function applyTransient(buf: StereoBuffer, spec: Extract<FxSpec, { type: "transient" }>): void {
  const sr = buf.sampleRate;
  const atkDb = clamp(spec.attack ?? 0, -24, 24);
  const susDb = clamp(spec.sustain ?? 0, -24, 24);
  const c = (sec: number) => Math.exp(-1 / (sec * sr));
  const fastA = c(0.0005), slowA = c(0.02), fastR = c(0.06), slowR = c(0.35);
  let eFast = 0, eSlowAtk = 0, eShortRel = 0, eLongRel = 0;
  const follow = (e: number, x: number, a: number, r: number) => (x > e ? a * e + (1 - a) * x : r * e + (1 - r) * x);
  // The followers read a smoothed power level, not the raw waveform. On raw
  // peaks they ride every cycle of a bass note, which is both a false "attack"
  // and gain modulation at audio rate — distortion. Two 2.5 ms poles leave a
  // few percent of ripple at 50 Hz and still see a kick's onset within ~5 ms.
  const pc = Math.exp(-1 / (0.0025 * sr));
  let p1 = 0, p2 = 0;
  for (let i = 0; i < buf.length; i++) {
    const sq = Math.max(buf.left[i] * buf.left[i], buf.right[i] * buf.right[i]);
    p1 = pc * p1 + (1 - pc) * sq;
    p2 = pc * p2 + (1 - pc) * p1;
    const x = Math.sqrt(p2) + 1e-9;
    eFast = follow(eFast, x, fastA, fastR);
    eSlowAtk = follow(eSlowAtk, x, slowA, fastR);
    eShortRel = follow(eShortRel, x, fastA, fastR);
    eLongRel = follow(eLongRel, x, fastA, slowR);
    // A 1.5 dB dead zone: peak followers ripple on any steady tone, and that
    // ripple is not an attack.
    const atk = clamp((linToDb(eFast) - linToDb(eSlowAtk + 1e-9) - 1.5) / 6, 0, 1);
    const sus = clamp((linToDb(eLongRel) - linToDb(eShortRel + 1e-9) - 1.5) / 6, 0, 1);
    const g = dbToLin(atkDb * atk + susDb * sus);
    buf.left[i] *= g;
    buf.right[i] *= g;
  }
}

/**
 * Three-band upward/downward compression. Bands are split with fourth-order
 * Linkwitz–Riley crossovers, which sum back flat in magnitude, so at depth 0
 * the effect is an allpass rather than a tone change.
 */
export function applyOtt(buf: StereoBuffer, spec: Extract<FxSpec, { type: "ott" }>): void {
  const sr = buf.sampleRate;
  const [f1, f2] = spec.bands ?? [120, 2500];
  const depth = clamp(spec.depth ?? 0.4, 0, 1);
  const mix = clamp(spec.mix ?? 1, 0, 1);
  const thr = spec.threshold ?? -24;
  const upThr = spec.upThreshold ?? -42;
  const ratio = Math.max(1, spec.ratio ?? 4);
  const maxUp = spec.maxUp ?? 12;
  const trims = (spec.gains ?? [0, 0, 0]).map(dbToLin);
  const aC = Math.exp(-1 / (Math.max(1e-4, spec.attack ?? 0.003) * sr));
  const rC = Math.exp(-1 / (Math.max(1e-3, spec.release ?? 0.08) * sr));
  const lr4 = (f: number, hp: boolean) => {
    const a = new Biquad(), b = new Biquad();
    if (hp) { a.setHighpass(f, 0.707, sr); b.setHighpass(f, 0.707, sr); }
    else { a.setLowpass(f, 0.707, sr); b.setLowpass(f, 0.707, sr); }
    return (x: number) => b.tick(a.tick(x));
  };
  const chans = [0, 1].map(() => ({
    lo: lr4(f1, false), rest: lr4(f1, true), mid: lr4(f2, false), hi: lr4(f2, true),
  }));
  const env = [0, 0, 0];
  const band = [0, 0, 0, 0, 0, 0];
  for (let i = 0; i < buf.length; i++) {
    for (let c = 0; c < 2; c++) {
      const x = c === 0 ? buf.left[i] : buf.right[i];
      const ch = chans[c];
      const rest = ch.rest(x);
      band[c * 3] = ch.lo(x);
      band[c * 3 + 1] = ch.mid(rest);
      band[c * 3 + 2] = ch.hi(rest);
    }
    let outL = 0, outR = 0;
    for (let b = 0; b < 3; b++) {
      const l = band[b], r = band[3 + b];
      const sq = Math.max(l * l, r * r);
      env[b] = sq > env[b] ? aC * env[b] + (1 - aC) * sq : rC * env[b] + (1 - rC) * sq;
      const lvl = 10 * Math.log10(env[b] + 1e-12);
      let g = 0;
      if (lvl > thr) g -= (lvl - thr) * (1 - 1 / ratio);
      else if (lvl < upThr) g += Math.min(maxUp, (upThr - lvl) * 0.66) * clamp((lvl + 80) / 12, 0, 1);
      const gain = dbToLin(g * depth) * trims[b];
      outL += l * gain;
      outR += r * gain;
    }
    buf.left[i] = buf.left[i] * (1 - mix) + outL * mix;
    buf.right[i] = buf.right[i] * (1 - mix) + outR * mix;
  }
}

/** Peak limiter with a short lookahead. Applied last on the master bus. */
export function limit(buf: StereoBuffer, ceilingDb = -1, releaseSec = 0.12): void {
  const sr = buf.sampleRate;
  const ceiling = Math.pow(10, ceilingDb / 20);
  const look = Math.round(0.005 * sr);
  const rel = Math.exp(-1 / (releaseSec * sr));
  const dl = new DelayLine(look + 8);
  const dr = new DelayLine(look + 8);
  let env = 0;

  for (let i = 0; i < buf.length; i++) {
    // peak over the lookahead window, sampled coarsely to stay cheap
    let peak = 0;
    for (let j = 0; j < look; j += 8) {
      const k = i + j;
      if (k >= buf.length) break;
      peak = Math.max(peak, Math.abs(buf.left[k]), Math.abs(buf.right[k]));
    }
    const target = peak > ceiling ? ceiling / peak : 1;
    env = target < env ? target : env * rel + target * (1 - rel);

    dl.write(buf.left[i]);
    dr.write(buf.right[i]);
    buf.left[i] = dl.read(look) * env;
    buf.right[i] = dr.read(look) * env;
  }
}

/**
 * Offline lookahead limiter. The gain each sample needs is known in advance,
 * so a forward sliding minimum over the lookahead window followed by a box
 * average of the same length yields a gain that has already ramped down by the
 * time each peak arrives — no step, no click, and no sample over the ceiling.
 * Release is a one-pole recovery on top.
 */
export function limitSmooth(buf: StereoBuffer, ceilingDb = -1, releaseSec = 0.12, lookaheadMs = 5): void {
  const n = buf.length;
  const sr = buf.sampleRate;
  const ceiling = dbToLin(ceilingDb);
  const L = Math.max(1, Math.round((lookaheadMs / 1000) * sr));
  const need = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = Math.max(Math.abs(buf.left[i]), Math.abs(buf.right[i]));
    need[i] = p > ceiling ? ceiling / p : 1;
  }
  // forward sliding minimum: h[i] = min(need[i .. i+L-1]), via a monotonic deque
  const h = new Float32Array(n);
  const dq = new Int32Array(n);
  let head = 0, tail = 0;
  for (let j = n - 1; j >= 0; j--) {
    while (tail > head && need[dq[tail - 1]] >= need[j]) tail--;
    dq[tail++] = j;
    while (dq[head] > j + L - 1) head++;
    h[j] = need[dq[head]];
  }
  // The average at sample i spans h[i-L+1 .. i]. Before the buffer starts, h
  // of a virtual index k < 0 is the minimum over need[0 .. k+L-1] — a prefix
  // minimum — so a peak in the first L samples is still ramped into, not missed.
  const pre = new Float32Array(Math.max(0, L - 1));
  let running = 1;
  for (let m = 0; m < L - 1; m++) { running = Math.min(running, m < n ? need[m] : 1); pre[m] = running; }
  let sum = 0;
  for (let m = 0; m < L - 1; m++) sum += pre[m];
  const rel = Math.exp(-1 / (releaseSec * sr));
  let env = 1;
  for (let i = 0; i < n; i++) {
    sum += h[i];
    // drop the oldest term: virtual h[i-L] = pre[i-1] while i-L < 0
    if (i >= L) sum -= h[i - L];
    else if (i >= 1) sum -= pre[i - 1];
    // Every h in the averaged window covers sample i, so avg <= need[i].
    const target = sum / L;
    env = target < env ? target : env * rel + target * (1 - rel);
    buf.left[i] *= env;
    buf.right[i] *= env;
  }
}
