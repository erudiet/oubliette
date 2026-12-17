/**
 * Pack export: themes in, a self-contained folder out.
 *
 *   <out>/
 *     manifest.json                        timing and playback metadata
 *     <theme>/states/<state>/<layer>.wav   conductor stems: 16-bit, pre-roll, first pass, loop, tail, post-roll
 *     <theme>/states/<state>/<layer>.exits.wav   ring-outs of a loop left on a boundary with no fade
 *     <theme>/cues/<cue>.wav               conductor cues: pre-roll, body, tail, post-roll
 *     <theme>/mix/<state>.wav              full-mix previews: first pass then the loop, or a one-shot with its tail
 *     masters/<theme>/...                  24-bit masters of every stem and cue, without pre-roll
 *
 * The manifest is the contract: it never refers back to the theme file.
 */

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { makeBuffer, type StereoBuffer } from "../dsp.js";
import { integratedLoudness } from "../analysis/analyze.js";
import { encodeWav } from "../util/wav.js";
import { linToDb } from "../dsp.js";
import { hash } from "../render/schedule.js";
import type { LayerAt, Pack, Scenario, Theme } from "../types/index.js";
import { MIX_BLOCK, POST_ROLL, preRollFrames } from "./conductor.js";
import {
  peakOf, renderTheme, scale, type PrewarmJob, type RenderedLayer, type RenderedState, type RenderedTheme,
} from "./render-theme.js";
import {
  DEFAULT_CEILING, DEFAULT_LOUDNESS_TARGET, beatsPerBar, cueCooldown, movesOf, phraseBars, resolveTransition, ruleOut,
  stateDirector, themeDirector,
} from "./theme.js";
import type { DirectorStateConfig, ManifestRuleLike, ThemeDirectorConfig } from "./director.js";
import type { RenderContext } from "../render/segment.js";
import { themeScenarios } from "./scenarios.js";
import type { PresetLibrary } from "../presets/library.js";

export const MANIFEST_FORMAT = "oubliette-pack";
/**
 * 2: loop stems carry a first pass ahead of the loop region (`introFrames`).
 * 3: a move with `fadeOut` 0 on a beat, bar or phrase lets the source ring
 *    out from a ring-out file (`exits`), where a version-2 player would cut it.
 */
export const MANIFEST_VERSION = 3;

/** Frames of the loop before the boundary that every ring-out region starts with. */
export const EXIT_LEAD = 8192;
/** Frames of silence after every ring-out region: a player that stops a ring-out late (a slow frame) plays silence. */
export const EXIT_GAP = 8192;

export interface Loudness {
  /** integrated loudness, LUFS; null for silence */
  lufs: number | null;
  /** sample peak, dBFS */
  peakDb: number | null;
}

export interface ManifestFile {
  /** relative to the manifest */
  path: string;
  /** total frames in the file */
  frames: number;
  loudness: Loudness;
  /** loop region `[loopStart, loopEnd)` in file frames; absent for one-shots and cues */
  loopStart?: number;
  loopEnd?: number;
}

export interface ConductorFile extends ManifestFile {
  /** frames of silence before the first musical sample */
  preRoll: number;
  /**
   * frames of first pass between the pre-roll and the loop region: 0, or one
   * loop long. A voice that starts the state at its top plays it, then the loop.
   */
  introFrames: number;
  /** frames of ring after the loop or body, before the post-roll */
  tailFrames: number;
  /** a 24-bit copy of the same audio without pre- or post-roll */
  master: string;
}

/**
 * The ring-outs of one looping stem: what it sounds like when it plays up to
 * a boundary and stops there. One region per exit boundary inside the loop,
 * in one file: `lead` frames of the loop just before the boundary (so a
 * player can take over from the looping one in phase), the ring-out, then
 * `gap` frames of silence.
 */
export interface ExitsFile extends ManifestFile {
  /** frames of the loop that every region starts with, before its boundary */
  lead: number;
  /** frames of silence after every region */
  gap: number;
  regions: {
    /** the boundary, in beats and in frames from the loop's start */
    beat: number;
    frame: number;
    /** the file frame the boundary's ring-out starts at; its lead is the `lead` frames before it */
    start: number;
    /** frames of ring-out from `start` */
    frames: number;
  }[];
}

export type ManifestRule = ManifestRuleLike;

export interface ThemeManifest {
  name: string;
  title?: string;
  bpm: number;
  timeSignature: [number, number];
  beatsPerBar: number;
  /** frames per beat; may be fractional. Beat k of a state is frame round(k * samplesPerBeat) of each pass */
  samplesPerBeat: number;
  phraseBars: number;
  key: string;
  mode?: string;
  layers: string[];
  states: {
    name: string;
    loop: boolean;
    next?: string;
    bars: number;
    beats: number;
    /** loop or body length in frames */
    frames: number;
    tailFrames: number;
    /** the grid its layers have ring-outs on (`exits`), when a move leaves it with no fade */
    exitGrid?: LayerAt;
    gainDb: number;
    loudness: Loudness;
    layers: {
      name: string;
      intensity: [number, number];
      /** beats */
      fadeIn: number;
      fadeOut: number;
      /** the boundary a switch waits for */
      at: LayerAt;
      /** stingers played with a switch on / off, landing on its boundary */
      enterCue?: string;
      exitCue?: string;
      file: ConductorFile;
      /** ring-outs for the boundaries of the state's `exitGrid` inside the loop */
      exits?: ExitsFile;
    }[];
    mix: ManifestFile;
    director: DirectorStateConfig;
  }[];
  cues: {
    name: string;
    kind: "bridge" | "stinger";
    bars: number;
    beats: number;
    frames: number;
    /** frames from the cue's first musical sample to its landing */
    landingFrame: number;
    landingBeat: number;
    tailFrames: number;
    /** seconds after it starts before it may play again */
    cooldown: number;
    file: ConductorFile;
  }[];
  transitions: {
    /** rules as written, defaults filled in, in file order; wildcards are "*" */
    rules: (ManifestRule & { from: string[]; to: string[] })[];
    /** the rule used when nothing matches */
    default: ManifestRule;
    /** the resolved rule for every state-to-state move: moves[from][to] */
    moves: Record<string, Record<string, ManifestRule>>;
  };
  director: ThemeDirectorConfig;
  /** the scenarios the audit plays: built-ins (`builtIn: true`) and the theme's own */
  scenarios: (Scenario & { builtIn: boolean })[];
}

export interface PackManifest {
  format: typeof MANIFEST_FORMAT;
  version: typeof MANIFEST_VERSION;
  generator: string;
  pack: { name: string; title: string; author?: string; description?: string; version?: string; license?: string };
  sampleRate: number;
  preRoll: number;
  postRoll: number;
  mixBlock: number;
  fades: "equal-power";
  loudness: { target: number; ceiling: number; unit: "LUFS" };
  themes: ThemeManifest[];
}

function loudness(buf: StereoBuffer): Loudness {
  const l = integratedLoudness(buf);
  const p = peakOf(buf);
  return { lufs: Number.isFinite(l) ? round(l) : null, peakDb: p > 0 ? round(linToDb(p)) : null };
}

const round = (x: number, d = 2) => Math.round(x * 10 ** d) / 10 ** d;

/** pre-roll + audio + post-roll */
function padded(buf: StereoBuffer, pre: number): StereoBuffer {
  const out = makeBuffer(pre + buf.length + POST_ROLL, buf.sampleRate);
  out.left.set(buf.left, pre);
  out.right.set(buf.right, pre);
  return out;
}

function slice(buf: StereoBuffer, from: number, to: number): StereoBuffer {
  return { left: buf.left.slice(from, to), right: buf.right.slice(from, to), length: to - from, sampleRate: buf.sampleRate };
}

/** `a` then `b` */
function join2(a: StereoBuffer | undefined, b: StereoBuffer): StereoBuffer {
  if (!a) return b;
  const out = makeBuffer(a.length + b.length, b.sampleRate);
  out.left.set(a.left);
  out.right.set(a.right);
  out.left.set(b.left, a.length);
  out.right.set(b.right, a.length);
  return out;
}

/**
 * A conductor file, written to disk; returns the playback
 * entry. `audio` is the first pass (`intro` frames, loops only), then the
 * loop or body, then the tail.
 */
function writeConductorFile(
  outDir: string, rel: string, audio: StereoBuffer, intro: number, body: number, loop: boolean, pre: number,
): Omit<ConductorFile, "loudness" | "master"> {
  const file = padded(audio, pre);
  const loopRange: [number, number] | undefined = loop ? [pre + intro, pre + intro + body] : undefined;
  const seed = hash(rel);
  mkdirSync(dirname(join(outDir, rel)), { recursive: true });
  writeFileSync(join(outDir, rel), encodeWav(file, 16, { loop: loopRange, dither: seed }));
  return {
    path: rel,
    frames: file.length,
    preRoll: pre,
    introFrames: intro,
    loopStart: loopRange?.[0],
    loopEnd: loopRange?.[1],
    tailFrames: audio.length - intro - body,
  };
}


/**
 * A layer's ring-outs, written as one file. Each region holds the loop's own
 * samples up to its boundary, then the ring-out from the boundary on.
 */
function writeExitsFile<E>(outDir: string, rel: string, s: RenderedState, l: RenderedLayer, details: (audio: StereoBuffer) => E) {
  const exits = l.exits ?? [];
  const total = exits.reduce((n, x) => n + EXIT_LEAD + x.buffer.length + EXIT_GAP, 0) + POST_ROLL;
  const out = makeBuffer(total, l.buffer.sampleRate);
  const regions: ExitsFile["regions"] = [];
  let at = 0;
  for (const x of exits) {
    for (let i = 0; i < EXIT_LEAD; i++) {
      const k = (((x.frame - EXIT_LEAD + i) % s.length) + s.length) % s.length;
      out.left[at + i] = l.buffer.left[k];
      out.right[at + i] = l.buffer.right[k];
    }
    out.left.set(x.buffer.left, at + EXIT_LEAD);
    out.right.set(x.buffer.right, at + EXIT_LEAD);
    regions.push({ beat: x.beat, frame: x.frame, start: at + EXIT_LEAD, frames: x.buffer.length });
    at += EXIT_LEAD + x.buffer.length + EXIT_GAP;
  }
  const scaled = scale(out, s.gainDb);
  mkdirSync(dirname(join(outDir, rel)), { recursive: true });
  writeFileSync(join(outDir, rel), encodeWav(scaled, 16, { dither: hash(rel) }));
  return { path: rel, frames: total, ...details(scaled), lead: EXIT_LEAD, gap: EXIT_GAP, regions };
}

/** Full exports add masters, per-file measurements and standalone mixes. */
export function writeTheme(outDir: string, rt: RenderedTheme): ThemeManifest {
  return themeFiles(outDir, rt, (rel, audio, intro, body, loop) => {
    const master = `masters/${rel}`;
    mkdirSync(dirname(join(outDir, master)), { recursive: true });
    writeFileSync(join(outDir, master), encodeWav(audio, 24, { loop: loop ? [intro, intro + body] : undefined, dither: hash(rel) ^ 0x24 }));
    return { master, loudness: loudness(loop ? slice(audio, intro, intro + body) : audio) };
  }, (audio) => ({ loudness: loudness(audio) }), (s) => {
    const base = rt.theme.name;
    // The preview: the first pass, then a loop exactly one pass long, which
    // loops seamlessly in any player that honours the smpl loop; a one-shot
    // with its tail.
    const mixIntro = s.loop && s.fullIntro ? s.fullIntro.length : 0;
    const mix = s.loop ? scale(join2(s.fullIntro, slice(s.full, 0, s.length)), s.gainDb) : scale(s.full, s.gainDb);
    const mixLoop: [number, number] | undefined = s.loop ? [mixIntro, mixIntro + s.length] : undefined;
    const mixRel = `${base}/mix/${s.name}.wav`;
    mkdirSync(dirname(join(outDir, mixRel)), { recursive: true });
    writeFileSync(join(outDir, mixRel), encodeWav(mix, 16, { loop: mixLoop, dither: hash(mixRel) }));
    return {
      mix: {
        path: mixRel, frames: mix.length, loudness: loudness(mixLoop ? slice(mix, mixLoop[0], mixLoop[1]) : mix),
        loopStart: mixLoop?.[0], loopEnd: mixLoop?.[1],
      },
    };
  });
}

/** Private desktop playback data. Never written as a distributable pack manifest. */
export function writePreviewTheme(outDir: string, rt: RenderedTheme, progress: (message: string) => void) {
  const count = rt.states.reduce((n, state) => n + state.layers.length, rt.cues.length);
  let done = 0;
  return themeFiles(outDir, rt, () => {
    progress(`Preparing audio · ${++done} / ${count}`);
    return {};
  }, () => ({}), () => ({}));
}

function themeFiles<F, E, M>(
  outDir: string, rt: RenderedTheme,
  details: (rel: string, audio: StereoBuffer, intro: number, body: number, loop: boolean) => F,
  exitDetails: (audio: StereoBuffer) => E,
  mix: (state: RenderedState) => M,
) {
  const { theme, sampleRate } = rt;
  const pre = preRollFrames(sampleRate);
  const spb = (60 / theme.bpm) * sampleRate;
  const bpb = beatsPerBar(theme);
  const base = theme.name;

  function conductor(rel: string, audio: StereoBuffer, intro: number, body: number, loop: boolean) {
    return {
      ...writeConductorFile(outDir, rel, audio, intro, body, loop, pre),
      ...details(rel, audio, intro, body, loop),
    };
  }

  const states = rt.states.map((s) => {
    const layers = s.layers.map((l) => ({
      name: l.name,
      intensity: l.intensity,
      fadeIn: l.fadeIn,
      fadeOut: l.fadeOut,
      at: l.at,
      ...(l.enterCue !== undefined ? { enterCue: l.enterCue } : {}),
      ...(l.exitCue !== undefined ? { exitCue: l.exitCue } : {}),
      file: conductor(
        `${base}/states/${s.name}/${l.name}.wav`,
        scale(join2(l.intro, l.buffer), s.gainDb), l.intro?.length ?? 0, s.length, s.loop,
      ),
      ...(l.exits?.length ? { exits: writeExitsFile(outDir, `${base}/states/${s.name}/${l.name}.exits.wav`, s, l, exitDetails) } : {}),
    }));
    return {
      name: s.name,
      loop: s.loop,
      next: s.next,
      bars: s.bars,
      beats: s.bars * bpb,
      frames: s.length,
      tailFrames: s.tail,
      ...(s.exitGrid ? { exitGrid: s.exitGrid } : {}),
      gainDb: round(s.gainDb),
      loudness: { lufs: Number.isFinite(s.lufs) ? round(s.lufs) : null, peakDb: Number.isFinite(s.peakDb) ? round(s.peakDb) : null },
      layers,
      ...mix(s),
      director: stateDirector(theme, s.name),
    };
  });

  const cues = rt.cues.map((c) => ({
    name: c.name,
    kind: c.kind,
    bars: c.bars,
    beats: c.bars * bpb,
    frames: c.length,
    landingFrame: c.landing,
    landingBeat: c.landing / spb,
    tailFrames: c.tail,
    cooldown: cueCooldown(theme, theme.cues![c.name]),
    file: conductor(
      `${base}/cues/${c.name}.wav`, scale(c.buffer, c.gainDb), 0, c.length, false,
    ),
  }));

  const moves = movesOf(theme);
  const names = (x: string | string[]) => (Array.isArray(x) ? x : [x]);
  const rules = (theme.transitions ?? []).map((r) => ({
    from: names(r.from),
    to: names(r.to),
    ...ruleOut(resolveTransition({ ...theme, transitions: [r] }, names(r.from)[0], names(r.to)[0])),
  }));
  const dflt = ruleOut(resolveTransition({ ...theme, transitions: [] }, "", ""));
  return {
    name: theme.name,
    title: theme.title,
    bpm: theme.bpm,
    timeSignature: theme.timeSignature ?? [4, 4] as [number, number],
    beatsPerBar: bpb,
    samplesPerBeat: spb,
    phraseBars: phraseBars(theme),
    key: theme.key,
    mode: theme.mode,
    layers: Object.keys(theme.layers ?? {}),
    states,
    cues,
    transitions: { rules, default: dflt, moves },
    director: themeDirector(theme),
    scenarios: themeScenarios(rt),
  };
}

export interface ExportOptions {
  presets: PresetLibrary;
  projectRoot: string;
  outDir: string;
  /** directory theme paths in the pack are relative to */
  packDir: string;
  loadTheme: (path: string) => Theme;
  cacheDir?: string;
  /** called after each theme renders */
  progress?: (msg: string) => void;
  /** fills the stem cache for a theme's missing renders before they are read (see renderTheme) */
  prewarm?: (theme: Theme, jobs: PrewarmJob[]) => void;
}

export interface ExportResult {
  outDir: string;
  manifest: PackManifest;
  warnings: string[];
  notes: string[];
  rendered: number;
  cached: number;
}

export function exportPack(pack: Pack, opts: ExportOptions): ExportResult {
  const sampleRate = pack.sampleRate ?? 48000;
  const target = pack.loudness?.target ?? DEFAULT_LOUDNESS_TARGET;
  const ceiling = pack.loudness?.ceiling ?? DEFAULT_CEILING;
  const outDir = resolve(opts.outDir);
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const warnings: string[] = [];
  const notes: string[] = [];
  let rendered = 0, cached = 0;
  const themes: ThemeManifest[] = [];
  for (const rel of pack.themes) {
    const theme = opts.loadTheme(resolve(opts.packDir, rel));
    const ctx: RenderContext = {
      theme, presets: opts.presets, projectRoot: opts.projectRoot, sampleRate, cacheDir: opts.cacheDir, warnings,
    };
    const rt = renderTheme(ctx, { target, ceiling, exits: true, prewarm: opts.prewarm ? (jobs) => opts.prewarm!(theme, jobs) : undefined });
    rendered += rt.rendered;
    cached += rt.cached;
    notes.push(...rt.notes.map((n) => `${theme.name}: ${n}`));
    themes.push(writeTheme(outDir, rt));
    opts.progress?.(`${theme.name}: ${rt.states.length} states, ${rt.cues.length} cues`);
  }
  const manifest: PackManifest = {
    format: MANIFEST_FORMAT,
    version: MANIFEST_VERSION,
    generator: "oubliette 0.1.0",
    pack: {
      name: pack.name, title: pack.title, author: pack.author, description: pack.description,
      version: pack.version, license: pack.license,
    },
    sampleRate,
    preRoll: preRollFrames(sampleRate),
    postRoll: POST_ROLL,
    mixBlock: MIX_BLOCK,
    fades: "equal-power",
    loudness: { target, ceiling, unit: "LUFS" },
    themes,
  };
  writeFileSync(join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  return { outDir, manifest, warnings, notes, rendered, cached };
}
