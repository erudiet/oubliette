/**
 * Renders one state or cue of a theme to one processed buffer per track.
 *
 * Every track is scheduled before any is rendered: ducking reads other
 * tracks' notes, and it must not matter where they sit in the file.
 *
 * A looping state is rendered as several identical passes followed by its
 * tail, and the last full pass is kept. That pass starts in the steady state
 * a looping player is in — the reverb, delays, compressors and ringing notes
 * of the previous pass are all still sounding — and it ends in the same
 * state, so the loop closes without folding anything back onto its head.
 * Free-running modulation (chorus, tape wow, reverb modulation, ...) is
 * retuned to a whole number of cycles per pass for the same reason. Enough
 * warm-up passes are rendered to cover the theme's `tail`. The first pass,
 * which starts from silence, is kept too: it is what plays when the state
 * starts, so nothing from a pass that never played rings into its head.
 */

import { addInto, copyBuffer, dbToLin, makeBuffer, makeReverb, panGains, type StereoBuffer } from "../dsp.js";
import { applyFx, type FxCurves } from "../fx/index.js";
import { renderKit } from "../instruments/kit.js";
import { withRegisterGain } from "../instruments/register-gain.js";
import { renderSfz, sfzDigest } from "../instruments/sfz.js";
import { fluidsynthFingerprint, renderSoundfont } from "../instruments/soundfont.js";
import { renderSynth, type ScheduledNote, type SynthRenderOptions } from "../instruments/synth.js";
import type { PresetLibrary } from "../presets/library.js";
import type {
  AutomationLane, FxSpec, KitPatch, Part, Patch, ReverbSpec, SfzPatch, SoundfontPatch, SynthPatch, Theme, Track,
} from "../types/index.js";
import { barBeats } from "../util/theory.js";
import {
  applyDbCurve, applyGainCurve, buildDuckEnvelope, duckTriggers, localSample, renderLane, type PassLayout,
} from "./automation.js";
import { contentDigest, fileDigest, hasStemCache, loadStemCache, rendererFingerprint, saveStemCache } from "./cache.js";
import { beatToSample, hash, scheduleTrack, type ScheduleWarning, type SegmentTiming } from "./schedule.js";
import { resolve } from "node:path";

/** A state or cue, reduced to what rendering needs. */
export interface SegmentSpec {
  kind: "state" | "cue";
  name: string;
  bars: number;
  /** render as a seamless loop (states unless `loop: false`) */
  loop: boolean;
  parts: Record<string, Part[]>;
  automation?: Record<string, AutomationLane[]>;
}

export interface RenderContext {
  theme: Theme;
  presets: PresetLibrary;
  projectRoot: string;
  sampleRate: number;
  /** persistent stem cache directory; omit to render everything */
  cacheDir?: string;
  progress?: (message: string) => void;
  warnings: string[];
}

export interface TrackRender {
  trackId: string;
  /** processed, panned, with its share of the reverb busses: body then tail */
  buffer: StereoBuffer;
  /**
   * Loops only: the samples the render produced just before the kept pass,
   * i.e. what a looping player really hears before the loop's first sample.
   * The loop closes when its own last samples match these.
   */
  lead?: StereoBuffer;
  /**
   * Loops only: the first pass, rendered from silence, one loop long. It is
   * what a player hears when the state starts: nothing rings into it. Over its
   * second half it is blended into the pass before the kept one, so that its
   * last sample runs on into the kept pass's first exactly as the render did.
   */
  intro?: StereoBuffer;
  /**
   * Loops only, when asked for: the ring-out of each exit boundary. The track
   * played up to the boundary, stopped there (notes still sounding are
   * released, later ones never start) and rang out.
   */
  exits?: TrackExit[];
  notes: number;
  cached: boolean;
}

/** What a track sounds like when its loop is left on a boundary and rings out. */
export interface TrackExit {
  /** beats from the loop's start to the boundary */
  beat: number;
  /** samples from the loop's start to the boundary */
  frame: number;
  /** what the exit render played just before the boundary: it must match the loop there */
  lead: StereoBuffer;
  /** the ring-out from the boundary on, one tail long */
  buffer: StereoBuffer;
}

/** A track render the stem cache does not hold yet (see `probe`). */
export interface MissingRender {
  trackId: string;
  /** "main" for the stem itself, or an exit boundary in beats */
  what: "main" | number;
}

export interface SegmentOptions {
  /** render only these tracks */
  only?: string[];
  /** loops: exit boundaries to render ring-outs for, in beats from the loop's start (exclusive of 0 and the loop's end) */
  exits?: number[];
  /** render nothing: report which renders the stem cache lacks */
  probe?: boolean;
  /** render only the exits (a worker filling the cache) */
  skipMain?: boolean;
}

export interface SegmentRender {
  kind: "state" | "cue";
  name: string;
  sampleRate: number;
  /** samples in the musical body; for a loop, the loop length */
  length: number;
  /** samples of ring kept after the body */
  tail: number;
  /** warm-up passes rendered before the kept one (loops only) */
  warmup: number;
  tracks: TrackRender[];
  /** with `probe`: what is not in the stem cache */
  missing?: MissingRender[];
}

/** Theme-wide timing, the same for every state and cue. */
export function themeTiming(theme: Theme, sampleRate: number) {
  const beatsPerBar = barBeats(theme.timeSignature);
  return {
    bpm: theme.bpm,
    sampleRate,
    beatsPerBar,
    phraseBars: theme.phraseBars ?? 4,
    tailSamples: Math.round(Math.max(0, theme.tail ?? 4) * sampleRate),
  };
}

/** Lanes that reach inside a synth patch rather than driving an insert after it. */
type SynthLanes = Pick<SynthRenderOptions, "bend" | "filter" | "resonance" | "envMod" | "decay">;

interface TrackCurves {
  gain?: Float32Array;
  pan?: Float32Array;
  pitch?: Float32Array;
  filter?: Float32Array;
  resonance?: Float32Array;
  envMod?: Float32Array;
  decay?: Float32Array;
  fx: FxCurves;
  /** bus name ("" for the default reverb bus) -> send level in dB */
  sends: Map<string, Float32Array>;
}

function buildCurves(
  lanes: AutomationLane[] | undefined, trackId: string, timing: { bpm: number; sampleRate: number },
  total: number, layout: PassLayout, period: number | undefined, warnings: string[],
): TrackCurves {
  const out: TrackCurves = { fx: { offset: 0, period }, sends: new Map() };
  for (const lane of lanes ?? []) {
    let curve: Float32Array;
    try {
      curve = renderLane(lane, timing, total, layout);
    } catch (e) {
      warnings.push(`[${trackId}] automation: ${(e as Error).message}`);
      continue;
    }
    const t = lane.target;
    if (t === "gain") out.gain = curve;
    else if (t === "pan") out.pan = curve;
    else if (t === "cutoff") out.fx.cutoff = curve;
    else if (t === "q") out.fx.q = curve;
    else if (t === "feedback") out.fx.feedback = curve;
    else if (t === "delayMix") out.fx.delayMix = curve;
    else if (t === "drive") out.fx.drive = curve;
    else if (t === "vowel") out.fx.vowel = curve;
    else if (t === "shift") out.fx.shift = curve;
    else if (t === "rotor") out.fx.rotor = curve;
    else if (t === "pitch") out.pitch = curve;
    else if (t === "filter") out.filter = curve;
    else if (t === "resonance") out.resonance = curve;
    else if (t === "envMod") out.envMod = curve;
    else if (t === "decay") out.decay = curve;
    else if (t === "reverbSend") out.sends.set("", curve);
    else if (t.startsWith("send:")) out.sends.set(t.slice(5), curve);
    else warnings.push(`[${trackId}] unknown automation target "${t}"`);
  }
  return out;
}

/**
 * `cutoff`/`q` automation needs something to drive. If the track already has a
 * filter insert the lane takes it over; otherwise one is appended.
 */
function withFilterInsert(fx: FxSpec[] | undefined, curves: FxCurves): FxSpec[] | undefined {
  if (!curves.cutoff && !curves.q) return fx;
  if (fx?.some((f) => f.type === "filter")) return fx;
  return [...(fx ?? []), { type: "filter", kind: "lp", slope: 24 }];
}

/** One reverb bus's worth of wet signal, added into the buffer it belongs to. */
function addSend(
  buf: StereoBuffer, spec: ReverbSpec, staticDb: number, curve: Float32Array | undefined, period?: number,
): void {
  // An empty send (e.g. unavailable samples) leaves the initially silent hall silent.
  let start = 0;
  while (start < buf.length && buf.left[start] === 0 && buf.right[start] === 0) start++;
  if (start === buf.length) return;
  const rv = makeReverb(spec, buf.sampleRate, period);
  const flat = dbToLin(staticDb);
  for (let i = 0; i < buf.length; i++) {
    const send = curve ? dbToLin(curve[i]) : flat;
    const [wl, wr] = rv.tick(buf.left[i] * send, buf.right[i] * send);
    buf.left[i] += wl;
    buf.right[i] += wr;
  }
}

/** Reversed parts are heard mirrored inside their window. */
function audibleSchedule(notes: ScheduledNote[]): ScheduledNote[] {
  return notes.map((n) => {
    if (!n.reverse) return n;
    const pivot = n.reverse.start + n.reverse.end;
    return { ...n, start: Math.max(0, pivot - n.end), end: Math.max(1, pivot - n.start), reverse: undefined };
  });
}

/** The `vowel` curve of a sung track: each note's syllable until the next note's. */
function syllableCurve(notes: ScheduledNote[], total: number): Float32Array | undefined {
  const sung = notes.filter((n) => n.vowel !== undefined).sort((a, b) => a.start - b.start);
  if (!sung.length) return undefined;
  const out = new Float32Array(total);
  let next = 0;
  let v = sung[0].vowel!;
  for (let i = 0; i < total; i++) {
    while (next < sung.length && sung[next].start <= i) v = sung[next++].vowel!;
    out[i] = v;
  }
  return out;
}

function sliceCurve(curve: Float32Array, start: number, length: number): Float32Array {
  const out = new Float32Array(length);
  const last = curve.length - 1;
  for (let j = 0; j < length; j++) out[j] = curve[Math.max(0, Math.min(last, start + j))];
  return out;
}

/**
 * The notes of a track that stops playing at sample `at`: nothing starts at
 * or after it, and what is still held is released there. One-shot voices
 * (kit lanes, struck samples) ignore the note-off and ring as they would.
 */
function stopAt(notes: ScheduledNote[], at: number): ScheduledNote[] {
  const out: ScheduledNote[] = [];
  for (const n of notes) {
    if (n.reverse) { if (n.reverse.end <= at) out.push(n); continue; }
    if (n.start >= at) continue;
    out.push(n.end > at ? { ...n, end: at } : n);
  }
  return out;
}

/** Copies of one pass's notes, one per pass, each keeping its own voice seed. */
function tile(notes: ScheduledNote[], layout: PassLayout): ScheduledNote[] {
  if (layout.passes <= 1) return notes;
  const out: ScheduledNote[] = [];
  const order = notes.map((_, i) => i).sort((a, b) => notes[a].start - notes[b].start || notes[a].midi - notes[b].midi || a - b);
  const deal = new Map(order.map((idx, k) => [idx, k] as const));
  for (let p = 0; p < layout.passes; p++) {
    const d = p * layout.passLength;
    for (const [i, n] of notes.entries()) {
      out.push({
        ...n,
        pass: p,
        deal: deal.get(i),
        seedStart: n.seedStart ?? n.start,
        start: n.start + d,
        end: n.end + d,
        reverse: n.reverse ? { ...n.reverse, start: n.reverse.start + d, end: n.reverse.end + d, id: `${n.reverse.id}@${p}` } : undefined,
      });
    }
  }
  return out;
}

/**
 * A loop's first pass: pass 0 of the render, which starts from silence. Over
 * its second half it crossfades (linearly: the two carry the same notes) into
 * the pass before the kept one, so its last sample is that pass's last sample
 * and it runs on into the kept pass without a seam. The two differ only by
 * what still rings from passes before them.
 */
function firstPass(buf: StereoBuffer, L: number, warmup: number): StereoBuffer {
  const out = makeBuffer(L, buf.sampleRate);
  const prev = (warmup - 1) * L;
  const half = Math.floor(L / 2);
  for (let i = 0; i < L; i++) {
    const w = prev === 0 || i < half ? 0 : (i - half + 1) / (L - half);
    out.left[i] = buf.left[i] + w * (buf.left[prev + i] - buf.left[i]);
    out.right[i] = buf.right[i] + w * (buf.right[prev + i] - buf.right[i]);
  }
  return out;
}

/** What the stem cache keys an instrument on: its patch and the files it reads. */
export function patchDependencies(patch: Patch, projectRoot: string, onFile?: (path: string) => void): unknown {
  if (patch.kind === "soundfont") {
    const path = resolve(projectRoot, (patch as SoundfontPatch).sf2);
    onFile?.(path);
    return { patch, asset: fileDigest(path), fluidsynth: fluidsynthFingerprint() };
  }
  if (patch.kind === "sfz") return { patch, asset: sfzDigest((patch as SfzPatch).sfz, projectRoot, onFile) };
  if (patch.kind === "kit") {
    const kit = patch as KitPatch;
    return {
      patch,
      lanes: Object.keys(kit.voices ?? {}).sort().map((n) => {
        const inst = kit.voices[n].instrument;
        return typeof inst === "string" ? inst : patchDependencies(inst, projectRoot, onFile);
      }),
    };
  }
  return { patch };
}

/**
 * Renders a state or cue. For a loop, each returned buffer is the steady-state
 * pass followed by the tail of a last pass, with the first pass beside it
 * (`intro`); for a one-shot, the body and its tail.
 */
/** Minimum time rendered before a loop's kept pass. */
export const WARMUP_SECONDS = 8;

export function renderSegment(ctx: RenderContext, spec: SegmentSpec, opts: SegmentOptions = {}): SegmentRender {
  const { theme, sampleRate, warnings } = ctx;
  const t = themeTiming(theme, sampleRate);
  const seed = theme.seed ?? 1;
  const beats = spec.bars * t.beatsPerBar;
  const L = beatToSample(t, beats);
  const T = t.tailSamples;
  // Warm-up passes before the kept one, so everything that rings across the
  // loop point (reverb, delay feedback, long releases) has settled into its
  // steady state. At least the theme's tail and at least WARMUP_SECONDS: a
  // short loop with a feedback delay rings for longer than its tail.
  const warmup = spec.loop ? Math.max(1, Math.ceil(Math.max(T, WARMUP_SECONDS * sampleRate) / L)) : 0;
  const layout: PassLayout = { passLength: L, passes: warmup + 1 };
  const total = layout.passes * L + T;
  const keepFrom = warmup * L;
  /** samples kept before the pass, for checking the loop closes */
  const leadLen = spec.loop ? Math.min(L, Math.round(0.1 * sampleRate)) : 0;
  const introLen = spec.loop ? L : 0;
  // what is kept (and cached) per track: first pass, lead, kept pass, tail
  const keptLen = introLen + leadLen + L + T;
  const part = (b: StereoBuffer, from: number, n: number): StereoBuffer =>
    ({ left: b.left.slice(from, from + n), right: b.right.slice(from, from + n), length: n, sampleRate });
  const split = (b: StereoBuffer): { buffer: StereoBuffer; lead?: StereoBuffer; intro?: StereoBuffer } => ({
    buffer: part(b, introLen + leadLen, L + T),
    lead: leadLen ? part(b, introLen, leadLen) : undefined,
    intro: introLen ? part(b, 0, introLen) : undefined,
  });
  const period = spec.loop ? L / sampleRate : undefined;
  const timing: SegmentTiming = { name: spec.name, beats, bpm: t.bpm, beatsPerBar: t.beatsPerBar, sampleRate };
  const schedCtx = { seed, key: theme.key, tuning: theme.tuning };

  const tracksById = new Map(theme.tracks.map((tr) => [tr.id, tr] as const));
  const playing = Object.keys(spec.parts).filter((id) => {
    if (!tracksById.has(id)) {
      warnings.push(`${spec.kind} "${spec.name}": parts for unknown track "${id}"`);
      return false;
    }
    return true;
  });

  // Resolve and schedule every playing track first.
  const patches = new Map<string, Patch>();
  const passNotes = new Map<string, ScheduledNote[]>();
  const schedWarnings: ScheduleWarning[] = [];
  for (const id of playing) {
    const track = tracksById.get(id)!;
    let patch: Patch | undefined;
    try {
      patch = ctx.presets.resolve(track.instrument, { controls: track.controls, warnings });
      patches.set(id, patch);
    } catch (e) {
      warnings.push(`[${id}] ${(e as Error).message}`);
    }
    passNotes.set(id, scheduleTrack(schedCtx, track, spec.parts[id] ?? [], timing, schedWarnings, patch));
  }
  for (const w of schedWarnings) warnings.push(`${spec.kind} "${spec.name}" [${w.trackId}] ${w.message}`);
  const tiled = new Map([...passNotes].map(([id, n]) => [id, tile(n, layout)] as const));
  const heard = new Map([...tiled].map(([id, n]) => [id, audibleSchedule(n)] as const));

  // Exit boundaries, in samples from the loop's start.
  const exitFrames = spec.loop
    ? [...new Set(opts.exits ?? [])].filter((b) => b > 0 && b < beats).sort((a, b) => a - b).map((b) => ({ beat: b, frame: beatToSample(t, b) }))
    : [];
  const exitKept = leadLen + T;

  const renderer = ctx.cacheDir ? rendererFingerprint() : undefined;
  const results: TrackRender[] = [];
  const missing: MissingRender[] = [];
  const ids = opts.only ? playing.filter((id) => opts.only!.includes(id)) : playing;
  for (const id of ids) {
    const track = tracksById.get(id)!;
    const patch = patches.get(id);
    const notes = tiled.get(id) ?? [];
    const trackSeed = (seed ^ hash(track.id)) >>> 0;
    const lanes = spec.automation?.[id];
    const slot = `${theme.name}/${spec.kind}/${spec.name}/${id}`;
    const keyOf = (exit?: number): string | undefined => (ctx.cacheDir && patch
      ? contentDigest({
        renderer, sampleRate, L, T, warmup, bpm: t.bpm, seed: trackSeed,
        instrument: patchDependencies(patch, ctx.projectRoot),
        track: { ...track, instrument: undefined, controls: undefined },
        notes, lanes,
        duck: track.duck ? [...heard].sort(([a], [b]) => a.localeCompare(b)) : undefined,
        reverbs: { default: theme.reverb, named: theme.reverbs },
        exit,
      })
      : undefined);
    if (opts.probe) {
      const check = (name: string, length: number, exit?: number) => {
        const key = keyOf(exit);
        if (!key || !hasStemCache(ctx.cacheDir!, name, key, sampleRate, length)) {
          missing.push({ trackId: id, what: exit ?? "main" });
        }
      };
      if (!opts.skipMain) check(slot, keptLen);
      for (const x of exitFrames) check(`${slot}@exit${x.beat}`, exitKept, x.beat);
      continue;
    }
    const save = (name: string, key: string | undefined, kept: StereoBuffer, clean: boolean) => {
      if (!key || !clean) return;
      try {
        saveStemCache(ctx.cacheDir!, name, key, kept);
      } catch (e) {
        warnings.push(`[${id}] could not write stem cache: ${(e as Error).message}`);
      }
    };

    let main: { buffer: StereoBuffer; lead?: StereoBuffer; intro?: StereoBuffer } | undefined;
    let cached = true;
    if (!opts.skipMain) {
      const key = keyOf();
      const hit = key ? loadStemCache(ctx.cacheDir!, slot, key, sampleRate, keptLen) : undefined;
      if (hit) main = split(hit);
      else {
        cached = false;
        const before = warnings.length;
        const buf = renderTrack({
          ctx, track, patch, notes, heard, lanes, layout, total, period, trackSeed, seed, timing: t,
        });
        const kept = makeBuffer(keptLen, sampleRate);
        if (introLen) {
          const first = firstPass(buf, L, warmup);
          kept.left.set(first.left);
          kept.right.set(first.right);
        }
        kept.left.set(buf.left.subarray(keepFrom - leadLen, keepFrom + L + T), introLen);
        kept.right.set(buf.right.subarray(keepFrom - leadLen, keepFrom + L + T), introLen);
        save(slot, key, kept, warnings.length === before);
        main = split(kept);
      }
    }

    // Ring-outs: the same render, with the track stopped at the boundary in
    // the kept pass. Everything before the boundary is what the loop plays.
    const exits: TrackExit[] = [];
    for (const x of exitFrames) {
      const key = keyOf(x.beat);
      const name = `${slot}@exit${x.beat}`;
      let kept = key ? loadStemCache(ctx.cacheDir!, name, key, sampleRate, exitKept) : undefined;
      if (!kept) {
        cached = false;
        const at = keepFrom + x.frame;
        const stopped = new Map([...tiled].map(([tid, n]) => [tid, stopAt(n, at)] as const));
        const before = warnings.length;
        const buf = renderTrack({
          ctx, track, patch, notes: stopped.get(id) ?? [], heard: new Map([...stopped].map(([tid, n]) => [tid, audibleSchedule(n)] as const)),
          lanes, layout, total: at + T, period, trackSeed, seed, timing: t,
        });
        kept = part(buf, at - leadLen, exitKept);
        save(name, key, kept, warnings.length === before);
      }
      exits.push({ beat: x.beat, frame: x.frame, lead: part(kept, 0, leadLen), buffer: part(kept, leadLen, T) });
    }
    const silent = makeBuffer(0, sampleRate);
    results.push({
      trackId: id, ...(main ?? { buffer: silent }), ...(exitFrames.length ? { exits } : {}),
      notes: passNotes.get(id)?.length ?? 0, cached,
    });
  }
  return { kind: spec.kind, name: spec.name, sampleRate, length: L, tail: T, warmup, tracks: results, ...(opts.probe ? { missing } : {}) };
}

interface TrackJob {
  ctx: RenderContext;
  track: Track;
  patch: Patch | undefined;
  notes: ScheduledNote[];
  heard: Map<string, ScheduledNote[]>;
  lanes: AutomationLane[] | undefined;
  layout: PassLayout;
  total: number;
  period: number | undefined;
  trackSeed: number;
  seed: number;
  timing: ReturnType<typeof themeTiming>;
}

/** Instrument, inserts, gain and pan, ducking, sends: one track over the whole render. */
function renderTrack(job: TrackJob): StereoBuffer {
  const { ctx, track, patch, notes, layout, total, period, trackSeed, seed, timing } = job;
  const { theme, sampleRate, warnings } = ctx;
  const bpm = theme.bpm;
  ctx.progress?.(`Rendering track · ${track.id}`);
  const curves = buildCurves(job.lanes, track.id, timing, total, layout, period, warnings);
  if (!curves.fx.vowel) curves.fx.vowel = syllableCurve(job.heard.get(track.id) ?? [], total);
  if (curves.pitch && patch && (patch.kind ?? "synth") !== "synth") {
    warnings.push(`[${track.id}] a pitch lane bends synth voices only; this ${patch.kind} track ignores it`);
  }
  const forward = notes.filter((n) => !n.reverse);
  const renderDry = (dry: ScheduledNote[], length: number, synthLanes: SynthLanes): StereoBuffer => {
    if (!patch) return makeBuffer(length, sampleRate);
    switch (patch.kind) {
      case "soundfont": {
        const sf = patch as SoundfontPatch;
        // fluidsynth takes no per-note gain, so register gain rides on velocity
        // (its default velocity curve is about 40 log10(v) dB)
        const adjusted = withRegisterGain(dry, sf.registerGain).map((n) => ({
          ...n, velocity: Math.min(1, n.velocity * Math.sqrt(n.gain ?? 1)), gain: undefined,
        }));
        return renderSoundfont(sf, adjusted, length, sampleRate, ctx.projectRoot, warnings);
      }
      case "sfz": {
        const sfz = patch as SfzPatch;
        return renderSfz(sfz, withRegisterGain(dry, sfz.registerGain), length, sampleRate, ctx.projectRoot, warnings);
      }
      case "kit":
        return renderKit(patch as KitPatch, dry, length, sampleRate, {
          resolve: (inst, controls) => ctx.presets.resolve(inst, { controls, warnings }),
          projectRoot: ctx.projectRoot,
          warnings,
          seed: trackSeed,
          bpm,
          period,
        });
      default: {
        const synth = patch as SynthPatch;
        return renderSynth(synth, withRegisterGain(dry, synth.registerGain), length, sampleRate, trackSeed, bpm, {
          ...synthLanes, offset: 0, period,
        });
      }
    }
  };
  const synthLanes: SynthLanes = {
    bend: curves.pitch, filter: curves.filter, resonance: curves.resonance, envMod: curves.envMod, decay: curves.decay,
  };
  const buf = renderDry(forward, total, synthLanes);

  // Backmasking: each reversed repeat is rendered alone and laid in backwards.
  const reversed = new Map<string, ScheduledNote[]>();
  for (const n of notes) {
    if (!n.reverse) continue;
    const g = reversed.get(n.reverse.id);
    if (g) g.push(n); else reversed.set(n.reverse.id, [n]);
  }
  for (const group of reversed.values()) {
    const { start: ws, end: we, tail } = group[0].reverse!;
    const length = Math.max(1, we - ws + tail);
    const local = group.map((n) => ({
      ...n, seedStart: n.seedStart ?? n.start, start: n.start - ws, end: Math.max(n.start - ws + 1, n.end - ws), reverse: undefined,
    }));
    const cut = (c?: Float32Array) => (c ? sliceCurve(c, ws, length) : undefined);
    const seg = renderDry(local, length, {
      bend: cut(synthLanes.bend), filter: cut(synthLanes.filter), resonance: cut(synthLanes.resonance),
      envMod: cut(synthLanes.envMod), decay: cut(synthLanes.decay),
    });
    for (let j = 0; j < length; j++) {
      const k = we - j;
      if (k < 0) break;
      if (k >= total) continue;
      buf.left[k] += seg.left[j];
      buf.right[k] += seg.right[j];
    }
  }

  // instrument inserts, then track inserts
  applyFx(buf, patch?.fx, bpm, trackSeed, {
    cutoff: curves.fx.cutoff, q: curves.fx.q, vowel: curves.fx.vowel, offset: 0,
    shift: curves.fx.shift, rotor: curves.fx.rotor, period,
  });
  applyFx(buf, withFilterInsert(track.fx, curves.fx), bpm, (seed ^ hash(track.id + ":trackfx")) >>> 0, curves.fx);

  const g = dbToLin(track.gain ?? 0);
  const staticPan = panGains(track.pan ?? 0);
  for (let i = 0; i < total; i++) {
    const [pl, pr] = curves.pan ? panGains(curves.pan[i]) : staticPan;
    buf.left[i] *= g * pl * 1.41;
    buf.right[i] *= g * pr * 1.41;
  }
  if (curves.gain) applyDbCurve(buf, curves.gain);

  // Ducking sits before the sends, so the pump takes the reverb tail with it.
  let duckEnv: Float32Array | undefined;
  if (track.duck) {
    const triggers = duckTriggers(track.duck, job.heard, total, sampleRate, bpm, (m) => warnings.push(`[${track.id}] ${m}`));
    duckEnv = buildDuckEnvelope(track.duck, triggers, total, sampleRate);
    applyGainCurve(buf, duckEnv);
  }
  const dryForWet = duckEnv && track.duck?.wet ? copyBuffer(buf) : undefined;

  // Each track carries its own share of the shared hall, so stems sum to the mix.
  const sendDb = track.reverbSend ?? -Infinity;
  const defaultCurve = curves.sends.get("");
  if (theme.reverb !== undefined && ((isFinite(sendDb) && sendDb > -120) || defaultCurve)) {
    addSend(buf, theme.reverb, sendDb, defaultCurve, period);
  }
  for (const [bus, db] of Object.entries(track.sends ?? {})) {
    const rspec = theme.reverbs?.[bus];
    if (!rspec) {
      warnings.push(`[${track.id}] sends to "${bus}", which is not declared in reverbs`);
      continue;
    }
    addSend(buf, rspec, db, curves.sends.get(bus), period);
  }
  for (const bus of curves.sends.keys()) {
    if (bus && !(bus in (track.sends ?? {})) && theme.reverbs?.[bus]) {
      addSend(buf, theme.reverbs[bus], -Infinity, curves.sends.get(bus), period);
    }
  }
  if (dryForWet && duckEnv) {
    for (let i = 0; i < total; i++) {
      const d = duckEnv[i];
      buf.left[i] = dryForWet.left[i] + (buf.left[i] - dryForWet.left[i]) * d;
      buf.right[i] = dryForWet.right[i] + (buf.right[i] - dryForWet.right[i]) * d;
    }
  }
  return buf;
}

/** Sums tracks into one buffer. */
export function sumTracks(tracks: TrackRender[], length: number, sampleRate: number): StereoBuffer {
  const out = makeBuffer(length, sampleRate);
  for (const t of tracks) addInto(out, t.buffer);
  return out;
}

export { localSample };
