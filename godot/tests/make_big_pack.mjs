// Writes a pack with realistically large stems, to check that the player
// never holds the audio lock long while it starts and stops them.
//
//   node godot/tests/make_big_pack.mjs <out-dir> [loop-seconds=60]
//
// Theme "big", 120 bpm, 4/4, 2-bar phrases. Three looping states (calm,
// tense, fight), each with a first pass and a loop of `loop-seconds` and four
// layers (quiet sines, 16-bit stereo: about 24 MB a stem at 60 s), a one-shot
// "win", and two stingers. Layers switch on bars, one under a pickup cue.
// Scenario "churn" moves through every state and layer within 40 s. Not
// music: only the sizes and the shape of the manifest are real.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { encodeWav } from "../../packages/engine/dist/util/wav.js";

const out = process.argv[2];
if (!out) throw new Error("usage: make_big_pack.mjs <out-dir> [loop-seconds]");
const SR = 48000, BEAT = 24000, BAR = 4 * BEAT, PRE = Math.round((SR * 25) / 128), POST = 256;
const loopBars = Math.max(2, 2 * Math.round(Number(process.argv[3] ?? 60) / 4)); // whole phrases
const TAIL = 2 * BEAT;

function file(rel, body, intro, loop, hz) {
  const length = PRE + intro + body + TAIL + POST;
  const left = new Float32Array(length), right = new Float32Array(length);
  for (let i = PRE; i < length - POST; i++) {
    const t = (i - PRE) / SR;
    left[i] = 0.05 * Math.sin(2 * Math.PI * hz * t);
    right[i] = 0.05 * Math.sin(2 * Math.PI * hz * 1.5 * t);
  }
  mkdirSync(join(out, rel, ".."), { recursive: true });
  const range = loop ? [PRE + intro, PRE + intro + body] : undefined;
  writeFileSync(join(out, rel), encodeWav({ left, right, length, sampleRate: SR }, 16, { loop: range }));
  return {
    path: rel, frames: length, preRoll: PRE, introFrames: intro,
    ...(loop ? { loopStart: range[0], loopEnd: range[1] } : {}), tailFrames: TAIL,
  };
}

const LAYERS = [
  { name: "bed", intensity: [0, 1] },
  { name: "pulse", intensity: [0.3, 1], at: "bar" },
  { name: "drums", intensity: [0.5, 1], at: "bar", enterCue: "fill" },
  { name: "top", intensity: [0.75, 1], at: "phrase" },
];
const director = (priority) => ({ priority, minBars: 0, linger: 0, enterDelay: 0 });
const state = (name, priority, hz) => {
  const frames = loopBars * BAR;
  return {
    name, loop: true, next: null, bars: loopBars, beats: loopBars * 4, frames, tailFrames: TAIL, gainDb: 0,
    layers: LAYERS.map((l, i) => ({
      fadeIn: 1, fadeOut: 2, at: "now", ...l, file: file(`big/states/${name}/${l.name}.wav`, frames, frames, true, hz * (i + 1)),
    })),
    director: director(priority),
  };
};
const states = [state("calm", 0, 110), state("tense", 1, 130), state("fight", 2, 147)];
states.push({
  name: "win", loop: false, next: "*", bars: 4, beats: 16, frames: 4 * BAR, tailFrames: TAIL, gainDb: 0,
  layers: [{ name: "bed", intensity: [0, 1], fadeIn: 1, fadeOut: 2, at: "now", file: file("big/states/win/bed.wav", 4 * BAR, 0, false, 220) }],
  director: director(3),
});
const cue = (name, beats, landingBeats) => ({
  name, kind: "stinger", bars: beats / 4, beats, frames: beats * BEAT, landingFrame: landingBeats * BEAT, landingBeat: landingBeats,
  tailFrames: TAIL, cooldown: 0, file: file(`big/cues/${name}.wav`, beats * BEAT, 0, false, 330),
});
const rule = (r = {}) => ({ leave: "bar", enter: "start", fadeOut: 2, fadeIn: 0, bridgeMode: "between", ...r });
const moves = {};
for (const a of states) {
  moves[a.name] = {};
  for (const b of states) if (a !== b) moves[a.name][b.name] = rule(b.name === "fight" ? { leave: "beat", stinger: "hit" } : {});
}
const scenario = {
  name: "churn", builtIn: false, duration: 40,
  description: "every state entered, left and re-entered, with layers switching on bars and under a cue",
  events: [
    { at: 0, request: "calm", intensity: 0.2 }, { at: 2, intensity: 0.9 }, { at: 6, request: "tense" },
    { at: 11, request: "fight", intensity: 1 }, { at: 16, intensity: 0.2 }, { at: 19, request: "calm" },
    { at: 23, request: "fight", intensity: 0.9 }, { at: 28, request: "win" }, { at: 29, request: "tense", intensity: 0.4 },
    { at: 35, request: "calm" },
  ],
};
const manifest = {
  format: "oubliette-pack", version: 2, generator: "make_big_pack.mjs",
  pack: { name: "big", title: "Large stems", author: "Oubliette tests", version: "1", license: "CC0-1.0" },
  sampleRate: SR, preRoll: PRE, postRoll: POST, mixBlock: 512, fades: "equal-power",
  loudness: { target: -16, ceiling: -1, unit: "LUFS" },
  themes: [{
    name: "big", title: "Big", bpm: 120, timeSignature: [4, 4], beatsPerBar: 4, samplesPerBeat: BEAT, phraseBars: 2,
    key: "C", mode: "ionian", layers: LAYERS.map((l) => l.name),
    states,
    cues: [cue("hit", 4, 0), cue("fill", 2, 1)],
    transitions: { rules: [], default: rule(), moves },
    director: { start: "calm", intensityRise: 0.5, intensityFall: 0.25, hysteresis: 0.05, stingerCooldown: 0 },
    scenarios: [scenario],
  }],
};
writeFileSync(join(out, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(`big pack (${loopBars}-bar loops) written to ${out}`);
