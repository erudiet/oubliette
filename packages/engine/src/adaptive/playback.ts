/**
 * Plays rendered states and cues the way the conductor does: files on one
 * clock, volume changes applied per 512-frame mix block with a linear ramp
 * across the block. Used by the transition audit and the scenario renders.
 */

import { dbToLin, makeBuffer, type StereoBuffer } from "../dsp.js";
import { MIX_BLOCK, entryRampGain, entryRampStart, exitFrame, exitRegion, stemFrame, type StemLayout } from "./conductor.js";
import type { RenderedCue, RenderedLayer, RenderedState } from "./render-theme.js";

/** One file playing on the conductor's clock. */
export interface Voice {
  label: string;
  /** the stem after its pre-roll: first pass (if any), loop or body, tail */
  buf: StereoBuffer;
  gainDb: number;
  stem: StemLayout;
  /** absolute frame at which the state's frame `offset` plays */
  start: number;
  offset: number;
  /** absolute frame from which a loop stops wrapping and plays into its tail */
  exitAt?: number;
  /**
   * What a loop plays from `exitAt` when it leaves on a boundary inside the
   * loop: that boundary's ring-out (frame 0 at `exitAt`), or "cut" when the
   * stem has none there. Absent: the stem's own tail, which follows the loop's end.
   */
  ring?: StereoBuffer | "cut";
  /** absolute frame from which it is silent (a player stopped after its fade) */
  stopAt?: number;
  /** gain envelope before blocking: absolute frame -> 0..1 */
  env: (t: number) => number;
}

function voiceIndex(v: Voice, t: number): number {
  if (t < v.start) return -1;
  if (v.stem.loop && v.exitAt !== undefined && t >= v.exitAt) return v.ring ? t - v.exitAt : exitFrame(v.stem, t, v.exitAt);
  return stemFrame(v.stem, t - v.start + v.offset, v.offset);
}

/**
 * How a looping layer left at absolute frame `boundary` sounds from there
 * on, for a voice whose state frame `offset` played at `start`: nothing to
 * set at the loop's end (the stem's tail follows), the ring-out of a
 * boundary inside the loop, or "cut" when the layer has none there.
 */
export function ringOf(s: RenderedState, l: RenderedLayer, start: number, offset: number, boundary: number): StereoBuffer | "cut" | undefined {
  if (!s.loop) return undefined;
  const r = exitRegion(l.exits?.map((e) => ({ frame: e.frame, frames: e.buffer.length, buffer: e.buffer })), boundary - start + offset, s.length);
  return r === "tail" ? undefined : r ? r.buffer : "cut";
}

/** Mixes voices over `[from, to)` of the absolute clock, with block-wise volume ramps. */
export function mix(voices: Voice[], from: number, to: number, sampleRate: number): StereoBuffer {
  const out = makeBuffer(to - from, sampleRate);
  for (const v of voices) {
    const g0 = dbToLin(v.gainDb);
    const ramp = entryRampStart(v.start, v.offset);
    const gain = (t: number) => v.env(t) * entryRampGain(ramp, t);
    const first = Math.max(from, v.start);
    const last = Math.min(to, v.stopAt ?? to);
    for (let b = Math.floor(first / MIX_BLOCK) * MIX_BLOCK; b < last; b += MIX_BLOCK) {
      const ga = gain(b), gb = gain(b + MIX_BLOCK);
      if (ga === 0 && gb === 0) continue;
      const end = Math.min(b + MIX_BLOCK, last);
      for (let t = Math.max(b, first); t < end; t++) {
        const idx = voiceIndex(v, t);
        // past its exit a loop plays its ring-out, at the level it left with
        const rung = v.ring !== undefined && v.exitAt !== undefined && t >= v.exitAt;
        if (rung && v.ring === "cut") break;
        const buf = rung ? (v.ring as StereoBuffer) : v.buf;
        if (idx < 0 || idx >= buf.length) continue;
        const g = g0 * (ga + ((gb - ga) * (t - b)) / MIX_BLOCK);
        out.left[t - from] += buf.left[idx] * g;
        out.right[t - from] += buf.right[idx] * g;
      }
    }
  }
  return out;
}

const joined = new WeakMap<RenderedLayer, StereoBuffer>();

/** A layer's stem as the conductor file holds it after the pre-roll: first pass, loop, tail. */
export function layerStem(s: RenderedState, l: RenderedLayer): { buf: StereoBuffer; stem: StemLayout } {
  const intro = l.intro?.length ?? 0;
  const stem = { intro, length: s.length, loop: s.loop };
  if (!intro) return { buf: l.buffer, stem };
  let buf = joined.get(l);
  if (!buf) {
    buf = makeBuffer(intro + l.buffer.length, l.buffer.sampleRate);
    buf.left.set(l.intro!.left);
    buf.right.set(l.intro!.right);
    buf.left.set(l.buffer.left, intro);
    buf.right.set(l.buffer.right, intro);
    joined.set(l, buf);
  }
  return { buf, stem };
}

/** Voices for a state's layers that sound at a fixed intensity. */
export function layerVoices(s: RenderedState, intensity: number, start: number, offset: number, env: (t: number) => number): Voice[] {
  return s.layers
    .filter((l) => intensity >= l.intensity[0] && intensity <= l.intensity[1])
    .map((l) => ({ label: `${s.name}/${l.name}`, ...layerStem(s, l), gainDb: s.gainDb, start, offset, env }));
}

export function cueVoice(c: RenderedCue, start: number): Voice {
  return {
    label: `cue ${c.name}`, buf: c.buffer, gainDb: c.gainDb, stem: { intro: 0, length: c.length, loop: false },
    start, offset: 0, env: () => 1,
  };
}
