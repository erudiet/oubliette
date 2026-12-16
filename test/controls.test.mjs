import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { E, makeProject, ROOT } from "./helpers.mjs";

const synth = (controls) => ({
  kind: "synth",
  description: "test",
  osc: [{ wave: "saw", level: 0.5 }],
  filter: { type: "lp", cutoff: 999 },
  ampEnv: { a: 0.01, d: 0.5, s: 0, r: 0.2 },
  controls,
});

const project = makeProject({
  "test/lin.json": synth({
    bright: { description: "b", default: 0.25, targets: [{ path: "filter.cutoff", from: 100, to: 1100 }] },
  }),
  "test/exp.json": synth({
    bright: { description: "b", default: 0.5, targets: [{ path: "filter.cutoff", from: 100, to: 10000, curve: "exp" }] },
    ring: { description: "r", default: 0, targets: [{ path: "ampEnv.d", from: 0.1, to: 1.0 }, { path: "osc[0].level", from: 0.2, to: 0.4 }] },
  }),
  "test/bad-path.json": synth({
    oops: { description: "o", default: 0.5, targets: [{ path: "nothing.here", from: 0, to: 1 }] },
  }),
  "drums/lane.json": synth({
    ring: { description: "r", default: 0.5, targets: [{ path: "ampEnv.d", from: 0.1, to: 1.1 }] },
  }),
  "drums/kit.json": {
    kind: "kit",
    description: "a kit",
    voices: {
      k: { instrument: "preset:lane", note: "C2", controls: { ring: 0.2 } },
      s: { instrument: "preset:lane", note: "D3" },
    },
    controls: {
      ring: { description: "every lane's ring", default: 0.5, targets: [{ path: "voices.k.controls.ring", from: 0, to: 1 }] },
    },
  },
});
const lib = new E.PresetLibrary(join(project, "presets"), project);

test("a linear control maps 0..1 onto from..to", () => {
  assert.equal(lib.resolve("preset:lin", { controls: { bright: 0.5 } }).filter.cutoff, 600);
  assert.equal(lib.resolve("preset:lin", { controls: { bright: 0 } }).filter.cutoff, 100);
  assert.equal(lib.resolve("preset:lin", { controls: { bright: 1 } }).filter.cutoff, 1100);
});

test("an exp control is geometric", () => {
  const p = lib.resolve("preset:exp", { controls: { bright: 0.5 } });
  assert.ok(Math.abs(p.filter.cutoff - 1000) < 1e-6, String(p.filter.cutoff));
});

test("an unset control takes its default, so the file's placeholder value never survives", () => {
  assert.equal(lib.resolve("preset:lin").filter.cutoff, 350);
  const p = lib.resolve("preset:exp");
  assert.ok(Math.abs(p.filter.cutoff - 1000) < 1e-6);
  assert.equal(p.ampEnv.d, 0.1);
  assert.equal(p.osc[0].level, 0.2);
});

test("one control can drive several targets, including array paths", () => {
  const p = lib.resolve("preset:exp", { controls: { ring: 1 } });
  assert.equal(p.ampEnv.d, 1.0);
  assert.equal(p.osc[0].level, 0.4);
});

test("metadata is stripped from the resolved patch", () => {
  const p = lib.resolve("preset:lin");
  assert.equal(p.controls, undefined);
  assert.equal(p.description, undefined);
});

test("an unknown control name is an error that lists the known ones", () => {
  assert.throws(() => lib.resolve("preset:lin", { controls: { brightness: 0.5 } }), /no control "brightness".*bright/);
});

test("a value outside 0..1 is clamped with a warning", () => {
  const warnings = [];
  const p = lib.resolve("preset:lin", { controls: { bright: 1.5 }, warnings });
  assert.equal(p.filter.cutoff, 1100);
  assert.match(warnings.join(), /outside 0\.\.1/);
});

test("a target path that does not exist in the preset is an error, even one key deep", () => {
  const p = makeProject({ "x/leaf.json": synth({ c: { description: "c", default: 0, targets: [{ path: "filter.cutof", from: 1, to: 2 }] } }) });
  assert.throws(() => new E.PresetLibrary(join(p, "presets"), p).resolve("preset:leaf"), /cutof/);
  assert.throws(() => lib.resolve("preset:bad-path"), /nothing/);
});

test("kit controls are applied into the lanes first, then each lane resolves with its own controls", () => {
  // kit default ring 0.5 overrides lane k's own ring 0.2
  const kit = lib.resolve("preset:kit");
  assert.ok(Math.abs(kit.voices.k.instrument.ampEnv.d - 0.6) < 1e-9, String(kit.voices.k.instrument.ampEnv.d));
  // lane s has no controls; its preset's default (0.5) applies
  assert.ok(Math.abs(kit.voices.s.instrument.ampEnv.d - 0.6) < 1e-9);
  const hot = lib.resolve("preset:kit", { controls: { ring: 1 } });
  assert.ok(Math.abs(hot.voices.k.instrument.ampEnv.d - 1.1) < 1e-9);
  assert.equal(hot.voices.k.controls, undefined);
});

test("validation reports unknown controls on a track", () => {
  const theme = {
    name: "t", bpm: 120, key: "D", phraseBars: 1,
    tracks: [{ id: "a", instrument: "preset:lin", controls: { nope: 0.4 } }],
    layers: { x: { tracks: ["a"] } },
    states: { s: { bars: 1, parts: { a: [{ notes: [{ t: 0, d: 1, p: "C4" }] }] } } },
  };
  const issues = E.validateTheme(theme, lib);
  assert.ok(issues.some((i) => i.level === "error" && i.path === "tracks[0].controls" && /nope/.test(i.message)), JSON.stringify(issues));
});

test("every preset in the library resolves at its defaults", () => {
  const real = new E.PresetLibrary(join(ROOT, "presets"), ROOT);
  assert.deepEqual(real.problems ?? [], []);
  for (const name of real.names()) assert.doesNotThrow(() => real.resolve(`preset:${name}`), name);
});
