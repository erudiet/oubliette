/**
 * The conductor's rules, defined once. The Godot addon implements the same
 * arithmetic from the manifest; the audit uses this module to play exactly
 * what the addon would. `docs/conductor.md` is the prose version.
 *
 * Time is counted in frames at the pack's sample rate. A state's clock starts
 * at the frame its first loop sample plays; a beat `k` of a state is frame
 * `round(k * samplesPerBeat)` of each pass, and pass `n` starts at `n * L`.
 */

import type { LeaveAt } from "../types/index.js";

/** Frames the mixer works in; volume changes ramp linearly across one block. */
export const MIX_BLOCK = 512;

/**
 * Silence before every conductor file's first musical sample. 25/128 s, so
 * the pre-roll in seconds is exact in binary floating point at any rate that
 * makes it a whole number of frames (9375 frames at 48 kHz).
 */
export function preRollFrames(sampleRate: number): number {
  return Math.round((sampleRate * 25) / 128);
}

/** Silence after every file's last sample: Godot fades the last 64 frames of a stream. */
export const POST_ROLL = 256;

export interface Clock {
  samplesPerBeat: number;
  beatsPerBar: number;
  phraseBars: number;
}

export function gridFrame(clock: Clock, beat: number): number {
  return Math.round(beat * clock.samplesPerBeat);
}

/** A state's stem as the conductor reads it, all in frames after the pre-roll. */
export interface StemLayout {
  /** the first pass, before the loop region; 0 for one-shots and for loops without one */
  intro: number;
  /** loop or body length */
  length: number;
  loop: boolean;
}

/**
 * The frame of a stem (counted after its pre-roll) that a voice plays at
 * `rel` frames into its state, `rel = t - start + offset`. A voice that starts
 * at the top of its state (`offset` 0) plays the first pass, then the loop; a
 * voice that enters part-way (a sync entry) plays the loop from the start.
 * Negative results fall in the pre-roll's silence. A loop that has stopped
 * wrapping plays on into its tail; see `exitFrame`.
 */
export function stemFrame(stem: StemLayout, rel: number, offset: number): number {
  if (!stem.loop || (offset === 0 && rel < stem.intro)) return rel;
  const m = rel % stem.length;
  return stem.intro + (m < 0 ? m + stem.length : m);
}

/** The frame a loop that exited at `exitAt` plays at `t`: its tail follows whichever pass it left. */
export function exitFrame(stem: StemLayout, t: number, exitAt: number): number {
  return stem.intro + stem.length + (t - exitAt);
}

/**
 * A loop's ring-out for one exit boundary inside the loop: what the stem
 * sounds like when it plays up to the boundary and stops there. The loop's
 * end needs none: its ring-out is the stem's tail.
 */
export interface ExitRegion {
  /** the boundary, in frames from the loop's start (0 < frame < length) */
  frame: number;
  /** frames of ring-out */
  frames: number;
}

/**
 * Where a loop left at `boundary` (frames since its state's frame 0 played,
 * every pass counted) rings out: "tail" at the loop's end, the region of the
 * boundary inside it, or undefined when the stem has no ring-out there (the
 * player then cuts it across one mix block).
 */
export function exitRegion<T extends ExitRegion>(exits: T[] | undefined, boundary: number, length: number): T | "tail" | undefined {
  const local = ((boundary % length) + length) % length;
  if (local === 0) return "tail";
  return exits?.find((e) => e.frame === local);
}

/**
 * Where a voice's entry ramp starts, or undefined when it needs none. A voice
 * that starts at the top of its stem starts from silence. One that starts
 * part-way (`offset` > 0) would start mid-waveform, so it is held silent
 * until the first mix block boundary at or after its start and ramps in
 * across that block: players change volume per mix block, and only at the
 * block's edges.
 */
export function entryRampStart(start: number, offset: number): number | undefined {
  return offset > 0 ? Math.ceil(start / MIX_BLOCK) * MIX_BLOCK : undefined;
}

/** The entry ramp's gain at `t` (0..1). */
export function entryRampGain(rampStart: number | undefined, t: number): number {
  if (rampStart === undefined) return 1;
  return t <= rampStart ? 0 : t >= rampStart + MIX_BLOCK ? 1 : (t - rampStart) / MIX_BLOCK;
}

/** Equal-power fades, as a function of progress 0..1 through the fade. */
export const fadeOutGain = (x: number): number => (x <= 0 ? 1 : x >= 1 ? 0 : Math.cos((Math.PI / 2) * x));
export const fadeInGain = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : Math.sin((Math.PI / 2) * x));

/**
 * The first boundary of kind `leave` at or after `pos`, both in frames since
 * the source state started (counting every pass). A one-shot's "loop" is the
 * end of its body; a one-shot has no boundary after its end.
 */
export function nextBoundary(
  leave: LeaveAt, pos: number, length: number, loop: boolean, clock: Clock,
): number {
  if (leave === "now") return pos;
  const pass = loop ? Math.floor(pos / length) : 0;
  const local = pos - pass * length;
  if (leave === "loop") return local === 0 ? pos : (pass + 1) * length;
  const step = leave === "beat" ? 1 : leave === "bar" ? clock.beatsPerBar : clock.beatsPerBar * clock.phraseBars;
  const beats = length / clock.samplesPerBeat;
  for (let k = Math.ceil(local / clock.samplesPerBeat / step - 1e-9) * step; k <= beats + 1e-9; k += step) {
    const f = gridFrame(clock, k);
    if (f >= local) return pass * length + Math.min(f, length);
  }
  return (pass + 1) * length;
}

export interface TransitionRule {
  leave: LeaveAt;
  enter: "start" | "sync";
  /** beats */
  fadeOut: number;
  fadeIn: number;
  bridge?: string;
  bridgeMode: "between" | "overlay";
  stinger?: string;
}

export interface PlanInput {
  clock: Clock;
  rule: TransitionRule;
  source: { length: number; loop: boolean };
  dest: { length: number; loop: boolean };
  /** frames from the bridge's start to its landing */
  bridgeLanding?: number;
  stingerLanding?: number;
  /** when the game asked, in frames since the source state started */
  request: number;
}

export interface TransitionPlan {
  /** where the source leaves, frames since the source started */
  boundary: number;
  /**
   * The source stops at `boundary` and plays what follows it there: its tail
   * at the loop's end (`leave: "loop"`), or, when it rings out
   * (`sourceFadeFrames` 0), the ring-out of that boundary (see `exitRegion`).
   */
  sourceExits: boolean;
  sourceFadeStart: number;
  /**
   * Frames; at least one mix block, so nothing is cut without a ramp. 0 only
   * when the source rings out: it stops on the boundary with no fade and its
   * ring-out plays at full level (`ringsOut`).
   */
  sourceFadeFrames: number;
  /** where the destination's clock starts, frames since the source started */
  destStart: number;
  /** frames into the destination's loop it enters at (enter: "sync") */
  destOffset: number;
  destFadeFrames: number;
  bridge?: { start: number };
  stinger?: { start: number };
}

/**
 * Does a move let its source ring out? `fadeOut: 0` on a musical boundary
 * means the source stops playing there and its hall and releases ring on at
 * full level, as a band that stops on a bar line does: no fade and no
 * crossfade. A one-shot can only ring out from the end of its body: left
 * earlier by such a move it fades over one beat. `leave: "now"` is not a
 * boundary, so it is cut across one mix block.
 */
export function ringsOut(rule: Pick<TransitionRule, "leave" | "fadeOut">, sourceLoops: boolean): boolean {
  return rule.fadeOut === 0 && rule.leave !== "now" && (sourceLoops || rule.leave === "loop");
}

/**
 * When and how one move happens. An overlay bridge or a stinger with a
 * pickup must start before its landing, so the boundary is the first one far
 * enough after the request to fit it.
 */
export function planTransition(p: PlanInput): TransitionPlan {
  const { clock, rule } = p;
  const spb = clock.samplesPerBeat;
  const bridgeLanding = rule.bridge ? (p.bridgeLanding ?? 0) : 0;
  const overlay = rule.bridge !== undefined && rule.bridgeMode === "overlay";
  // destination starts `between` frames after the boundary
  const between = rule.bridge && !overlay ? bridgeLanding : 0;
  const stingerLead = rule.stinger ? Math.max(0, (p.stingerLanding ?? 0) - between) : 0;
  const lead = Math.max(overlay ? bridgeLanding : 0, stingerLead);
  const boundary = nextBoundary(rule.leave, p.request + lead, p.source.length, p.source.loop, clock);
  const destStart = boundary + between;
  const sourcePos = p.source.loop ? boundary % p.source.length : Math.min(boundary, p.source.length);
  const destOffset = rule.enter === "sync" && p.dest.loop ? sourcePos % p.dest.length : 0;
  const ring = ringsOut(rule, p.source.loop);
  // a one-shot interrupted before its end has no ring-out there: it fades over a beat
  const interrupted = !ring && rule.fadeOut === 0 && rule.leave !== "now" && !p.source.loop;
  return {
    boundary,
    sourceExits: rule.leave === "loop" || ring,
    sourceFadeStart: boundary,
    // a source that rings out is not faded: its ring-out plays in full
    sourceFadeFrames: ring ? 0 : Math.max(MIX_BLOCK, Math.round((interrupted ? 1 : rule.fadeOut) * spb)),
    destStart,
    destOffset,
    destFadeFrames: Math.round(rule.fadeIn * spb),
    bridge: rule.bridge ? { start: overlay ? boundary - bridgeLanding : boundary } : undefined,
    stinger: rule.stinger ? { start: destStart - (p.stingerLanding ?? 0) } : undefined,
  };
}
