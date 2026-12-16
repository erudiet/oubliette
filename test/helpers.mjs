// Shared test helpers. Tests run against the built engine: `npm run build` first.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as E from "../packages/engine/dist/index.js";

export { E };
export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const FIXTURES = join(ROOT, "test", "fixtures");
export const SR = 48000;

export function tempDir(name) {
  return mkdtempSync(join(tmpdir(), `oubliette-${name}-`));
}

export function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value, null, 2));
}

/** A stereo sine WAV at constant amplitude, for sfz tests. */
export function sineWav(path, seconds, hz = 261.63, amp = 0.5) {
  const n = Math.round(seconds * SR);
  const buf = E.makeBuffer(n, SR);
  for (let i = 0; i < n; i++) buf.left[i] = buf.right[i] = amp * Math.sin((2 * Math.PI * hz * i) / SR);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, E.encodeWav(buf, 16));
}

/** RMS over [a, b) seconds of a buffer, both channels. */
export function rms(buf, a, b) {
  const i0 = Math.round(a * buf.sampleRate), i1 = Math.min(buf.length, Math.round(b * buf.sampleRate));
  let s = 0;
  for (let i = i0; i < i1; i++) s += buf.left[i] ** 2 + buf.right[i] ** 2;
  return Math.sqrt(s / Math.max(1, 2 * (i1 - i0)));
}

/**
 * A throwaway project root: presets/, skills/, package.json, one sfz map over
 * a one-second sine, and whatever presets the test passes.
 */
export function makeProject(presets = {}) {
  const root = tempDir("project");
  mkdirSync(join(root, "skills"), { recursive: true });
  writeFileSync(join(root, "package.json"), "{}");
  sineWav(join(root, "samples", "tone.wav"), 1);
  mkdirSync(join(root, "sfz"), { recursive: true });
  writeFileSync(join(root, "sfz", "tone.sfz"), '#define $KEY 60\n<control> default_path=../samples/\n#include "parts/region.sfz"\n');
  mkdirSync(join(root, "sfz", "parts"), { recursive: true });
  writeFileSync(join(root, "sfz", "parts", "region.sfz"), "<region> sample=tone.wav pitch_keycenter=$KEY loop_mode=one_shot ampeg_release=0.02\n");
  for (const [file, value] of Object.entries(presets)) writeJson(join(root, "presets", file), value);
  mkdirSync(join(root, "presets"), { recursive: true });
  return root;
}

/** A small, fast theme with inline synth patches, for render tests. */
export function tinyTheme(over = {}) {
  return {
    name: "tiny", seed: 3, bpm: 120, key: "D", phraseBars: 1, tail: 1,
    reverb: { algo: "fdn", decay: 1.2, size: 0.5 },
    tracks: [
      {
        id: "pad", reverbSend: -6,
        instrument: {
          kind: "synth", voices: 4,
          osc: [{ wave: "saw", level: 0.4, unison: 2, spread: 10 }],
          filter: { type: "lp", cutoff: 1200 },
          ampEnv: { a: 0.05, d: 0.2, s: 0.7, r: 0.6 },
          fx: [{ type: "chorus", rate: 0.37, depth: 4, mix: 0.4 }, { type: "tremolo", rate: 3.3, depth: 0.3 }],
        },
      },
      {
        id: "pluck", reverbSend: -10,
        instrument: { kind: "synth", osc: [{ wave: "tri" }], ampEnv: { a: 0.002, d: 0.3, s: 0, r: 0.3 } },
        fx: [{ type: "delay", sync: "3/16", feedback: 0.4, mix: 0.3 }],
      },
    ],
    layers: { bed: { tracks: ["pad"] }, top: { tracks: ["pluck"] } },
    states: {
      calm: {
        bars: 2,
        parts: {
          pad: [{ notes: [{ t: 0, d: 4, p: "D3" }, { t: 4, d: 4.5, p: "F3" }] }],
          pluck: [{ fill: true, seq: { steps: "D5 A4 F4 . C5 A4 . G4", step: 0.5 } }],
        },
        layers: { top: { intensity: [0.4, 1] } },
      },
      fight: { bars: 1, parts: { pad: [{ notes: [{ t: 0, d: 4, p: "A2" }] }], pluck: [{ fill: true, seq: { steps: "D5 D5 A4 D5", step: 0.25 } }] } },
      win: { bars: 1, loop: false, next: "calm", parts: { pluck: [{ notes: [{ t: 0, d: 1, p: "D5" }, { t: 1, d: 2, p: "A5" }] }] } },
    },
    transitions: [{ from: "*", to: "*", leave: "beat", fadeOut: 1 }],
    director: { start: "calm" },
    ...over,
  };
}

export function renderCtx(theme, extra = {}) {
  return {
    theme, presets: new E.PresetLibrary(join(ROOT, "presets"), ROOT), projectRoot: ROOT, sampleRate: SR, warnings: [], ...extra,
  };
}
