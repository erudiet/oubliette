/** Checks on patches, effect chains, reverbs and tunings: the fields a typo would silently ignore. */

import { TUNINGS, noteToMidi } from "../util/theory.js";
import type { ReverbSpec, SynthPatch, Tuning } from "../types/index.js";

export interface ValidationIssue {
  level: "error" | "warning";
  path: string;
  message: string;
}

export type Report = (path: string, message: string) => void;

export const AUTO_TARGETS = new Set([
  "gain", "pan", "cutoff", "q", "feedback", "delayMix", "reverbSend", "pitch", "filter", "drive", "vowel",
  "resonance", "envMod", "decay", "shift", "rotor",
]);
/** lanes that turn a knob inside a synth patch's own filter, and their sane ranges */
export const PATCH_KNOBS: Record<string, { unit: string; lo: number; hi: number }> = {
  resonance: { unit: "the patch filter's q, 0..1", lo: 0, hi: 1 },
  envMod: { unit: "the patch filter's envAmount in Hz", lo: 0, hi: 20000 },
  decay: { unit: "the filter envelope's decay in seconds", lo: 0.001, hi: 20 },
};

/** Checks every `gate` insert in a chain: pattern alphabet and step sync. */
export function validateFxChain(chain: unknown, path: string, warn: (p: string, m: string) => void, err: (p: string, m: string) => void) {
  if (!Array.isArray(chain)) return;
  chain.forEach((f, i) => {
    if (f?.type === "tape") {
      // peak tape-speed deviation as a fraction: 0.001 is about 1.7 cents
      for (const [key, limit] of [["wow", 0.006], ["flutter", 0.003]] as const) {
        const v = f[key];
        if (typeof v === "number" && v > limit) {
          warn(`${path}[${i}].${key}`,
            `${key} ${v} is a ${(v * 100).toFixed(2)}% speed deviation, about ${Math.round(1200 * Math.log2(1 + Math.min(v, 0.02)))} cents ` +
            `of pitch swing on the whole chain${v > 0.02 ? " (clamped to 0.02)" : ""}; that sounds broken rather than old. ` +
            `0.001-0.003 is a worn cassette, 0.0005 a good deck`);
        }
      }
    }
    if (f?.type === "resonator") {
      if (!Array.isArray(f.notes) || f.notes.length === 0) {
        err(`${path}[${i}].notes`, `a resonator needs the pitches it rings at, e.g. ["E2", "B2"]`);
        return;
      }
      f.notes.forEach((n: unknown, j: number) => {
        try { noteToMidi(n as string | number); } catch {
          err(`${path}[${i}].notes[${j}]`, `not a pitch: ${JSON.stringify(n)}`);
        }
      });
      if (f.notes.length > 8) warn(`${path}[${i}].notes`, `${f.notes.length} combs per channel is expensive; a resonator rarely needs more than four`);
      if (typeof f.drive === "number" && (f.drive < 0 || f.drive > 1)) {
        warn(`${path}[${i}].drive`, `resonator drive runs 0..1 and is clamped; got ${f.drive}`);
      }
      if (typeof f.drive === "number" && f.drive > 0.9) {
        warn(`${path}[${i}].drive`, "at this drive a comb sustains itself once excited and howls until the track ends — " +
          "shape it with a `drive` or `gain` automation lane");
      }
      if (typeof f.drift === "number" && f.drift > 30) {
        warn(`${path}[${i}].drift`, `${f.drift} cents of wander is more than a semitone's quarter; 3-8 is a restless howl`);
      }
      return;
    }
    if (f?.type === "rotary") {
      const sp = f.speed;
      if (sp !== undefined && sp !== "slow" && sp !== "fast" && sp !== "stop" && !(typeof sp === "number" && sp >= 0 && sp <= 1)) {
        err(`${path}[${i}].speed`, `speed is "slow", "fast", "stop" or 0..1 between slow and fast; got ${JSON.stringify(sp)}`);
      }
      return;
    }
    if (f?.type === "freqShift") {
      if (typeof f.hz === "number" && Math.abs(f.hz) > 2000) {
        warn(`${path}[${i}].hz`, `a ${f.hz} Hz shift moves most of the signal past hearing or through zero; 1-60 Hz sours a chord, a few hundred is a clang`);
      }
      if (typeof f.feedback === "number" && (f.feedback < 0 || f.feedback > 0.9)) {
        warn(`${path}[${i}].feedback`, `freqShift feedback is clamped to 0..0.9; got ${f.feedback}`);
      }
      return;
    }
    if (f?.type === "subharmonic") {
      if (f.divide !== undefined && f.divide !== 2 && f.divide !== 3) {
        err(`${path}[${i}].divide`, `divide is 2 (an octave down) or 3 (a twelfth down); got ${JSON.stringify(f.divide)}`);
      }
      if (f.shape !== undefined && f.shape !== "square" && f.shape !== "sine") {
        err(`${path}[${i}].shape`, `shape is "square" or "sine"; got ${JSON.stringify(f.shape)}`);
      }
      return;
    }
    if (f?.type === "reverb") {
      validateReverb(f, `${path}[${i}]`, warn);
      return;
    }
    if (f?.type === "pitchShift") {
      if (typeof f.semis === "number" && Math.abs(f.semis) > 24) {
        warn(`${path}[${i}].semis`, `pitchShift is clamped to ±24 semitones; got ${f.semis}`);
      }
      if (typeof f.feedback === "number" && f.feedback > 0.9) {
        warn(`${path}[${i}].feedback`, `pitchShift feedback is clamped to 0.9; got ${f.feedback}`);
      }
      return;
    }
    if (f?.type === "formant") {
      if (typeof f.pattern === "string" && /[^aeiouAEIOU\-\s]/.test(f.pattern)) {
        err(`${path}[${i}].pattern`, `formant patterns use one vowel per step (u o a e i) and - to hold; got "${f.pattern}"`);
      }
      if (typeof f.vowel === "string" && !/^[aeiouAEIOU]$/.test(f.vowel)) {
        err(`${path}[${i}].vowel`, `vowel is one of u o a e i, or a number 0..4 along that axis; got "${f.vowel}"`);
      }
      if (f.step !== undefined && !/^\d+\/\d+[.t]?$/.test(String(f.step))) {
        err(`${path}[${i}].step`, `bad sync value "${f.step}" (expected e.g. "1/4", "1/8", "1/8t")`);
      }
      return;
    }
    if (!f || f.type !== "gate") return;
    if (typeof f.pattern === "string" && /[^xXo.\-\s]/.test(f.pattern)) {
      err(`${path}[${i}].pattern`, `gate patterns use x (open), o (half), . (closed), - (tie); got "${f.pattern}"`);
    }
    if (typeof f.pattern === "string" && !/[xXo]/.test(f.pattern)) {
      warn(`${path}[${i}].pattern`, "no open step, so the gate mutes the track");
    }
    if (f.step !== undefined && !/^\d+\/\d+[.t]?$/.test(String(f.step))) {
      err(`${path}[${i}].step`, `bad sync value "${f.step}" (expected e.g. "1/16", "1/8.", "1/8t")`);
    }
  });
}

/** `shift` only exists in the FDN's loop. */
export function validateReverb(r: ReverbSpec | undefined, path: string, warn: (p: string, m: string) => void): void {
  if (!r || r.shift === undefined) return;
  if (Math.abs(r.shift) > 12) warn(`${path}.shift`, `reverb shift is clamped to ±12 semitones; got ${r.shift}`);
  if (r.algo === "freeverb") warn(`${path}.algo`, "`shift` runs inside the FDN, so this bus renders as `fdn` despite `algo: \"freeverb\"`");
  if (r.shiftMix !== undefined && (r.shiftMix < 0 || r.shiftMix > 0.9)) {
    warn(`${path}.shiftMix`, `shiftMix is clamped to 0..0.9; got ${r.shiftMix}`);
  }
}

export function validateTuning(t: Tuning | undefined, path: string, err: (p: string, m: string) => void): void {
  if (t === undefined) return;
  const table = typeof t === "object" && !Array.isArray(t) ? t.table : t;
  if (typeof table === "string") {
    if (!TUNINGS[table]) err(path, `unknown tuning "${table}". Known: ${Object.keys(TUNINGS).join(", ")}, or twelve cents offsets`);
  } else if (!Array.isArray(table) || table.length !== 12 || table.some((c) => typeof c !== "number" || !isFinite(c))) {
    err(path, "a custom tuning is twelve numbers: cents away from equal temperament for each degree above the root");
  }
  if (typeof t === "object" && !Array.isArray(t) && t.root !== undefined) {
    try { noteToMidi(t.root + "3"); } catch { err(`${path}.root`, `"${t.root}" is not a note name`); }
  }
}

/** Synth patch fields that a typo would silently ignore, layers included. */
export function validateSynth(patch: SynthPatch, path: string, warn: (p: string, m: string) => void, err: (p: string, m: string) => void): void {
  const color = patch.noise?.color;
  if (color !== undefined && !["white", "pink", "brown", "crackle"].includes(color)) {
    err(`${path}.noise.color`, `unknown noise color "${color}". Known: white, pink, brown, crackle`);
  }
  if (patch.noise?.density !== undefined && color !== "crackle") {
    warn(`${path}.noise.density`, "density only applies to `color: \"crackle\"`");
  }
  (patch.osc ?? []).forEach((o, k) => {
    if (!o.shepard) return;
    const oct = o.shepard.octaves;
    if (oct !== undefined && (oct < 2 || oct > 12)) warn(`${path}.osc[${k}].shepard.octaves`, `clamped to 2..12; got ${oct}`);
    if (o.unison !== undefined || o.supersaw !== undefined || o.fm || o.ring) {
      warn(`${path}.osc[${k}].shepard`, "a shepard oscillator ignores unison, supersaw, fm and ring");
    }
    if (o.shepard.rate === 0) warn(`${path}.osc[${k}].shepard.rate`, "rate 0 holds still: an octave stack, not a glissando");
  });
  (patch.osc ?? []).forEach((o, k) => {
    if (o.phase === undefined) return;
    if (typeof o.phase !== "number" || !(o.phase >= 0 && o.phase <= 1)) {
      err(`${path}.osc[${k}].phase`, `phase is 0..1 of a cycle; got ${JSON.stringify(o.phase)}`);
    }
    if (o.wave === "string" || o.shepard) warn(`${path}.osc[${k}].phase`, "a string or shepard oscillator ignores phase");
  });
  (patch.osc ?? []).forEach((o, k) => {
    if (o.sync === undefined) return;
    const ratio = typeof o.sync === "number" ? o.sync : o.sync.ratio;
    if (typeof ratio !== "number" || !(ratio >= 0.25 && ratio <= 16)) {
      err(`${path}.osc[${k}].sync`, `sync ratio must be 0.25..16; got ${ratio}`);
    } else if (ratio <= 1 && !(typeof o.sync === "object" && o.sync.sweep)) {
      warn(`${path}.osc[${k}].sync`, "a sync ratio of 1 or less is barely audible; 2-5 is the classic range");
    }
    if (o.fm || o.ring || o.shepard) warn(`${path}.osc[${k}].sync`, "a synced oscillator ignores fm, ring and shepard");
  });
  const syncLfo = (patch.lfo ?? []).findIndex((l) => l.target === "sync");
  if (syncLfo >= 0 && !(patch.osc ?? []).some((o) => o.sync !== undefined)) {
    warn(`${path}.lfo[${syncLfo}].target`, "a sync LFO moves synced oscillators only, and this patch has none");
  }
  const model = patch.filter?.model;
  if (model !== undefined && model !== "svf" && model !== "ladder") {
    err(`${path}.filter.model`, `unknown filter model "${model}". Known: svf, ladder`);
  }
  const slop = patch.analog?.slop;
  if (slop !== undefined && (slop < 0 || slop > 1)) warn(`${path}.analog.slop`, `clamped to 0..1; got ${slop}`);
  if ((patch.analog?.drift ?? 0) > 30) {
    warn(`${path}.analog.drift`, `${patch.analog!.drift} cents of drift is out of tune, not warm; 2-10 is the usual range`);
  }
  if (patch.voicePan && (patch.mono || (patch.glide ?? 0) > 0)) {
    warn(`${path}.voicePan`, "a monophonic patch has one voice card, so voicePan does nothing");
  }
  (patch.fx ?? []).forEach((fx, k) => {
    if (fx.type === "ensemble" && fx.mode !== undefined && !["strings", "juno", "dimension"].includes(fx.mode)) {
      err(`${path}.fx[${k}].mode`, `unknown ensemble mode "${fx.mode}". Known: strings, juno, dimension`);
    }
  });
  validateFxChain(patch.fx, `${path}.fx`, warn, err);
  (patch.layers ?? []).forEach((l, k) => validateSynth(l, `${path}.layers[${k}]`, warn, err));
}

