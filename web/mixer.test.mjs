import test from "node:test";
import assert from "node:assert/strict";
import { Mixer } from "./dist/web/mixer.js";

const state = (name) => ({
  name,
  loop: true,
  frames: 2048,
  director: { priority: 0, minBars: 0, linger: 0, enterDelay: 0 },
  layers: [
    {
      name: "bed",
      intensity: [0, 1],
      fadeIn: 1,
      fadeOut: 1,
      file: {
        path: name,
        preRoll: 16,
        introFrames: 2048,
        loopEnd: 4112,
        tailFrames: 512,
      },
    },
  ],
});
const theme = {
  samplesPerBeat: 512,
  beatsPerBar: 4,
  phraseBars: 1,
  director: {
    start: "a",
    intensityRise: 1,
    intensityFall: 1,
    hysteresis: 0.05,
  },
  states: [state("a"), state("b")],
  cues: [],
  transitions: {
    moves: {
      a: {
        b: {
          leave: "loop",
          enter: "start",
          fadeOut: 0,
          fadeIn: 0,
          bridgeMode: "between",
        },
      },
    },
  },
};
function mixer(scenario) {
  const pcm = new Int16Array(4624 * 2);
  pcm.fill(8192, 32, 4128);
  pcm.fill(4096, 4128, 8224);
  pcm.fill(2048, 8224);
  return new Mixer(
    theme,
    4096,
    new Map([
      ["a", pcm],
      ["b", pcm],
    ]),
    "a",
    1,
    scenario,
  );
}
function audio(m, count) {
  const left = new Float32Array(count);
  m.render(left, new Float32Array(count));
  return left;
}
test("a first pass falls into a steady loop, even across arbitrary render buffer edges", () => {
  const m = mixer();
  const result = [...audio(m, 2031), ...audio(m, 4012)];
  assert.equal(result[2047], 0.25);
  assert.equal(result[2048], 0.125);
  assert.equal(result[4096], 0.125);
});
test("a request splices the tail onto a first pass at the exact musical boundary", () => {
  const m = mixer();
  audio(m, 128);
  m.send({ request: "b" });
  const result = audio(m, 3072);
  assert.equal(result[1919], 0.25);
  assert.equal(result[1920], 0.25 + 0.0625);
  assert.equal(result[2432], 0.25);
  assert.equal(m.status().state, "b");
});
test("guided playback fades to silence, stops, and pads its last callback", () => {
  const m = mixer({ duration: 7, events: [] });
  const result = audio(m, 7 * 4096 + 128);
  assert.equal(result[4 * 4096], 0.0625);
  assert.ok(result[7 * 4096 - 1] < 1e-6);
  assert.equal(result.at(-1), 0);
  assert.equal(m.status().ended, true);
});

test("manual changes preserve the beat through a sync fade even during a minimum stay", () => {
  const score = structuredClone(theme);
  Object.assign(score.states[0].director, {
    priority: 2,
    minBars: 8,
    linger: 10,
  });
  Object.assign(score.transitions.moves.a.b, {
    leave: "beat",
    enter: "sync",
    fadeOut: 2,
    fadeIn: 2,
  });
  const a = new Int16Array(4624 * 2).fill(8192);
  const b = new Int16Array(4624 * 2);
  // Only the last beat of B's steady loop sounds.
  b.fill(16384, 2 * (16 + 2048 + 1536), 2 * (16 + 4096));
  const m = new Mixer(
    score,
    4096,
    new Map([
      ["a", a],
      ["b", b],
    ]),
    "a",
    1,
  );
  audio(m, 128);
  m.send({ request: "b", force: true });
  const result = audio(m, 1920);
  assert.equal(m.status().state, "b");
  assert.equal(m.status().beat, 4);
  assert.equal(result[1024 - 128], 0.25);
  assert.ok(Math.abs(result[1536 - 128] - 0.75 * Math.SQRT1_2) < 1e-6);
});

test("reversing a layer fade continues from its current gain", () => {
  const score = structuredClone(theme);
  Object.assign(score.director, { intensityRise: 8, intensityFall: 8 });
  Object.assign(score.states[0].layers[0], {
    intensity: [0.5, 1],
    fadeIn: 4,
    fadeOut: 4,
  });
  const m = new Mixer(
    score,
    4096,
    new Map([["a", new Int16Array(4624 * 2).fill(8192)]]),
    "a",
    0,
  );
  audio(m, 128);
  m.send({ intensity: 1 });
  audio(m, 512);
  m.send({ intensity: 0 });
  const block = audio(m, 1536);
  const reversal = 1536 - 640;
  assert.ok(block[reversal] > 0);
  assert.ok(block[reversal] > block[reversal - 128]);
  assert.ok(block[reversal] > block[reversal + 128]);
  assert.ok(Math.abs(block[reversal] - block[reversal - 1]) < 0.001);
});

// At 96 BPM the first beat falls 48 samples into a 128-frame callback.
const beat = 30000;
function timingFixture() {
  const score = structuredClone(theme);
  score.samplesPerBeat = beat;
  const bank = new Map();
  for (const s of score.states) {
    s.frames = beat * 4;
    Object.assign(s.layers[0].file, {
      preRoll: 0,
      introFrames: 0,
      loopEnd: s.frames,
      frames: s.frames,
    });
    bank.set(s.name, new Int16Array(2 * s.frames).fill(8192));
  }
  Object.assign(score.transitions.moves.a.b, {
    leave: "beat",
    enter: "sync",
    fadeOut: 2,
    fadeIn: 2,
  });
  return { score, bank };
}

test("a beat inside a callback does not open a layer early", () => {
  const { score, bank } = timingFixture();
  score.director.intensityRise = 100;
  Object.assign(score.states[0].layers[0], { at: "beat", intensity: [0.5, 1] });
  const m = new Mixer(score, 48000, bank, "a", 0);
  audio(m, 128);
  m.send({ intensity: 1 });
  audio(m, beat - 48 - 128);
  const x = audio(m, 128);
  assert.equal(
    x.findIndex((v) => v > 0),
    49,
  );
});

test("the playhead stays in the source until the actual beat, then preserves position", () => {
  const { score, bank } = timingFixture();
  const m = new Mixer(score, 48000, bank, "a", 1);
  audio(m, 128);
  m.send({ request: "b", force: true });
  audio(m, beat - 48 - 128);
  assert.equal(m.status().state, "a");
  audio(m, 128);
  assert.equal(m.status().state, "b");
  assert.equal(m.status().beat, (beat + 80) / beat);
});

test("a one-beat bridge lands at the loop boundary across irregular render sizes", () => {
  const { score, bank } = timingFixture();
  const loop = 4 * beat;
  score.cues.push({
    name: "pickup",
    kind: "bridge",
    landingFrame: beat,
    cooldown: 0,
    file: { path: "pickup", frames: beat + 1, preRoll: 0, introFrames: 0 },
  });
  const clicks = new Int16Array(2 * (beat + 1));
  clicks[0] = 16384;
  clicks[2 * beat] = 8192;
  bank.set("pickup", clicks);
  bank.get("a").fill(0);
  bank.get("b").fill(0);
  Object.assign(score.transitions.moves.a.b, {
    bridge: "pickup",
    bridgeMode: "overlay",
  });
  const m = new Mixer(score, 48000, bank, "a", 1);
  audio(m, 2 * beat + 100);
  m.send({ request: "b", force: true });
  const heard = [];
  while (m.frame < loop + 512) {
    const t = m.frame;
    audio(m, 137).forEach((value, i) => {
      if (value) heard.push([t + i, value]);
    });
  }
  assert.deepEqual(heard, [
    [3 * beat, 0.5],
    [loop, 0.25],
  ]);
  assert.equal(m.status().state, "b");
  assert.equal(m.status().beat, (m.frame - loop) / beat);
});

test("monitor mute and solo ramp across callbacks without changing the director clock", () => {
  const m = mixer();
  audio(m, 1024);
  m.monitor(["bed"], []);
  const down = [...audio(m, 137), ...audio(m, 376)];
  assert.equal(down[0], 0.25);
  assert.equal(down[512], 0);
  assert.equal(m.status().levels.bed, 0);
  m.monitor([], ["other"]);
  assert.ok(audio(m, 128).every(sample => sample === 0));
  m.monitor([], ["bed"]);
  const up = audio(m, 513);
  assert.equal(up[0], 0);
  assert.equal(up[512], 0.125);
  assert.equal(m.status().beat, (1024 + 513 + 128 + 513) / 512);
});
