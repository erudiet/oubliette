/**
 * Validation of themes and packs, with messages aimed at an agent author.
 * Errors stop a render or export; warnings are worth reading.
 */

import { PresetLibrary } from "../presets/library.js";
import { parsePath } from "../presets/controls.js";
import { splitSource } from "../render/automation.js";
import { makeTokenResolver, parseStepToken, splitSteps } from "../render/schedule.js";
import type {
  AutomationLane, FxSpec, KitPatch, Pack, Part, Patch, PresetFile, SynthPatch, Theme, Track,
} from "../types/index.js";
import { noteToMidi, parseChord } from "../util/theory.js";
import { DEFAULT_SAMPLE_RATE, beatsPerBar, phraseBars, stateLayer } from "./theme.js";
import {
  AUTO_TARGETS, PATCH_KNOBS, validateFxChain, validateReverb, validateSynth, validateTuning, type ValidationIssue,
} from "./validate-patch.js";

export type { ValidationIssue };

const LEAVE = ["now", "beat", "bar", "phrase", "loop"];
const LAYER_AT = ["now", "beat", "bar", "phrase"];
const NAME = /^[a-z0-9][a-z0-9_-]*$/;

/** Exact tempos near `bpm` at which a beat is a whole number of samples. */
function exactTempos(bpm: number, sampleRate: number): number[] {
  const out: number[] = [];
  for (let d = 0; d <= 12 && out.length < 4; d += 0.5) {
    for (const b of [bpm - d, bpm + d]) {
      if (b <= 0 || out.includes(b)) continue;
      const spb = (sampleRate * 60) / b;
      if (Math.abs(spb - Math.round(spb)) < 1e-9) out.push(b);
    }
  }
  return out.sort((a, b) => a - b);
}

/** A lane's value at a beat: points held before the first and after the last. */
function laneValueAt(lane: AutomationLane, beat: number): number | undefined {
  const pts = [...lane.points].sort((a, b) => (a.at as number) - (b.at as number));
  if (!pts.length) return undefined;
  if (beat <= (pts[0].at as number)) return pts[0].v;
  const last = pts[pts.length - 1];
  if (beat >= (last.at as number)) return last.v;
  return undefined;
}

interface Ctx {
  theme: Theme;
  presets?: PresetLibrary;
  issues: ValidationIssue[];
  err: (p: string, m: string) => void;
  warn: (p: string, m: string) => void;
  patches: Map<string, Patch>;
  /** the preset file behind each track, for ranges */
  files: Map<string, PresetFile>;
}

function fxOf(patch: Patch | undefined): FxSpec[] {
  return patch && "fx" in patch && Array.isArray(patch.fx) ? patch.fx : [];
}

function validateTrack(c: Ctx, t: Track, i: number, ids: Set<string>): void {
  const base = `tracks[${i}]`;
  const { err, warn } = c;
  if (!t.id) err(`${base}.id`, "required");
  else if (ids.has(t.id)) err(`${base}.id`, `duplicate track id "${t.id}"`);
  else ids.add(t.id);

  if (!t.instrument) {
    err(`${base}.instrument`, 'required: a preset reference ("preset:name") or an inline patch');
    return;
  }
  if (typeof t.instrument === "string" && !t.instrument.startsWith("preset:")) {
    err(`${base}.instrument`, `string instruments must be "preset:<name>", got "${t.instrument}"`);
    return;
  }
  if (c.presets) {
    const warnings: string[] = [];
    try {
      const patch = c.presets.resolve(t.instrument, { controls: t.controls, warnings });
      c.patches.set(t.id, patch);
      if (typeof t.instrument === "string") {
        const name = t.instrument.slice("preset:".length).trim();
        c.files.set(t.id, c.presets.file(name));
      }
      for (const w of warnings) warn(`${base}.controls`, w);
      const blocker = c.presets.blocker(patch);
      if (blocker) warn(`${base}.instrument`, blocker);
    } catch (e) {
      err(typeof t.instrument === "string" && /control/.test((e as Error).message) ? `${base}.controls` : `${base}.instrument`,
        (e as Error).message);
    }
  }
  const patch = c.patches.get(t.id);
  if (patch && (patch.kind === undefined || patch.kind === "synth")) validateSynth(patch as SynthPatch, `${base}.instrument`, warn, err);
  if (patch?.kind === "kit") {
    for (const [lane, v] of Object.entries((patch as KitPatch).voices ?? {})) {
      if (v.note !== undefined) {
        try { noteToMidi(v.note); } catch { err(`${base}.instrument.voices.${lane}.note`, `bad note "${v.note}"`); }
      }
    }
  }
  validateTuning(t.tuning, `${base}.tuning`, err);
  validateFxChain(t.fx, `${base}.fx`, warn, err);
  if (t.pan !== undefined && (t.pan < -1 || t.pan > 1)) err(`${base}.pan`, "must be between -1 and 1");
  if (t.gain !== undefined && t.gain > 12) warn(`${base}.gain`, `${t.gain} dB is very hot`);
  if (t.reverbSend !== undefined && isFinite(t.reverbSend) && !c.theme.reverb) {
    warn(`${base}.reverbSend`, "set, but the theme has no `reverb`, so nothing is sent");
  }
  for (const bus of Object.keys(t.sends ?? {})) {
    if (!c.theme.reverbs?.[bus]) {
      err(`${base}.sends.${bus}`, `no bus "${bus}" in reverbs. Declared: ${Object.keys(c.theme.reverbs ?? {}).join(", ") || "(none)"}`);
    }
  }
  if (t.duck) {
    const sources = Array.isArray(t.duck.from) ? t.duck.from : [t.duck.from];
    for (const src of sources) {
      if (/^\d+\/\d+[.t]?$/.test(src)) continue;
      const [id] = splitSource(src);
      if (id === t.id) warn(`${base}.duck.from`, "a track ducking itself is almost never what you want");
      else if (!c.theme.tracks.some((x) => x.id === id)) {
        err(`${base}.duck.from`, `"${src}" is not a track id, and not a sync value like "1/4"`);
      }
    }
    if (t.duck.depth !== undefined && (t.duck.depth < 0 || t.duck.depth > 1)) err(`${base}.duck.depth`, "must be between 0 and 1");
  }
  // modulation that cannot be made to close a loop
  [...fxOf(patch), ...(t.fx ?? [])].forEach((f) => {
    if (f.type === "resonator" && (f.drift ?? 0) > 0) {
      warn(`${base}.fx`, "a resonator's drift is a random walk that does not repeat, so a looping state may tick at its seam; drift 0 loops cleanly");
    }
  });
}

function validateLanes(c: Ctx, lanes: AutomationLane[], track: Track, path: string, beats: number, loop: boolean): void {
  const { err, warn } = c;
  const patch = c.patches.get(track.id);
  lanes.forEach((lane, j) => {
    const lb = `${path}[${j}]`;
    if (!AUTO_TARGETS.has(lane.target) && !lane.target.startsWith("send:")) {
      err(`${lb}.target`, `unknown target "${lane.target}". Known: ${[...AUTO_TARGETS].join(", ")}, send:<bus>`);
    }
    if (lane.target.startsWith("send:") && !c.theme.reverbs?.[lane.target.slice(5)]) {
      err(`${lb}.target`, `no bus "${lane.target.slice(5)}" in reverbs`);
    }
    if (!lane.points?.length) { err(`${lb}.points`, "a lane needs at least one point"); return; }
    for (const p of lane.points) {
      if (typeof p.at !== "number" || !Number.isFinite(p.at)) err(`${lb}.points`, `"at" is beats from the start, a number; got ${JSON.stringify(p.at)}`);
      else if (p.at < 0 || p.at > beats) warn(`${lb}.points`, `point at beat ${p.at} is outside 0..${beats}`);
    }
    if (loop) {
      const a = laneValueAt(lane, 0), b = laneValueAt(lane, beats);
      if (a !== undefined && b !== undefined && Math.abs(a - b) > 1e-9) {
        err(`${lb}`, `a looping state's lane must end where it began (${a} at beat 0, ${b} at beat ${beats}); otherwise the loop jumps at its seam`);
      }
    }
    if ((lane.target === "feedback" || lane.target === "delayMix") && !track.fx?.some((f) => f.type === "delay")) {
      warn(`${lb}.target`, `"${lane.target}" drives a delay in track.fx, and this track has none`);
    }
    for (const [target, type] of [["vowel", "formant"], ["shift", "freqShift"], ["rotor", "rotary"]] as const) {
      if (lane.target === target && ![...fxOf(patch), ...(track.fx ?? [])].some((f) => f.type === type)) {
        warn(`${lb}.target`, `"${target}" drives a ${type} insert, and neither this track nor its instrument has one`);
      }
    }
    if (lane.target === "rotor" && loop) {
      warn(`${lb}.target`, "a rotary speed change carries the rotors' inertia across the seam; a looping state may not close cleanly");
    }
    if ((lane.target === "pitch" || lane.target === "filter" || PATCH_KNOBS[lane.target]) && patch && (patch.kind ?? "synth") !== "synth") {
      warn(`${lb}.target`, `a ${lane.target} lane reaches inside a synth patch; this is a ${patch.kind} track, so the lane does nothing`);
    }
    if (lane.target === "cutoff" && lane.points.some((p) => p.v <= 0)) err(`${lb}.points`, "cutoff automation needs positive Hz values");
  });
}

function validatePart(c: Ctx, p: Part, pb: string, track: Track, beats: number, beatsPerBarN: number): void {
  const { err, warn } = c;
  const patch = c.patches.get(track.id);
  const resolveToken = makeTokenResolver(patch);
  const laneNames = patch?.kind === "kit" ? Object.keys(patch.voices ?? {}) : [];
  if (!p.notes && !p.seq && !p.arp) err(pb, "a part needs one of: notes, seq, arp");
  if ((p as { section?: string }).section !== undefined) {
    err(`${pb}.section`, "parts belong to the state or cue they are written in; there are no sections. Use `at` (bars) to place one");
  }
  if (p.at !== undefined && (p.at < 0 || p.at * beatsPerBarN >= beats)) err(`${pb}.at`, `bar ${p.at} is outside this ${beats / beatsPerBarN}-bar span`);
  if (p.fill && p.repeat !== undefined) warn(`${pb}.repeat`, "ignored: `fill` already runs the part to the end");
  const range = rangeOf(c.files.get(track.id));
  const checkPitch = (m: number, label: string) => {
    if (!range) return;
    const t = m + (track.transpose ?? 0) + (p.transpose ?? 0);
    if (t < range[0] || t > range[1]) {
      warn(pb, `${label} is outside the preset's range (${range[2]}): the note is silent or strained`);
    }
  };
  for (const n of p.notes ?? []) {
    if (typeof n.p === "string" && resolveToken(n.p)) { /* a kit lane */ }
    else {
      try { checkPitch(noteToMidi(n.p), String(n.p)); } catch {
        err(pb, laneNames.length ? `"${n.p}" is not a lane of this kit. Lanes: ${laneNames.join(", ")}` : `bad pitch "${n.p}"`);
      }
    }
    if (!(n.d > 0)) err(pb, `note at beat ${n.t} has non-positive duration`);
    if (n.t + (p.at ?? 0) * beatsPerBarN >= beats && !p.fill) warn(pb, `note at beat ${n.t} starts after the end`);
  }
  if (p.arp) {
    try {
      const chord = typeof p.arp.chord === "string" ? parseChord(p.arp.chord) : p.arp.chord.map((x) => noteToMidi(x));
      for (const m of chord) checkPitch(m, `arp note ${m}`);
    } catch (e) { err(`${pb}.arp.chord`, (e as Error).message); }
  }
  if (p.seq) {
    if (!p.seq.steps && !p.seq.euclid) err(`${pb}.seq`, "needs `steps` or `euclid`");
    if (p.seq.euclid && p.seq.euclid.pulses > p.seq.euclid.steps) err(`${pb}.seq.euclid`, "more pulses than steps");
    for (const tok of p.seq.steps ? splitSteps(p.seq.steps) : []) {
      if (tok === "." || tok === "~") continue;
      for (const { name } of parseStepToken(tok).atoms) {
        if (resolveToken(name)) continue;
        try { checkPitch(noteToMidi(name), name); } catch {
          err(`${pb}.seq.steps`, laneNames.length
            ? `"${name}" is not a lane of this kit. Lanes: ${laneNames.join(", ")}`
            : `bad step token "${name}" in "${tok}"`);
        }
      }
    }
    if (p.seq.shuffle !== undefined && (p.seq.shuffle < 0 || p.seq.shuffle >= 1)) err(`${pb}.seq.shuffle`, "a fraction of a step, 0..1");
  }
  if (p.syllables !== undefined && !/^[uoaeiUOAEI\-\s]*[uoaeiUOAEI][uoaeiUOAEI\-\s]*$/.test(String(p.syllables))) {
    err(`${pb}.syllables`, `one vowel per note (u o a e i) and - to hold; got "${p.syllables}"`);
  }
}

function rangeOf(file: PresetFile | undefined): [number, number, string] | undefined {
  if (!file?.range) return undefined;
  try {
    return [noteToMidi(file.range[0]), noteToMidi(file.range[1]), `${file.range[0]}..${file.range[1]}`];
  } catch { return undefined; }
}

export interface ValidateOptions {
  sampleRate?: number;
}

export function validateTheme(input: unknown, presets?: PresetLibrary, opts: ValidateOptions = {}): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const err = (path: string, message: string) => issues.push({ level: "error", path, message });
  const warn = (path: string, message: string) => issues.push({ level: "warning", path, message });
  if (!input || typeof input !== "object") { err("", "a theme is a JSON object"); return issues; }
  const theme = input as Theme;
  const c: Ctx = { theme, presets, issues, err, warn, patches: new Map(), files: new Map() };
  const sampleRate = opts.sampleRate ?? DEFAULT_SAMPLE_RATE;

  if (!theme.name) err("name", "required: a file-safe name (lowercase, digits, - and _)");
  else if (!NAME.test(theme.name)) err("name", `"${theme.name}" must be lowercase letters, digits, - and _`);
  if (!(theme.bpm > 0)) err("bpm", "required, a positive number");
  else {
    const spb = (sampleRate * 60) / theme.bpm;
    if (Math.abs(spb - Math.round(spb)) > 1e-9) {
      warn("bpm", `at ${sampleRate} Hz a beat is ${spb.toFixed(3)} samples, not a whole number, so beat positions round ` +
        `to the nearest sample. Exact tempos nearby: ${exactTempos(theme.bpm, sampleRate).join(", ")}`);
    }
  }
  if (!theme.key) err("key", "required: the tonic every state shares, e.g. \"D\"");
  else { try { noteToMidi(theme.key + "3"); } catch { err("key", `"${theme.key}" is not a note name`); } }
  const ts = theme.timeSignature;
  if (ts !== undefined && (!Array.isArray(ts) || ts.length !== 2 || !(ts[0] > 0) || ![1, 2, 4, 8, 16].includes(ts[1]))) {
    err("timeSignature", "[beats, unit], e.g. [4, 4] or [6, 8]");
  }
  const pb = phraseBars(theme);
  if (!Number.isInteger(pb) || pb < 1) err("phraseBars", "a whole number of bars, 1 or more");
  if (theme.tail !== undefined && !(theme.tail >= 0)) err("tail", "seconds of ring, 0 or more");
  validateTuning(theme.tuning, "tuning", err);
  validateReverb(theme.reverb, "reverb", warn);
  for (const [k, r] of Object.entries(theme.reverbs ?? {})) validateReverb(r, `reverbs.${k}`, warn);
  if ((theme as { master?: unknown }).master !== undefined) {
    err("master", "a theme has no master chain: stems are summed by the game, so the reverb lives in `reverb`/`reverbs` and loudness is set by the pack");
  }

  const ids = new Set<string>();
  if (!Array.isArray(theme.tracks) || !theme.tracks.length) err("tracks", "a theme needs at least one track");
  (theme.tracks ?? []).forEach((t, i) => validateTrack(c, t, i, ids));
  const trackById = new Map((theme.tracks ?? []).map((t) => [t.id, t] as const));

  // layers
  const layerOf = new Map<string, string>();
  for (const [ln, layer] of Object.entries(theme.layers ?? {})) {
    if (!NAME.test(ln)) err(`layers.${ln}`, "layer names are lowercase letters, digits, - and _ (they become file names)");
    if (!Array.isArray(layer.tracks) || !layer.tracks.length) err(`layers.${ln}.tracks`, "a layer lists at least one track id");
    for (const id of layer.tracks ?? []) {
      if (!trackById.has(id)) err(`layers.${ln}.tracks`, `no track "${id}"`);
      else if (layerOf.has(id)) err(`layers.${ln}.tracks`, `track "${id}" is already in layer "${layerOf.get(id)}"; a track belongs to one layer`);
      else layerOf.set(id, ln);
    }
  }

  // states
  const bpb = beatsPerBar(theme);
  const states = Object.entries(theme.states ?? {});
  if (!states.length) err("states", "a theme needs at least one state");
  const stateNames = new Set(states.map(([n]) => n));
  const cueNames = new Set(Object.keys(theme.cues ?? {}));
  for (const [sn, s] of states) {
    const base = `states.${sn}`;
    if (!NAME.test(sn)) err(base, "state names are lowercase letters, digits, - and _ (they become file names)");
    if (!Number.isInteger(s.bars) || s.bars < 1) { err(`${base}.bars`, "a whole number of bars, 1 or more"); continue; }
    if (s.bars % pb !== 0) {
      err(`${base}.bars`, `${s.bars} bars is not a whole number of ${pb}-bar phrases; transitions on "phrase" would not line up`);
    }
    const loop = s.loop !== false;
    if (!loop) {
      if (!s.next) err(`${base}.next`, 'a one-shot state (loop: false) needs `next`: the state it hands over to, or "*" for whatever the game wants');
      else if (s.next !== "*" && !stateNames.has(s.next)) err(`${base}.next`, `no state "${s.next}"`);
      else if (s.next === sn) err(`${base}.next`, "a one-shot cannot hand over to itself; make it a loop");
    } else if (s.next) warn(`${base}.next`, "ignored: only a one-shot state (loop: false) hands over");
    const beats = s.bars * bpb;
    const parts = Object.entries(s.parts ?? {});
    if (!parts.length) warn(`${base}.parts`, "no parts: the state is silent");
    for (const [id, list] of parts) {
      const track = trackById.get(id);
      if (!track) { err(`${base}.parts.${id}`, `no track "${id}"`); continue; }
      if (!layerOf.has(id)) err(`${base}.parts.${id}`, `track "${id}" plays in a state but is in no layer; add it to one of: ${Object.keys(theme.layers ?? {}).join(", ") || "(no layers yet)"}`);
      if (!Array.isArray(list)) { err(`${base}.parts.${id}`, "a list of parts"); continue; }
      list.forEach((p, j) => validatePart(c, p, `${base}.parts.${id}[${j}]`, track, beats, bpb));
    }
    for (const [id, lanes] of Object.entries(s.automation ?? {})) {
      const track = trackById.get(id);
      if (!track) { err(`${base}.automation.${id}`, `no track "${id}"`); continue; }
      validateLanes(c, lanes, track, `${base}.automation.${id}`, beats, loop);
    }
    const used = new Set(parts.map(([id]) => layerOf.get(id)).filter((x): x is string => !!x));
    for (const [ln, l] of Object.entries(s.layers ?? {})) {
      const lb = `${base}.layers.${ln}`;
      if (!theme.layers?.[ln]) { err(lb, `no layer "${ln}"`); continue; }
      if (!used.has(ln)) warn(lb, `layer "${ln}" has no parts in this state, so this entry does nothing`);
      const r = l.intensity;
      if (r !== undefined && (!Array.isArray(r) || r.length !== 2 || !(r[0] >= 0 && r[1] <= 1 && r[0] <= r[1]))) {
        err(`${lb}.intensity`, "[low, high] with 0 <= low <= high <= 1");
      }
      for (const k of ["fadeIn", "fadeOut"] as const) if (l[k] !== undefined && !(l[k]! >= 0)) err(`${lb}.${k}`, "beats, 0 or more");
      if (l.at !== undefined && !LAYER_AT.includes(l.at)) err(`${lb}.at`, `one of ${LAYER_AT.join(", ")}`);
      if ((l.at ?? "now") === "now" && l.fadeIn === 0 && (l.intensity ?? [0, 1])[0] > 0) {
        warn(`${lb}.fadeIn`, `fadeIn 0 with at "now" enters mid-bar wherever intensity crosses; give it an "at" boundary (bar or beat) or a fade`);
      }
      for (const k of ["enterCue", "exitCue"] as const) {
        const cn = l[k];
        if (cn === undefined) continue;
        if (typeof cn !== "string" || !cueNames.has(cn)) err(`${lb}.${k}`, `no cue "${cn}"`);
        else if (theme.cues![cn].kind !== "stinger") err(`${lb}.${k}`, `cue "${cn}" is a ${theme.cues![cn].kind}, not a stinger; a layer cue lands on the switch like a transition's stinger`);
      }
    }
    if (used.size) {
      for (const x of [0, 0.5, 1]) {
        if (![...used].some((ln) => { const r = stateLayer(s, ln).intensity; return x >= r[0] && x <= r[1]; })) {
          warn(`${base}.layers`, `at intensity ${x} no layer of this state sounds`);
        }
      }
    }
    if (s.loudness !== undefined && !(Math.abs(s.loudness) <= 12)) warn(`${base}.loudness`, "an offset in LU from the pack target; more than 12 is extreme");
    const d = s.director;
    if (d) {
      const db = `${base}.director`;
      for (const k of ["priority", "minBars", "linger", "enterDelay"] as const) {
        if (d[k] === undefined) continue;
        if (typeof d[k] !== "number" || !Number.isFinite(d[k])) err(`${db}.${k}`, "a number");
        else if (k === "priority" && !Number.isInteger(d[k])) err(`${db}.${k}`, "a whole number");
        else if (k !== "priority" && d[k]! < 0) err(`${db}.${k}`, "0 or more");
      }
      if (d.fallTo !== undefined) {
        if (!stateNames.has(d.fallTo)) err(`${db}.fallTo`, `no state "${d.fallTo}"`);
        else if (d.fallTo === sn) err(`${db}.fallTo`, "a state cannot fall to itself");
        else if ((theme.states[d.fallTo].director?.priority ?? 0) >= (d.priority ?? 0)) {
          warn(`${db}.fallTo`, `"${d.fallTo}" is not below "${sn}" in priority, so a fall never stops there`);
        }
        else if (theme.states[d.fallTo].loop === false) warn(`${db}.fallTo`, `"${d.fallTo}" is a one-shot; a staged fall should rest on a loop`);
      }
      const renamed: Record<string, string> = {
        fallback: "fallTo", lingerSeconds: "linger", lingerBars: "linger (seconds)", minTime: "minBars", minSeconds: "minBars", delay: "enterDelay",
      };
      for (const [k, v] of Object.entries(renamed)) {
        if (k in d) warn(`${db}.${k}`, `not a field the director reads (it is passed through untouched); did you mean ${v}?`);
      }
    }
    const pr = d?.priority ?? 0;
    if (loop && !(d?.linger) && Object.entries(theme.states ?? {}).some(([n, o]) => n !== sn && (o.director?.priority ?? 0) < pr)) {
      warn(`${base}.director.linger`, `"${sn}" sits above other states but has no linger, so it falls the moment the game stops asking for it; flickering game state will make the music thrash (see docs director)`);
    }
  }

  // cues
  for (const [cn, cue] of Object.entries(theme.cues ?? {})) {
    const base = `cues.${cn}`;
    if (!NAME.test(cn)) err(base, "cue names are lowercase letters, digits, - and _");
    if (stateNames.has(cn)) err(base, `"${cn}" is also a state name`);
    if (cue.kind !== "bridge" && cue.kind !== "stinger") err(`${base}.kind`, '"bridge" or "stinger"');
    if (!(cue.bars > 0)) { err(`${base}.bars`, "a positive number of bars"); continue; }
    if (cue.cooldown !== undefined && !(typeof cue.cooldown === "number" && cue.cooldown >= 0)) err(`${base}.cooldown`, "seconds, 0 or more");
    const beats = cue.bars * bpb;
    if (cue.landing !== undefined && !(cue.landing >= 0 && cue.landing <= beats)) {
      err(`${base}.landing`, `beats from the cue's start to its landing, 0..${beats}`);
    }
    for (const [id, list] of Object.entries(cue.parts ?? {})) {
      const track = trackById.get(id);
      if (!track) { err(`${base}.parts.${id}`, `no track "${id}"`); continue; }
      (list ?? []).forEach((p, j) => validatePart(c, p, `${base}.parts.${id}[${j}]`, track, beats, bpb));
    }
    for (const [id, lanes] of Object.entries(cue.automation ?? {})) {
      const track = trackById.get(id);
      if (track) validateLanes(c, lanes, track, `${base}.automation.${id}`, beats, false);
      else err(`${base}.automation.${id}`, `no track "${id}"`);
    }
    if (!Object.keys(cue.parts ?? {}).length) warn(`${base}.parts`, "no parts: the cue is silent");
  }

  // transitions
  const refState = (x: string | string[], path: string) => {
    for (const n of Array.isArray(x) ? x : [x]) {
      if (n !== "*" && !stateNames.has(n)) err(path, `no state "${n}"`);
    }
  };
  (theme.transitions ?? []).forEach((r, i) => {
    const base = `transitions[${i}]`;
    if (r.from === undefined) err(`${base}.from`, 'required: a state, a list, or "*"'); else refState(r.from, `${base}.from`);
    if (r.to === undefined) err(`${base}.to`, 'required: a state, a list, or "*"'); else refState(r.to, `${base}.to`);
    if (r.leave !== undefined && !LEAVE.includes(r.leave)) err(`${base}.leave`, `one of ${LEAVE.join(", ")}`);
    if (r.enter !== undefined && r.enter !== "start" && r.enter !== "sync") err(`${base}.enter`, '"start" or "sync"');
    for (const k of ["fadeOut", "fadeIn"] as const) if (r[k] !== undefined && !(r[k]! >= 0)) err(`${base}.${k}`, "beats, 0 or more");
    if (r.bridge !== undefined) {
      if (!cueNames.has(r.bridge)) err(`${base}.bridge`, `no cue "${r.bridge}"`);
      else if (theme.cues![r.bridge].kind !== "bridge") err(`${base}.bridge`, `cue "${r.bridge}" is a ${theme.cues![r.bridge].kind}, not a bridge`);
    }
    if (r.bridgeMode !== undefined && r.bridgeMode !== "between" && r.bridgeMode !== "overlay") err(`${base}.bridgeMode`, '"between" or "overlay"');
    if (r.bridgeMode !== undefined && r.bridge === undefined) warn(`${base}.bridgeMode`, "ignored without a bridge");
    if (r.stinger !== undefined) {
      if (!cueNames.has(r.stinger)) err(`${base}.stinger`, `no cue "${r.stinger}"`);
      else if (theme.cues![r.stinger].kind !== "stinger") err(`${base}.stinger`, `cue "${r.stinger}" is a ${theme.cues![r.stinger].kind}, not a stinger`);
    }
    const names = (x: string | string[]) => (Array.isArray(x) ? x : [x]);
    const fromStates = r.from === undefined ? [] : names(r.from).includes("*") ? [...stateNames] : names(r.from);
    if (r.fadeOut === 0 && r.leave === "now") {
      warn(`${base}.fadeOut`, "0 with leave \"now\" cuts the source off the grid; leave on a beat, bar or phrase to let it ring out");
    }
    if (r.fadeOut === 0 && r.leave === "beat" && fromStates.some((n) => theme.states[n]?.loop !== false && (theme.states[n]?.bars ?? 0) > 8)) {
      warn(`${base}.leave`, "ring-outs on every beat of a long loop are slow to render and large on disk; leave on \"bar\" unless the move must be that quick");
    }
    if (r.leave === "loop" && fromStates.some((n) => theme.states[n]?.loop === false)) {
      warn(`${base}.leave`, "\"loop\" on a one-shot source means the end of its body");
    }
  });
  if (theme.director?.start !== undefined && !stateNames.has(theme.director.start)) err("director.start", `no state "${theme.director.start}"`);
  for (const k of ["intensityRise", "intensityFall", "stingerCooldown", "hysteresis"] as const) {
    const v = theme.director?.[k];
    if (v !== undefined && !(typeof v === "number" && v >= 0)) err(`director.${k}`, "a number, 0 or more");
  }
  for (const k of ["intensityRise", "intensityFall"] as const) {
    if (theme.director?.[k] === 0) err(`director.${k}`, "0 would freeze intensity; use a large value for an instant change");
  }
  const start = theme.director?.start ?? Object.keys(theme.states ?? {})[0];
  if (start && theme.states?.[start]?.loop === false) warn("director.start", "the theme starts on a one-shot");
  for (const [sn, st] of Object.entries(theme.states ?? {})) {
    if (st.loop === false && st.next === "*" && start === sn) err(`states.${sn}.next`, `"*" falls back to the start state, which is "${sn}" itself`);
  }

  // scenarios
  const cueKind = (n: string) => theme.cues?.[n]?.kind;
  (theme.scenarios ?? []).forEach((sc, i) => {
    const base = `scenarios[${i}]`;
    if (!sc.name || !NAME.test(sc.name)) err(`${base}.name`, "lowercase letters, digits, - and _ (it names the WAV)");
    if (!(sc.duration > 0)) err(`${base}.duration`, "seconds, more than 0");
    if (sc.start !== undefined && !stateNames.has(sc.start)) err(`${base}.start`, `no state "${sc.start}"`);
    if (!Array.isArray(sc.events)) { err(`${base}.events`, "a list of events"); return; }
    sc.events.forEach((e, j) => {
      const eb = `${base}.events[${j}]`;
      if (!(typeof e.at === "number" && e.at >= 0)) err(`${eb}.at`, "seconds from the start, 0 or more");
      else if (sc.duration > 0 && e.at > sc.duration) warn(`${eb}.at`, "after the scenario ends");
      if (e.request === undefined && e.intensity === undefined && e.fire === undefined) err(eb, "an event needs request, intensity or fire");
      if (e.request !== undefined && !stateNames.has(e.request)) err(`${eb}.request`, `no state "${e.request}"`);
      if (e.intensity !== undefined && !(e.intensity >= 0 && e.intensity <= 1)) err(`${eb}.intensity`, "0..1");
      if (e.fire !== undefined && cueKind(e.fire) !== "stinger") err(`${eb}.fire`, `"${e.fire}" is not a stinger of this theme`);
    });
  });
  return issues;
}

export function validatePack(input: unknown, loadTheme: (rel: string) => unknown, presets?: PresetLibrary): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const err = (path: string, message: string) => issues.push({ level: "error", path, message });
  if (!input || typeof input !== "object") { err("", "a pack is a JSON object"); return issues; }
  const pack = input as Pack;
  if (!pack.name || !NAME.test(pack.name)) err("name", "required: lowercase letters, digits, - and _");
  if (!pack.title) err("title", "required");
  if (!Array.isArray(pack.themes) || !pack.themes.length) err("themes", "a list of theme files, relative to the pack file");
  const sr = pack.sampleRate ?? DEFAULT_SAMPLE_RATE;
  if (![44100, 48000].includes(sr)) issues.push({ level: "warning", path: "sampleRate", message: "Godot mixes at 44100 or 48000; anything else is resampled on playback" });
  if (pack.loudness?.target !== undefined && !(pack.loudness.target < 0 && pack.loudness.target > -40)) err("loudness.target", "LUFS, e.g. -16");
  if (pack.loudness?.ceiling !== undefined && !(pack.loudness.ceiling <= 0)) err("loudness.ceiling", "dBFS, 0 or below");
  const seen = new Set<string>();
  (pack.themes ?? []).forEach((rel, i) => {
    let theme: unknown;
    try { theme = loadTheme(rel); } catch (e) { err(`themes[${i}]`, (e as Error).message); return; }
    const name = (theme as Theme)?.name;
    if (name && seen.has(name)) err(`themes[${i}]`, `two themes are named "${name}"`);
    if (name) seen.add(name);
    for (const is of validateTheme(theme, presets, { sampleRate: sr })) {
      issues.push({ ...is, path: `${rel}: ${is.path}` });
    }
  });
  return issues;
}

/** Control target paths that do not resolve, for checking preset files themselves. */
export function checkPresetControls(presets: PresetLibrary, name: string): string[] {
  const out: string[] = [];
  const file = presets.file(name) as unknown as Record<string, unknown>;
  for (const [cn, ctl] of Object.entries((file.controls ?? {}) as Record<string, { targets: { path: string }[]; default: number }>)) {
    if (!(ctl.default >= 0 && ctl.default <= 1)) out.push(`control "${cn}": default ${ctl.default} is outside 0..1`);
    for (const t of ctl.targets ?? []) {
      try { parsePath(t.path); } catch (e) { out.push(`control "${cn}": ${(e as Error).message}`); }
    }
  }
  try { presets.resolve(`preset:${name}`); } catch (e) { out.push((e as Error).message); }
  return out;
}
