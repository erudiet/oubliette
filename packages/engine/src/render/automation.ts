/**
 * Control curves over the timeline: automation lanes and sidechain ducking.
 *
 * Both produce a Float32Array the length of the render, which the mixer reads
 * per sample. Neither uses the audio it is shaping — automation comes from the
 * theme and ducking comes from a *note schedule* — so both are exactly
 * repeatable and independent of the order tracks happen to be rendered in.
 */

import { clamp, dbToLin, type StereoBuffer } from "../dsp.js";
import { syncToSeconds } from "../fx/index.js";
import type { ScheduledNote } from "../instruments/synth.js";
import type { AutoTime, AutomationLane, DuckSpec } from "../types/index.js";
import { beatToSample } from "./schedule.js";

/**
 * How a segment's render is laid out in time. A loop is rendered as `passes`
 * identical passes of `passLength` samples followed by its tail; a one-shot
 * is one pass. Curves repeat every pass, and the tail holds the last pass's
 * end value.
 */
export interface PassLayout {
  passLength: number;
  passes: number;
}

/** The position within its pass of render sample `i`. */
export function localSample(i: number, layout?: PassLayout): number {
  if (!layout || layout.passes <= 1) return i;
  const { passLength: L, passes: P } = layout;
  return i < P * L ? i % L : i - (P - 1) * L;
}

function interpolate(a: number, b: number, x: number, curve: "lin" | "exp" | "step"): number {
  if (curve === "step") return a;
  if (curve === "exp") {
    // Geometric, so a sweep from 200 Hz to 8 kHz spends as long per octave at
    // the bottom as at the top. A linear Hz ramp does almost all its audible
    // work in the first tenth of the move.
    const lo = Math.max(a, 1e-4);
    const hi = Math.max(b, 1e-4);
    return lo * Math.pow(hi / lo, x);
  }
  return a + (b - a) * x;
}

/**
 * Renders one lane to a per-sample control signal. Before the first point and
 * after the last the value is held, so a two-point lane is a ramp with flat
 * shoulders rather than a curve that runs off the ends.
 */
export function renderLane(
  lane: AutomationLane,
  timing: { bpm: number; sampleRate: number },
  totalSamples: number,
  layout?: PassLayout,
): Float32Array {
  const out = new Float32Array(totalSamples);
  const points = lane.points
    .map((p) => ({ t: beatToSample(timing, p.at as AutoTime), v: p.v, curve: p.curve }))
    .sort((a, b) => a.t - b.t);
  if (!points.length) return out;

  const curve = lane.curve ?? (lane.target === "cutoff" ? "exp" : "lin");
  const value = (i: number): number => {
    if (i <= points[0].t) return points[0].v;
    let seg = 0;
    while (seg < points.length - 1 && i >= points[seg + 1].t) seg++;
    const a = points[seg];
    const b = points[seg + 1];
    if (!b) return a.v;
    const span = b.t - a.t;
    return span <= 0 ? b.v : interpolate(a.v, b.v, clamp((i - a.t) / span, 0, 1), a.curve ?? curve);
  };
  // one pass (plus tail) is evaluated once; repeats are copies of it
  const L = layout && layout.passes > 1 ? layout.passLength : totalSamples;
  const single = new Float32Array(Math.min(totalSamples, L + Math.max(0, totalSamples - (layout?.passes ?? 1) * L)));
  for (let i = 0; i < single.length; i++) single[i] = value(i);
  for (let i = 0; i < totalSamples; i++) out[i] = single[Math.min(single.length - 1, localSample(i, layout))];
  return out;
}

/**
 * The pump. One envelope that dives on every trigger and recovers.
 *
 * Triggers come from the source track's scheduled notes rather than from its
 * audio, which means a track can duck against a kick that is muted, soloed
 * away, or rendered after it.
 */
export function buildDuckEnvelope(
  spec: DuckSpec,
  triggers: number[],
  totalSamples: number,
  sampleRate: number,
): Float32Array {
  const env = new Float32Array(totalSamples).fill(1);
  if (!triggers.length) return env;

  const depth = clamp(spec.depth ?? 0.7, 0, 1);
  const attack = Math.max(1, Math.round((spec.attack ?? 0.005) * sampleRate));
  const hold = Math.max(0, Math.round((spec.hold ?? 0.02) * sampleRate));
  const release = Math.max(1, Math.round((spec.release ?? 0.25) * sampleRate));
  const curve = spec.curve ?? 2;

  for (const t of triggers) {
    const start = Math.max(0, t);
    if (start >= totalSamples) continue;
    for (let i = 0; i < attack + hold + release; i++) {
      const k = start + i;
      if (k >= totalSamples) break;
      let g: number;
      if (i < attack) g = 1 - depth * (i / attack);
      else if (i < attack + hold) g = 1 - depth;
      else g = 1 - depth * (1 - Math.pow((i - attack - hold) / release, curve));
      // Overlapping ducks take the deepest value rather than multiplying, so a
      // kick landing under a still-recovering one does not stack into silence.
      if (g < env[k]) env[k] = g;
    }
  }
  return env;
}

/**
 * Trigger sample positions for a `duck.from`. One of:
 *
 *   "kick"       every note of that track
 *   "drums:k"    only lane `k` of that track — what you almost always want,
 *                since a kit puts the whole pattern on one track and ducking
 *                against the hats too is not a pump, it is a tremolo
 *   "1/4"        a bare metronomic pulse, for a track that should breathe
 *                without anything actually hitting
 */
export function duckTriggers(
  spec: DuckSpec,
  schedules: Map<string, ScheduledNote[]>,
  totalSamples: number,
  sampleRate: number,
  bpm: number,
  warn: (msg: string) => void,
  sourceOffsetSamples = 0,
): number[] {
  const sources = Array.isArray(spec.from) ? spec.from : [spec.from];
  const out: number[] = [];
  for (const src of sources) {
    if (/^\d+\/\d+[.t]?$/.test(src)) {
      const period = syncToSeconds(src, bpm) * sampleRate;
      const phase = ((sourceOffsetSamples % period) + period) % period;
      for (let t = phase ? period - phase : 0; t < totalSamples; t += period) out.push(Math.round(t));
      continue;
    }
    const [id, lane] = splitSource(src);
    const notes = schedules.get(id);
    if (!notes) {
      warn(`duck.from "${src}" is not a track playing in this state or cue, and not a sync value like "1/4"`);
      continue;
    }
    const hits = lane ? notes.filter((n) => n.voice === lane) : notes;
    if (lane && !hits.length) {
      warn(`duck.from "${src}": track "${id}" never plays lane "${lane}", so nothing ducks`);
    }
    for (const n of hits) out.push(n.start);
  }
  return out.sort((a, b) => a - b);
}

/** `"drums:k"` -> `["drums", "k"]`; `"kick"` -> `["kick", undefined]`. */
export function splitSource(src: string): [string, string | undefined] {
  const i = src.indexOf(":");
  return i < 0 ? [src, undefined] : [src.slice(0, i), src.slice(i + 1)];
}

/** Multiplies a buffer by a control signal in place. */
export function applyGainCurve(buf: StereoBuffer, curve: Float32Array): void {
  const n = Math.min(buf.length, curve.length);
  for (let i = 0; i < n; i++) {
    buf.left[i] *= curve[i];
    buf.right[i] *= curve[i];
  }
}

/** Same, but the curve is in dB. */
export function applyDbCurve(buf: StereoBuffer, curve: Float32Array): void {
  const n = Math.min(buf.length, curve.length);
  for (let i = 0; i < n; i++) {
    const g = dbToLin(curve[i]);
    buf.left[i] *= g;
    buf.right[i] *= g;
  }
}
