// Writes a timing pack: single-sample clicks on every beat, so the addon's
// captured output can be checked to the frame. Not music; a ruler.
//
//   node godot/tests/make_click_pack.mjs <out-dir>
//
// Theme "clicks", 120 bpm (24000 frames a beat at 48 kHz), 4/4, 2-bar phrases:
// - state "a": 2-bar loop with a first pass. Left channel: +0.5 on every
//   beat, +0.9 on the loop's first frame and +0.7 on the first pass's (so each
//   pass is identifiable), -0.2 on the tail's first frame (heard only when it
//   exits). One layer.
// - state "b": 1-bar loop. Right channel: +0.5 on every beat. Priority 1.
// - cue "st": stinger, landing 0. Both channels: -0.4 at its landing.
// - cue "br": overlay bridge, landing one bar. Both channels: -0.6 at its
//   start and -0.3 at its landing.
// a -> b leaves at a's loop end with no fade (a plays its tail; the scenario
// asks during a's first pass, so the tail follows the first pass), with the
// stinger. b -> a leaves on a beat under the overlay bridge and enters a in
// sync, part-way through its loop: a's voice is held silent to the next mix
// block and ramps in (its click on the entry beat is not heard). Moves keep
// the beat's phase, so every click falls on the beat grid.
// The manifest is shaped exactly like `oubliette export` writes it.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { encodeWav } from "../../packages/engine/dist/util/wav.js";

const out = process.argv[2];
if (!out) throw new Error("usage: make_click_pack.mjs <out-dir>");
const SR = 48000, BEAT = 24000, BAR = 4 * BEAT, PRE = Math.round((SR * 25) / 128), POST = 256;

// clicks are [frame after the pre-roll, left, right]; `intro` frames of first pass come before the loop
function file(rel, body, tail, clicks, loop, intro = 0) {
  const length = PRE + intro + body + tail + POST;
  const left = new Float32Array(length), right = new Float32Array(length);
  for (const [frame, l, r] of clicks) {
    left[PRE + frame] += l;
    right[PRE + frame] += r;
  }
  mkdirSync(join(out, rel, ".."), { recursive: true });
  const range = loop ? [PRE + intro, PRE + intro + body] : undefined;
  writeFileSync(join(out, rel), encodeWav({ left, right, length, sampleRate: SR }, 16, { loop: range }));
  return {
    path: rel, frames: length, preRoll: PRE, introFrames: intro,
    ...(loop ? { loopStart: range[0], loopEnd: range[1] } : {}), tailFrames: tail,
  };
}

const beats = (n, amp, ch, first) => Array.from({ length: n }, (_, k) => {
  const a = k === 0 && first !== undefined ? first : amp;
  return [k * BEAT, ch === "L" ? a : 0, ch === "R" ? a : 0];
});
const layer = (f) => [{ name: "click", intensity: [0, 1], fadeIn: 0.5, fadeOut: 0.5, file: f }];
const rule = (r = {}) => ({ leave: "bar", enter: "start", fadeOut: 0, fadeIn: 0, bridgeMode: "between", ...r });

const shift = (cs, d) => cs.map(([f, l, r]) => [f + d, l, r]);
const a = file("clicks/states/a/click.wav", 2 * BAR, BEAT,
  [...beats(8, 0.5, "L", 0.7), ...shift(beats(8, 0.5, "L", 0.9), 2 * BAR), [4 * BAR, -0.2, 0]], true, 2 * BAR);
const b = file("clicks/states/b/click.wav", BAR, BEAT, beats(4, 0.5, "R"), true);
const st = file("clicks/cues/st.wav", BEAT, BEAT, [[0, -0.4, -0.4]], false);
const br = file("clicks/cues/br.wav", BAR, BEAT, [[0, -0.6, -0.6], [BAR, -0.3, -0.3]], false);

const scenario = {
  name: "ruler", builtIn: false, duration: 64,
  description: "a; to b at the end of a's first pass (its tail, a stinger); fired stingers; back to a in sync under the bridge for 15 passes",
  events: [
    { at: 0, request: "a" }, { at: 3.3, request: "b" }, { at: 9.1, fire: "st" },
    { at: 14.7, request: "a" }, { at: 20.2, fire: "st" },
  ],
};
const manifest = {
  format: "oubliette-pack", version: 2, generator: "make_click_pack.mjs",
  pack: { name: "clicks", title: "Click ruler", author: "Oubliette tests", version: "1", license: "CC0-1.0" },
  sampleRate: SR, preRoll: PRE, postRoll: POST, mixBlock: 512, fades: "equal-power",
  loudness: { target: -16, ceiling: -1, unit: "LUFS" },
  themes: [{
    name: "clicks", title: "Clicks", bpm: 120, timeSignature: [4, 4], beatsPerBar: 4, samplesPerBeat: BEAT, phraseBars: 2,
    key: "C", mode: "ionian", layers: ["click"],
    states: [
      { name: "a", loop: true, next: null, bars: 2, beats: 8, frames: 2 * BAR, tailFrames: BEAT, gainDb: 0, layers: layer(a),
        director: { priority: 0, minBars: 0, linger: 0, enterDelay: 0 } },
      { name: "b", loop: true, next: null, bars: 1, beats: 4, frames: BAR, tailFrames: BEAT, gainDb: 0, layers: layer(b),
        director: { priority: 1, minBars: 0, linger: 0, enterDelay: 0 } },
    ],
    cues: [
      { name: "st", kind: "stinger", bars: 0.25, beats: 1, frames: BEAT, landingFrame: 0, landingBeat: 0, tailFrames: BEAT, cooldown: 0, file: st },
      { name: "br", kind: "bridge", bars: 1, beats: 4, frames: BAR, landingFrame: BAR, landingBeat: 4, tailFrames: BEAT, cooldown: 0, file: br },
    ],
    transitions: {
      rules: [], default: rule(),
      moves: {
        a: { b: rule({ leave: "loop", stinger: "st" }) },
        b: { a: rule({ leave: "beat", enter: "sync", bridge: "br", bridgeMode: "overlay" }) },
      },
    },
    director: { start: "a", intensityRise: 0.5, intensityFall: 0.08, hysteresis: 0.05, stingerCooldown: 0 },
    scenarios: [scenario],
  }],
};
writeFileSync(join(out, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(`click pack written to ${out}`);
