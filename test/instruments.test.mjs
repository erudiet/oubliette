import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { E, ROOT, SR, makeProject, rms, sineWav, tinyTheme, writeJson } from "./helpers.mjs";

test("registerGain interpolates linearly in semitones and holds beyond the ends", () => {
  const pts = [["C3", -6], ["C5", 0], ["C4", -2]];
  assert.equal(E.registerGainDb(pts, 48), -6);
  assert.equal(E.registerGainDb(pts, 60), -2);
  assert.equal(E.registerGainDb(pts, 54), -4);
  assert.equal(E.registerGainDb(pts, 66), -1);
  assert.equal(E.registerGainDb(pts, 20), -6);
  assert.equal(E.registerGainDb(pts, 100), 0);
  assert.equal(E.registerGainDb(undefined, 60), 0);
  assert.equal(E.registerGainDb([[60, 3]], 10), 3);
});

test("registerGain is applied at note-on on a synth", () => {
  const patch = { kind: "synth", osc: [{ wave: "sine", phase: 0 }], ampEnv: { a: 0.001, d: 0, s: 1, r: 0.01 } };
  const notes = [{ start: 0, end: SR / 2, midi: 60, velocity: 1 }];
  const plain = E.renderSynth(patch, E.withRegisterGain(notes, undefined), SR, SR, 1, 120);
  const down = E.renderSynth(patch, E.withRegisterGain(notes, [["C4", -6]]), SR, SR, 1, 120);
  const ratio = rms(down, 0.1, 0.4) / rms(plain, 0.1, 0.4);
  assert.ok(Math.abs(ratio - E.dbToLin(-6)) < 0.01, String(ratio));
});

const project = makeProject();
const toneSfz = { kind: "sfz", sfz: "sfz/tone.sfz" };
const ctx = (warnings) => ({
  resolve: (inst) => inst, projectRoot: project, warnings, seed: 1, bpm: 120,
});
const hit = [{ start: 0, end: Math.round(0.1 * SR), midi: 60, velocity: 1, voice: "t" }];

test("sfz #define, #include and default_path resolve", () => {
  const warnings = [];
  const buf = E.renderSfz(toneSfz, [{ start: 0, end: SR, midi: 60, velocity: 1 }], SR, SR, project, warnings);
  assert.deepEqual(warnings, []);
  assert.ok(rms(buf, 0.2, 0.8) > 0.05);
});

test("successive renders in one process pick up edited WAVs, included regions and presets", t => {
  const root = makeProject({ "tone.json": toneSfz });
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const project = new E.Project(root);
  const theme = tinyTheme({
    tracks: [{ id: "pad", instrument: "preset:tone" }],
    layers: { bed: { tracks: ["pad"] } },
    states: { calm: { bars: 1, parts: { pad: [{ notes: [{ t: 0, d: 1, p: "C4" }] }] } } },
  });
  const ctx = { theme, presets: project.presets, projectRoot: root, sampleRate: SR, cacheDir: project.cacheDir, warnings: [] };
  const render = () => E.encodeWav(E.renderTheme(ctx).states[0].layers[0].buffer);
  const original = render();
  assert.ok(original.equals(render()));
  sineWav(join(root, "samples/tone.wav"), 1, 440);
  const swapped = render();
  assert.ok(!original.equals(swapped));
  writeFileSync(join(root, "sfz/parts/region.sfz"), "<region> sample=tone.wav pitch_keycenter=72\n");
  const retuned = render();
  assert.ok(!swapped.equals(retuned));
  writeJson(join(root, "presets/tone.json"), { ...toneSfz, gain: -12 });
  assert.ok(!retuned.equals(render()));
  assert.deepEqual(ctx.warnings, []);
});

test("a one-shot sfz kit lane rings for its sample, past the written note", () => {
  const warnings = [];
  const buf = E.renderKit({ kind: "kit", voices: { t: { instrument: toneSfz, note: 60 } } }, hit, Math.round(1.5 * SR), SR, ctx(warnings));
  assert.deepEqual(warnings, []);
  assert.ok(rms(buf, 0.5, 0.9) > 0.05, "still ringing at 0.5..0.9 s");
  assert.ok(rms(buf, 1.05, 1.5) < 1e-4, "silent once the 1 s sample has ended");
});

test("oneShot:false holds the note and then releases", () => {
  const buf = E.renderKit({ kind: "kit", voices: { t: { instrument: toneSfz, note: 60, oneShot: false } } }, hit, Math.round(1.5 * SR), SR, ctx([]));
  assert.ok(rms(buf, 0.02, 0.09) > 0.05, "sounds while held");
  assert.ok(rms(buf, 0.3, 0.9) < 1e-3, "released after the note");
});

test("the preset's release shortens a one-shot sample (how a ring control works)", () => {
  const long = E.renderKit({ kind: "kit", voices: { t: { instrument: toneSfz, note: 60 } } }, hit, SR, SR, ctx([]));
  const short = E.renderKit({ kind: "kit", voices: { t: { instrument: { ...toneSfz, release: 0.15 }, note: 60 } } }, hit, SR, SR, ctx([]));
  assert.ok(rms(short, 0.6, 0.9) < rms(long, 0.6, 0.9) * 0.01, "damped well before the sample ends");
  assert.ok(rms(short, 0, 0.03) > 0.5 * rms(long, 0, 0.03), "the attack is untouched");
});

test("sfz velocity crossfades follow xfin/xfout", () => {
  const r = { xfinVel: [0, 64], xfoutVel: [64, 127], xfinKey: [0, 0], xfoutKey: [127, 127], xfVelPower: true, xfKeyPower: true };
  const g = (v) => E.crossfadeGain(r, 60, v);
  assert.equal(g(64), 1);
  assert.equal(g(0), 0);
  assert.ok(g(32) > 0.6 && g(32) < 0.8, String(g(32)));
});

test("a real kit preset with sfz lanes renders a hit on every lane", { skip: !existsSync(join(ROOT, "sfz", "VSCO-2-CE")) && "VSCO-2-CE not linked" }, () => {
  const lib = new E.PresetLibrary(join(ROOT, "presets"), ROOT);
  const kit = lib.resolve("preset:kit-war");
  const warnings = [];
  const c = { resolve: (inst) => inst, projectRoot: ROOT, warnings, seed: 1, bpm: 120 };
  for (const lane of Object.keys(kit.voices)) {
    const midi = E.noteToMidi(kit.voices[lane].note ?? "C3");
    const buf = E.renderKit(kit, [{ start: 0, end: SR / 8, midi, velocity: 0.8, voice: lane }], SR, SR, c);
    assert.ok(rms(buf, 0, 0.3) > 1e-3, `lane ${lane} is silent`);
  }
  assert.deepEqual(warnings, []);
});
