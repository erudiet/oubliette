/**
 * SFZ instruments, played natively.
 *
 * SFZ is the format most free orchestral libraries ship in — VSCO 2 CE,
 * Sonatina, Virtual Playing Orchestra: a text file mapping WAVs to key and
 * velocity ranges. Playing it here rather than through an external renderer
 * keeps the guarantee every other backend keeps: a render is a pure function of
 * the score, the instrument file and its samples.
 *
 * Only the core of the format is read — mapping, round robins, velocity and
 * key crossfades, the amplitude envelope (delay-free: attack, hold, decay,
 * sustain, release), tuning, volume, pan, simple loops, `group`/`off_by`
 * choking, `#define` and `#include`. That is what sample libraries of
 * orchestral instruments (VSCO 2, Sonatina, SSO) use. Anything else is
 * reported once per render as ignored, never an error.
 *
 * One-shot regions (`loop_mode=one_shot`) play their sample to the end and
 * ignore note-off. When the patch sets `release`, the sample is damped from
 * note-on with an exponential reaching about -43 dB after `release` seconds:
 * that is how a preset's `ring` control shortens a drum without touching its
 * attack. A kit lane with `oneShot: false` plays one-shot regions as held
 * notes instead: they sound for the written length and then release.
 */

import { existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, resolve as resolvePath } from "node:path";
import { Adsr, clamp, dbToLin, makeBuffer, type StereoBuffer } from "../dsp.js";
import { loadSample } from "./samples.js";
import type { ScheduledNote } from "./synth.js";
import { fileRevision } from "../util/project.js";
import { noteToMidi } from "../util/theory.js";
import type { SfzPatch } from "../types/index.js";

type Opcodes = Record<string, string>;

export interface SfzRegion {
  /** absolute path of the sample */
  sample: string;
  lokey: number;
  hikey: number;
  keycenter: number;
  lovel: number;
  hivel: number;
  /** semitones of pitch per key, from pitch_keytrack (default 1) */
  keytrack: number;
  /** cents, transpose included */
  tune: number;
  volume: number;
  pan: number;
  veltrack: number;
  attack: number;
  hold: number;
  decay: number;
  sustain: number;
  release: number;
  offset: number;
  end?: number;
  loop?: { start: number; end: number; sustainOnly: boolean };
  oneShot: boolean;
  seqLength: number;
  seqPosition: number;
  lorand: number;
  hirand: number;
  /** velocity and key crossfades: gain ramps in over xfin and out over xfout */
  xfinVel: [number, number];
  xfoutVel: [number, number];
  xfinKey: [number, number];
  xfoutKey: [number, number];
  /** `power` crossfades at equal power (the format's default), `gain` linearly */
  xfVelPower: boolean;
  xfKeyPower: boolean;
  /** polyphony group; a note in group g silences sounding regions with `off_by=g` */
  group: number;
  offBy?: number;
}

export interface SfzInstrument {
  path: string;
  regions: SfzRegion[];
  /** opcodes found and not acted on, for one warning per render */
  ignored: string[];
}

/** Opcodes that describe the file or the host rather than the sound. */
const HARMLESS = new Set([
  "group_label", "region_label", "master_label", "global_label", "ampeg_dynamic",
  "note_offset", "octave_offset", "default_path", "sw_lokey", "sw_hikey", "sw_label",
  "sw_last", "sw_default", "trigger", "key", "hint_ram_based", "xf_cccurve", "off_mode",
]);

const KNOWN = new Set([
  "sample", "lokey", "hikey", "pitch_keycenter", "lovel", "hivel", "pitch_keytrack",
  "tune", "transpose", "volume", "pan", "amp_veltrack", "ampeg_attack", "ampeg_decay",
  "ampeg_sustain", "ampeg_release", "offset", "end", "loop_mode", "loop_start",
  "loop_end", "loopmode", "loopstart", "loopend", "seq_length", "seq_position",
  "lorand", "hirand", "ampeg_hold", "xfin_lovel", "xfin_hivel", "xfout_lovel", "xfout_hivel",
  "xfin_lokey", "xfin_hikey", "xfout_lokey", "xfout_hikey", "xf_velcurve", "xf_keycurve", "group", "off_by",
]);

function parseKey(v: string | undefined, fallback: number): number {
  if (v === undefined) return fallback;
  const n = Number(v);
  if (Number.isFinite(n)) return n;
  try { return noteToMidi(v); } catch { return fallback; }
}

function num(v: string | undefined, fallback: number): number {
  if (v === undefined) return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Expands `#include "file"` and `#define $NAME value` in file order, with
 * comments removed. Included paths resolve against the top-level file's
 * folder (as sfizz does), falling back to the including file's own folder.
 */
function preprocess(
  path: string, rootDir: string, defines: Map<string, string>, onFile?: (path: string) => void, seen: string[] = [],
): string[] {
  if (seen.length > 16) throw new Error(`#include nested too deeply at ${path}`);
  if (seen.includes(path)) throw new Error(`#include cycle: ${[...seen, path].join(" -> ")}`);
  const text = readFileSync(path, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const out: string[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/\/\/.*$/, "");
    const d = /^\s*#define\s+(\$\w+)\s+(.+?)\s*$/.exec(line);
    if (d) { defines.set(d[1], d[2]); continue; }
    const inc = /^\s*#include\s+"([^"]+)"\s*$/.exec(line);
    if (inc) {
      const name = inc[1].replace(/\$\w+/g, (m) => defines.get(m) ?? m).replace(/\\/g, "/");
      let target = resolvePath(rootDir, name);
      onFile?.(target);
      if (!existsSync(target)) {
        target = resolvePath(dirname(path), name);
        onFile?.(target);
      }
      if (!existsSync(target)) throw new Error(`#include not found: "${name}" (from ${path})`);
      out.push(...preprocess(target, rootDir, defines, onFile, [...seen, path]));
      continue;
    }
    // longest names first, so $VEL does not eat the start of $VELHI
    const names = [...defines.keys()].sort((x, y) => y.length - x.length);
    let l = line;
    for (const n of names) l = l.split(n).join(defines.get(n)!);
    out.push(l);
  }
  return out;
}

/**
 * Splits SFZ lines into headers and their opcodes. An opcode's value runs to
 * the next `name=`, header or line end, because sample paths contain spaces.
 */
function tokenize(lines: string[]): { header: string; opcodes: Opcodes }[] {
  const out: { header: string; opcodes: Opcodes }[] = [];
  for (const line of lines) {
    for (const part of line.split(/(<\w+>)/)) {
      const h = /^<(\w+)>$/.exec(part);
      if (h) { out.push({ header: h[1], opcodes: {} }); continue; }
      if (!part.trim() || !out.length) continue;
      const cur = out[out.length - 1].opcodes;
      const re = /([A-Za-z0-9_]+)=/g;
      const marks: { name: string; from: number; at: number }[] = [];
      for (let m = re.exec(part); m; m = re.exec(part)) marks.push({ name: m[1], from: m.index, at: re.lastIndex });
      marks.forEach((m, i) => {
        cur[m.name] = part.slice(m.at, i + 1 < marks.length ? marks[i + 1].from : undefined).trim();
      });
    }
  }
  return out;
}

interface ParsedSfz {
  inst: SfzInstrument;
  source: string;
  inputs: Map<string, string>;
}

const parsed = new Map<string, ParsedSfz>();

/** Reads and caches an .sfz file. Relative sample paths resolve against it. */
export function loadSfz(file: string, projectRoot: string): SfzInstrument {
  return readSfz(file, projectRoot).inst;
}

// The digest and the player must use the same expansion of nested includes.
function readSfz(file: string, projectRoot: string, onFile?: (path: string) => void): ParsedSfz {
  const path = resolvePath(projectRoot, file);
  const hit = parsed.get(path);
  if (hit && [...hit.inputs].every(([input, before]) => fileRevision(input) === before)) {
    if (onFile) for (const input of hit.inputs.keys()) onFile(input);
    return hit;
  }
  const inputs = new Map<string, string>();
  const observe = (input: string) => {
    onFile?.(input);
    inputs.set(input, fileRevision(input));
  };
  observe(path);
  if (!existsSync(path)) throw new Error(`sfz file not found: ${file} (looked in ${path})`);

  let control: Opcodes = {};
  let global: Opcodes = {};
  let master: Opcodes = {};
  let group: Opcodes = {};
  const ignored = new Set<string>();
  const regions: SfzRegion[] = [];

  const lines = preprocess(path, dirname(path), new Map(), observe);
  for (const { header, opcodes } of tokenize(lines)) {
    switch (header) {
      case "control": control = { ...control, ...opcodes }; break;
      case "global": global = opcodes; master = {}; group = {}; break;
      case "master": master = opcodes; group = {}; break;
      case "group": group = opcodes; break;
      case "region": {
        const o: Opcodes = { ...global, ...master, ...group, ...opcodes };
        for (const k of Object.keys(o)) if (!KNOWN.has(k) && !HARMLESS.has(k)) ignored.add(k);
        if (!o.sample) break;
        // Release triggers and anything but the default keyswitch are a
        // performance layer this engine has no controls for.
        if (o.trigger && o.trigger !== "attack") break;
        if (o.sw_last !== undefined && parseKey(o.sw_last, -1) !== parseKey(o.sw_default, -2)) break;

        const samplePath = resolvePath(
          dirname(path),
          ((control.default_path ?? "") + o.sample).replace(/\\/g, "/"),
        );
        const key = o.key !== undefined ? parseKey(o.key, 60) : undefined;
        const lokey = parseKey(o.lokey, key ?? 0);
        const hikey = parseKey(o.hikey, key ?? 127);
        const loopMode = o.loop_mode ?? o.loopmode;
        const loopStart = o.loop_start ?? o.loopstart;
        const loopEnd = o.loop_end ?? o.loopend;
        regions.push({
          sample: samplePath,
          lokey, hikey,
          keycenter: parseKey(o.pitch_keycenter, key ?? 60),
          lovel: num(o.lovel, 1),
          hivel: num(o.hivel, 127),
          keytrack: num(o.pitch_keytrack, 100) / 100,
          tune: num(o.tune, 0) + num(o.transpose, 0) * 100,
          volume: num(o.volume, 0),
          pan: num(o.pan, 0) / 100,
          veltrack: num(o.amp_veltrack, 100) / 100,
          attack: num(o.ampeg_attack, 0),
          hold: num(o.ampeg_hold, 0),
          decay: num(o.ampeg_decay, 0),
          sustain: num(o.ampeg_sustain, 100) / 100,
          release: num(o.ampeg_release, 0.001),
          offset: num(o.offset, 0),
          end: o.end !== undefined ? num(o.end, 0) : undefined,
          loop: (loopMode === "loop_continuous" || loopMode === "loop_sustain") && loopStart && loopEnd
            ? { start: num(loopStart, 0), end: num(loopEnd, 0), sustainOnly: loopMode === "loop_sustain" }
            : undefined,
          oneShot: loopMode === "one_shot",
          seqLength: Math.max(1, num(o.seq_length, 1)),
          seqPosition: Math.max(1, num(o.seq_position, 1)),
          lorand: num(o.lorand, 0),
          hirand: num(o.hirand, 1),
          xfinVel: [num(o.xfin_lovel, 0), num(o.xfin_hivel, 0)],
          xfoutVel: [num(o.xfout_lovel, 127), num(o.xfout_hivel, 127)],
          xfinKey: [parseKey(o.xfin_lokey, 0), parseKey(o.xfin_hikey, 0)],
          xfoutKey: [parseKey(o.xfout_lokey, 127), parseKey(o.xfout_hikey, 127)],
          xfVelPower: (o.xf_velcurve ?? "power") !== "gain",
          xfKeyPower: (o.xf_keycurve ?? "power") !== "gain",
          group: num(o.group, 0),
          offBy: o.off_by !== undefined ? num(o.off_by, 0) : undefined,
        });
        break;
      }
      default:
        ignored.add(`<${header}>`);
    }
  }
  const inst = { path, regions, ignored: [...ignored].sort() };
  const entry = { inst, source: lines.join("\n"), inputs };
  parsed.set(path, entry);
  return entry;
}

export function clearSfzCache(): void { parsed.clear(); }

/**
 * What the stem cache keys an SFZ patch on: the instrument text, and each
 * sample's file revision. Hashing the audio itself would read a
 * whole library on every render to find out nothing changed.
 */
export function sfzDigest(file: string, projectRoot: string, onFile?: (path: string) => void): string {
  const h = createHash("sha256");
  let entry: ParsedSfz;
  try { entry = readSfz(file, projectRoot, onFile); } catch {
    const path = resolvePath(projectRoot, file);
    return existsSync(path) ? h.update(readFileSync(path)).digest("hex") : "missing";
  }
  const { inst, source } = entry;
  h.update(source);
  for (const s of [...new Set(inst.regions.map((r) => r.sample))].sort()) {
    onFile?.(s);
    h.update(`${s}:${fileRevision(s)}\n`);
  }
  return h.digest("hex");
}

/** Gain of a crossfade over `[lo, hi]` at `x`: 0 below, 1 above (fading in), or the reverse. */
function xfade(x: number, [lo, hi]: [number, number], fadeIn: boolean, power: boolean): number {
  let g: number;
  if (hi <= lo) g = fadeIn ? (x >= hi ? 1 : 0) : (x <= lo ? 1 : 0);
  else {
    const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
    g = fadeIn ? t : 1 - t;
  }
  return power ? Math.sqrt(g) : g;
}

/** The region's crossfade gain for a key and velocity (1 when it declares none). */
export function crossfadeGain(r: SfzRegion, key: number, vel: number): number {
  return xfade(vel, r.xfinVel, true, r.xfVelPower) * xfade(vel, r.xfoutVel, false, r.xfVelPower)
    * xfade(key, r.xfinKey, true, r.xfKeyPower) * xfade(key, r.xfoutKey, false, r.xfKeyPower);
}

/**
 * A stand-in for `lorand`/`hirand` that does not consume an Rng: the n-th note
 * of a track always draws the same value.
 */
function noteRand(i: number): number {
  let x = (i + 1) * 0x9e3779b1;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

class SfzVoice {
  private pos: number;
  private readonly rate: number;
  private readonly end: number;
  private readonly env: Adsr;
  private readonly gl: number;
  private readonly gr: number;
  /** one-shot damping: per-sample multiplier and current level, when the patch sets `release` */
  private readonly dampK: number;
  private damp = 1;
  private readonly freeRunning: boolean;
  private done_ = false;
  released = false;

  constructor(
    readonly region: SfzRegion,
    private src: StereoBuffer,
    readonly note: ScheduledNote,
    sr: number,
    gain: number,
    patch: SfzPatch,
    /** play one-shot regions as held notes (a kit lane with `oneShot: false`) */
    holdOneShots: boolean,
  ) {
    const semis = (note.midi - region.keycenter) * region.keytrack + (region.tune + (patch.tune ?? 0)) / 100;
    this.rate = Math.pow(2, semis / 12) * (src.sampleRate / sr);
    this.pos = Math.min(region.offset, src.length - 1);
    this.end = Math.min(src.length, region.end !== undefined ? region.end + 1 : src.length);

    const vel = clamp(note.velocity, 1 / 127, 1);
    const velGain = 1 - region.veltrack + region.veltrack * vel * vel;
    const key = Math.round(note.midi);
    const xf = crossfadeGain(region, key, clamp(Math.round(note.velocity * 127), 1, 127));
    const amp = gain * dbToLin(region.volume) * velGain * xf * (note.gain ?? 1);
    // Balance, not a pan law: the samples are already stereo recordings.
    this.gl = amp * Math.min(1, 1 - region.pan);
    this.gr = amp * Math.min(1, 1 + region.pan);

    this.freeRunning = region.oneShot && !holdOneShots;
    // A one-shot ignores note-off, so `release` is the time it takes to damp
    // the ringing sample from the moment it is struck.
    this.dampK = this.freeRunning && patch.release !== undefined
      ? Math.exp(-5 / (Math.max(0.005, patch.release) * sr))
      : 1;

    this.env = new Adsr(
      patch.attack ?? region.attack,
      Math.max(region.decay, 0.001),
      region.sustain,
      patch.release ?? region.release,
      sr, 1, true, region.hold,
    );
  }

  get done(): boolean { return this.done_ || this.env.done || this.damp < 1e-5; }

  release(): void {
    if (this.freeRunning || this.released) return;
    this.env.release();
    this.released = true;
  }

  /** a fast fade for `off_by` choking (about 6 ms), whatever kind of region this is */
  choke(sr: number): void {
    if (this.choked) return;
    this.choked = true;
    this.chokeK = Math.exp(-5 / (0.006 * sr));
  }
  private choked = false;
  private chokeK = 1;
  private chokeLevel = 1;

  /** Four-point Hermite: linear interpolation dulls a sample shifted a tone down. */
  private at(ch: Float32Array, i: number, f: number): number {
    const n = this.end;
    const y0 = ch[i > 0 ? i - 1 : 0];
    const y1 = ch[i];
    const y2 = i + 1 < n ? ch[i + 1] : 0;
    const y3 = i + 2 < n ? ch[i + 2] : 0;
    const c1 = 0.5 * (y2 - y0);
    const c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3;
    const c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
    return ((c3 * f + c2) * f + c1) * f + y1;
  }

  tick(out: [number, number]): void {
    if (this.done_) return;
    const i = Math.floor(this.pos);
    const f = this.pos - i;
    let e = this.env.tick() * this.damp;
    this.damp *= this.dampK;
    if (this.choked) {
      e *= this.chokeLevel;
      this.chokeLevel *= this.chokeK;
      if (this.chokeLevel < 1e-4) this.done_ = true;
    }
    out[0] += this.at(this.src.left, i, f) * e * this.gl;
    out[1] += this.at(this.src.right, i, f) * e * this.gr;

    this.pos += this.rate;
    const loop = this.region.loop;
    if (loop && loop.end > loop.start && this.pos > loop.end && !(loop.sustainOnly && this.released)) {
      this.pos -= loop.end - loop.start;
    } else if (this.pos >= this.end - 1) {
      this.done_ = true;
    }
  }
}

export interface SfzRenderOptions {
  /** play one-shot regions as held notes that release at note-off */
  holdOneShots?: boolean;
}

export function renderSfz(
  patch: SfzPatch,
  notes: ScheduledNote[],
  totalSamples: number,
  sampleRate: number,
  projectRoot: string,
  warnings: string[],
  opts: SfzRenderOptions = {},
): StereoBuffer {
  const out = makeBuffer(totalSamples, sampleRate);
  if (!notes.length) return out;

  let inst: SfzInstrument;
  try {
    inst = loadSfz(patch.sfz, projectRoot);
  } catch (e) {
    warnings.push(`sfz instrument "${patch.name ?? patch.sfz}": ${(e as Error).message}; rendered as silence`);
    return out;
  }
  if (inst.ignored.length) {
    warnings.push(`sfz instrument "${patch.name ?? patch.sfz}": ignored ${inst.ignored.join(", ")}`);
  }

  const gain = dbToLin(patch.gain ?? 0);
  const maxVoices = patch.voices ?? 48;
  const seqCounters = new Int32Array(inst.regions.length);
  const missing = new Set<string>();
  const unmapped = new Set<number>();

  const order = notes.map((_, i) => i).sort((a, b) => notes[a].start - notes[b].start || a - b);
  let next = 0;
  const active: SfzVoice[] = [];
  const acc: [number, number] = [0, 0];
  let pass = notes[order[0]]?.pass;

  for (let i = 0; i < totalSamples; i++) {
    while (next < order.length && notes[order[next]].start <= i) {
      const idx = order[next++];
      const n = notes[idx];
      // every pass of a loop deals its round robins afresh, so the passes match
      if (n.pass !== pass) { seqCounters.fill(0); pass = n.pass; }
      const key = Math.round(n.midi);
      const vel = clamp(Math.round(n.velocity * 127), 1, 127);
      const rand = noteRand(n.deal ?? idx);
      let hit = false;
      inst.regions.forEach((r, ri) => {
        if (key < r.lokey || key > r.hikey || vel < r.lovel || vel > r.hivel) return;
        if (rand < r.lorand || rand >= r.hirand) return;
        // Every region keeps its own round-robin counter, advanced each time it
        // is eligible — the way sfizz and the format's reference players do it.
        const turn = seqCounters[ri]++ % r.seqLength;
        if (turn !== r.seqPosition - 1) return;
        let src: StereoBuffer;
        try {
          src = loadSample(r.sample, projectRoot);
        } catch {
          missing.add(r.sample);
          return;
        }
        hit = true;
        if (r.group !== 0) {
          for (const v of active) if (v.region.offBy === r.group && v.note !== n) v.choke(sampleRate);
        }
        if (active.length >= maxVoices) {
          let victim = active.findIndex((v) => v.released);
          if (victim < 0) victim = 0;
          active.splice(victim, 1);
        }
        active.push(new SfzVoice(r, src, n, sampleRate, gain, patch, !!opts.holdOneShots));
      });
      if (!hit) unmapped.add(key);
    }

    acc[0] = 0; acc[1] = 0;
    for (let v = active.length - 1; v >= 0; v--) {
      const voice = active[v];
      if (!voice.released && i >= voice.note.end) voice.release();
      voice.tick(acc);
      if (voice.done) active.splice(v, 1);
    }
    out.left[i] = acc[0];
    out.right[i] = acc[1];
  }

  const label = patch.name ?? patch.sfz;
  if (missing.size) {
    warnings.push(`sfz instrument "${label}": ${missing.size} sample file(s) missing, those notes are silent ` +
      `(first: ${[...missing][0]})`);
  }
  if (unmapped.size) {
    const keys = [...unmapped].sort((a, b) => a - b);
    warnings.push(`sfz instrument "${label}": no region for key(s) ${keys.join(", ")} — outside the instrument's range`);
  }
  return out;
}
