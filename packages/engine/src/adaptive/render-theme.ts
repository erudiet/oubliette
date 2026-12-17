/**
 * Renders a whole theme: every state to one buffer per layer, every cue to
 * one buffer, and the loudness gains that bring each state to the pack's
 * target. Export writes these to disk; the audit plays them through the
 * conductor's mixing rules.
 */

import { addInto, dbToLin, linToDb, makeBuffer, type StereoBuffer } from "../dsp.js";
import { integratedLoudness } from "../analysis/analyze.js";
import { renderSegment, type MissingRender, type RenderContext, type SegmentRender } from "../render/segment.js";
import type { LayerAt, Theme } from "../types/index.js";
import {
  DEFAULT_CEILING, DEFAULT_LOUDNESS_TARGET, cueLanding, cueSegment, exitBeats, exitGrid, isLoop, layerOfTrack,
  layersInState, stateLayer, stateSegment,
} from "./theme.js";

export interface RenderedLayer {
  name: string;
  /** body (or loop) then tail, before the loudness gain */
  buffer: StereoBuffer;
  /** loops: what the render played just before the kept pass (see TrackRender.lead) */
  lead?: StereoBuffer;
  /**
   * loops: the first pass, one loop long, which plays when the state starts
   * (see TrackRender.intro). Absent for one-shots, and for a loop whose first
   * pass is the same as its loop to the last bit of a 16-bit file.
   */
  intro?: StereoBuffer;
  /**
   * loops left on a boundary with no fade: the layer's ring-out for each exit
   * boundary inside the loop, in order (see `exitBeats`). Before the loudness gain.
   */
  exits?: RenderedExit[];
  intensity: [number, number];
  fadeIn: number;
  fadeOut: number;
  at: LayerAt;
  enterCue?: string;
  exitCue?: string;
}

export interface RenderedExit {
  /** beats from the loop's start to the boundary */
  beat: number;
  /** samples from the loop's start to the boundary */
  frame: number;
  /** the ring-out from the boundary on, trimmed to where it ends */
  buffer: StereoBuffer;
  /** what the exit render played just before the boundary (the loop's own samples there, if the render is causal) */
  lead: StereoBuffer;
}

export interface RenderedState {
  name: string;
  loop: boolean;
  next?: string;
  bars: number;
  /** loop or body length in samples */
  length: number;
  /** tail samples kept after it (trimmed to where the audio ends) */
  tail: number;
  /** the grid its ring-outs are rendered on, when a move out of it rings out */
  exitGrid?: LayerAt;
  layers: RenderedLayer[];
  /** every layer at full intensity (intensity 1), before the loudness gain */
  full: StereoBuffer;
  /** loops: the full mix's first pass (see RenderedLayer.intro); absent when no layer has one */
  fullIntro?: StereoBuffer;
  /** dB applied to every file of this state */
  gainDb: number;
  /** integrated loudness of the full mix after the gain, LUFS */
  lufs: number;
  /** sample peak of the full mix after the gain, dBFS */
  peakDb: number;
}

export interface RenderedCue {
  name: string;
  kind: "bridge" | "stinger";
  bars: number;
  length: number;
  tail: number;
  /** samples from the cue's start to its landing */
  landing: number;
  buffer: StereoBuffer;
  gainDb: number;
  lufs: number;
  peakDb: number;
}

export interface RenderedTheme {
  theme: Theme;
  sampleRate: number;
  target: number;
  ceiling: number;
  states: RenderedState[];
  cues: RenderedCue[];
  /** loudness problems worth reporting (a state that could not reach the target under the ceiling) */
  notes: string[];
  cached: number;
  rendered: number;
}

/** Last sample index above `floor` in a set of buffers, from `from` on. */
function lastAudible(bufs: StereoBuffer[], from: number, floor = 1e-4): number {
  let last = from;
  for (const b of bufs) {
    for (let i = b.length - 1; i >= from; i--) {
      if (Math.abs(b.left[i]) > floor || Math.abs(b.right[i]) > floor) { last = Math.max(last, i + 1); break; }
    }
  }
  return last;
}

function crop(buf: StereoBuffer, length: number): StereoBuffer {
  return { left: buf.left.slice(0, length), right: buf.right.slice(0, length), length, sampleRate: buf.sampleRate };
}

/** Do the first `n` samples of two buffers agree within `tol`? */
function sameAudio(a: StereoBuffer, b: StereoBuffer, n: number, tol: number): boolean {
  for (let i = 0; i < n; i++) {
    if (Math.abs(a.left[i] - b.left[i]) > tol || Math.abs(a.right[i] - b.right[i]) > tol) return false;
  }
  return true;
}

export function scale(buf: StereoBuffer, db: number): StereoBuffer {
  const g = dbToLin(db);
  const out = makeBuffer(buf.length, buf.sampleRate);
  for (let i = 0; i < buf.length; i++) { out.left[i] = buf.left[i] * g; out.right[i] = buf.right[i] * g; }
  return out;
}

export function peakOf(buf: StereoBuffer): number {
  let p = 0;
  for (let i = 0; i < buf.length; i++) p = Math.max(p, Math.abs(buf.left[i]), Math.abs(buf.right[i]));
  return p;
}

export interface ThemeRenderOptions {
  target?: number;
  ceiling?: number;
  /** render only these states and cues (by name); default everything */
  only?: string[];
  /**
   * Also render the ring-outs of every state a move leaves with no fade.
   * Export and the audit need them; a preview of one state does not.
   */
  exits?: boolean;
  /** fill the stem cache for these renders before they are read, e.g. on several cores */
  prewarm?: (jobs: PrewarmJob[]) => void;
}

/** Track renders of one state or cue that the stem cache lacks. */
export interface PrewarmJob {
  kind: "state" | "cue";
  name: string;
  /** the exit boundaries asked of the segment, in beats */
  exits: number[];
  missing: MissingRender[];
}

export function renderTheme(ctx: RenderContext, opts: ThemeRenderOptions = {}): RenderedTheme {
  const { theme, sampleRate } = ctx;
  const target = opts.target ?? DEFAULT_LOUDNESS_TARGET;
  const ceiling = opts.ceiling ?? DEFAULT_CEILING;
  const ceilingLin = dbToLin(ceiling);
  const of = layerOfTrack(theme);
  const notes: string[] = [];
  let cached = 0, rendered = 0;
  const count = (r: SegmentRender) => {
    for (const t of r.tracks) if (t.cached) cached++; else rendered++;
  };

  const exitsOf = (name: string) => (opts.exits ? exitBeats(theme, name) : []);
  if (opts.prewarm && ctx.cacheDir) {
    const jobs: PrewarmJob[] = [];
    const quiet = { ...ctx, warnings: [] };
    for (const [name, state] of Object.entries(theme.states ?? {})) {
      if (opts.only && !opts.only.includes(name)) continue;
      const exits = exitsOf(name);
      const missing = renderSegment(quiet, stateSegment(name, state), { exits, probe: true }).missing ?? [];
      if (missing.length) jobs.push({ kind: "state", name, exits, missing });
    }
    for (const [name, cue] of Object.entries(theme.cues ?? {})) {
      if (opts.only && !opts.only.includes(name)) continue;
      const missing = renderSegment(quiet, cueSegment(name, cue), { probe: true }).missing ?? [];
      if (missing.length) jobs.push({ kind: "cue", name, exits: [], missing });
    }
    if (jobs.length) opts.prewarm(jobs);
  }

  const states: RenderedState[] = [];
  for (const [name, state] of Object.entries(theme.states ?? {})) {
    if (opts.only && !opts.only.includes(name)) continue;
    const exitAt = exitsOf(name);
    ctx.progress?.(`Preparing state · ${name}`);
    const r = renderSegment(ctx, stateSegment(name, state), { exits: exitAt });
    count(r);
    ctx.progress?.(`Mixing layers · ${name}`);
    const total = r.length + r.tail;
    const layerNames = layersInState(theme, state);
    const raw = layerNames.map((ln) => {
      const buf = makeBuffer(total, sampleRate);
      const leadLen = r.tracks[0]?.lead?.length ?? 0;
      const lead = leadLen ? makeBuffer(leadLen, sampleRate) : undefined;
      const intro = isLoop(state) ? makeBuffer(r.length, sampleRate) : undefined;
      for (const t of r.tracks) {
        if (of.get(t.trackId) !== ln) continue;
        addInto(buf, t.buffer);
        if (lead && t.lead) addInto(lead, t.lead);
        if (intro && t.intro) addInto(intro, t.intro);
      }
      return { name: ln, buffer: buf, lead, intro, ...stateLayer(state, ln) };
    });
    for (const t of r.tracks) {
      if (!of.has(t.trackId)) ctx.warnings.push(`state "${name}": track "${t.trackId}" is in no layer, so it is not exported`);
    }
    const tail = Math.min(r.tail, Math.max(0, lastAudible(raw.map((l) => l.buffer), r.length) - r.length));
    const layers: RenderedLayer[] = raw.map((l) => ({ ...l, buffer: crop(l.buffer, r.length + tail) }));
    // Ring-outs, per layer and boundary, each trimmed to where it ends.
    if (exitAt.length) {
      for (const l of layers) {
        const mine = r.tracks.filter((t) => of.get(t.trackId) === l.name);
        l.exits = exitAt.map((beat, i) => {
          const ring = makeBuffer(r.tail, sampleRate);
          const lead = makeBuffer(mine[0]?.exits?.[i]?.lead.length ?? 0, sampleRate);
          for (const t of mine) {
            const x = t.exits?.[i];
            if (x) { addInto(ring, x.buffer); addInto(lead, x.lead); }
          }
          const frame = mine[0]?.exits?.[i]?.frame ?? Math.round(beat * (60 / theme.bpm) * sampleRate);
          return { beat, frame, buffer: crop(ring, lastAudible([ring], 0)), lead };
        });
      }
    }
    const full = makeBuffer(r.length + tail, sampleRate);
    const fullIntro = isLoop(state) ? makeBuffer(r.length, sampleRate) : undefined;
    for (const l of layers) {
      if (l.intensity[1] < 1) continue;
      addInto(full, l.buffer);
      if (fullIntro && l.intro) addInto(fullIntro, l.intro);
    }

    // Loudness: the loop region (a loop's tail is only heard on exit), or a
    // one-shot's body and tail.
    const measured = integratedLoudness(isLoop(state) ? crop(full, r.length) : full);
    let gainDb = Number.isFinite(measured) ? target + (state.loudness ?? 0) - measured : 0;
    const peak = Math.max(peakOf(full), fullIntro ? peakOf(fullIntro) : 0) * dbToLin(gainDb);
    if (peak > ceilingLin) {
      const cut = linToDb(ceilingLin / peak);
      notes.push(`state "${name}" peaks ${linToDb(peak).toFixed(1)} dBFS at the target loudness; ` +
        `it is ${(-cut).toFixed(1)} dB quieter than the target to stay under ${ceiling} dBFS`);
      gainDb += cut;
    }
    if (!Number.isFinite(measured)) notes.push(`state "${name}" is silent at full intensity`);
    // A first pass that is the loop itself, to the last bit of the 16-bit
    // file, is left out: the state starts on its loop.
    const lsb = 2 ** -17 / dbToLin(gainDb);
    for (const l of layers) if (l.intro && sameAudio(l.intro, l.buffer, r.length, lsb)) l.intro = undefined;
    states.push({
      name, loop: isLoop(state), next: state.next, bars: state.bars, length: r.length, tail, layers, full,
      ...(exitAt.length ? { exitGrid: exitGrid(theme, name) } : {}),
      fullIntro: fullIntro && !sameAudio(fullIntro, full, r.length, lsb) ? fullIntro : undefined,
      gainDb,
      lufs: Number.isFinite(measured) ? measured + gainDb : -Infinity,
      peakDb: linToDb(Math.max(peakOf(full), fullIntro ? peakOf(fullIntro) : 0) * dbToLin(gainDb)),
    });
  }

  // Cues sit at the level of the states they connect: the mean state gain,
  // plus the cue's own trim.
  const meanGain = states.length ? states.reduce((a, s) => a + s.gainDb, 0) / states.length : 0;
  const cues: RenderedCue[] = [];
  for (const [name, cue] of Object.entries(theme.cues ?? {})) {
    if (opts.only && !opts.only.includes(name)) continue;
    ctx.progress?.(`Preparing cue · ${name}`);
    const r = renderSegment(ctx, cueSegment(name, cue));
    count(r);
    const total = r.length + r.tail;
    const buf = makeBuffer(total, sampleRate);
    for (const t of r.tracks) addInto(buf, t.buffer);
    const tail = Math.min(r.tail, Math.max(0, lastAudible([buf], r.length) - r.length));
    const cropped = crop(buf, r.length + tail);
    let gainDb = meanGain + (cue.gain ?? 0);
    const peak = peakOf(cropped) * dbToLin(gainDb);
    if (peak > ceilingLin) {
      gainDb += linToDb(ceilingLin / peak);
      notes.push(`cue "${name}" was turned down to stay under ${ceiling} dBFS`);
    }
    const lufs = integratedLoudness(cropped);
    cues.push({
      name, kind: cue.kind, bars: cue.bars, length: r.length, tail,
      landing: Math.round(cueLanding(theme, cue) * (60 / theme.bpm) * sampleRate),
      buffer: cropped, gainDb,
      lufs: Number.isFinite(lufs) ? lufs + gainDb : -Infinity,
      peakDb: linToDb(peakOf(cropped) * dbToLin(gainDb)),
    });
  }
  return { theme, sampleRate, target, ceiling, states, cues, notes, cached, rendered };
}
