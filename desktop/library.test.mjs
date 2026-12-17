import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { musicProject, ops, Project } from "../packages/engine/dist/index.js";
import { E, sineWav, tinyTheme, writeJson } from "../test/helpers.mjs";
import { readStem } from "./audio.js";
import { discover, example, inputsChanged, prepare, root, stems } from "./library.mjs";

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), "oubliette-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("discover project music and watch pack sources even after load errors", async t => {
  const dir = scratch(t);
  const names = ["themes/zone/a.theme.json", "packs/intro.pack.json", "out/packs/intro/manifest.json"];
  for (const name of [...names, "presets/harp.json", "out/render/summary.json", "themes/notes.md"]) {
    mkdirSync(join(dir, name, ".."), { recursive: true });
    writeFileSync(join(dir, name), "{}");
  }
  assert.deepEqual(discover(dir), names.map(name => join(dir, name)));
  const pack = join(dir, names[1]);
  writeFileSync(pack, JSON.stringify({ themes: ["../themes/zone/a.theme.json"] }));
  const watch = new Map();
  await assert.rejects(prepare(pack, { cwd: dir, watch }));
  assert.deepEqual([...watch.keys()], [pack, join(dir, names[0])]);
  assert.equal(inputsChanged(watch), false);
  rmSync(join(dir, names[0]));
  assert.equal(inputsChanged(watch), true);
  watch.clear();
  writeFileSync(pack, "{");
  await assert.rejects(prepare(pack, { cwd: dir, watch }), SyntaxError);
  writeJson(pack, {});
  assert.equal(inputsChanged(watch), true);
});

test("a configured game opens its packs first and keeps checkout scores out of the library", t => {
  const dir = scratch(t);
  const config = { themes: "music/source", packs: "music/collections", output: "game/assets" };
  writeFileSync(join(dir, "oubliette.json"), JSON.stringify(config));
  const names = ["music/collections/demo.pack.json", "music/source/level/a.theme.json", "game/assets/demo/manifest.json"];
  for (const name of [...names, "themes/other.theme.json", "game/assets/metadata.json"]) {
    mkdirSync(join(dir, name, ".."), { recursive: true });
    writeFileSync(join(dir, name), "{}");
  }
  assert.deepEqual(discover(root, musicProject(join(dir, "music"))), names.map(name => join(dir, name)));
});

test("preview audio matches a full export without writing masters or standalone mixes", async t => {
  const cwd = scratch(t);
  const theme = join(root, "test/fixtures/crypt.theme.json");
  const original = readFileSync(theme, "utf8");
  const single = await prepare(theme, { cwd });
  assert.equal(single.manifest.themes[0].name, "crypt");
  const watch = new Map();
  const preview = await prepare(example, { cwd, watch });
  assert.ok([...watch.keys()].some(path => path.endsWith("pad-crypt.json")));
  assert.ok(preview.files.has("crypt/states/explore/bed.wav"));
  assert.ok(preview.files.has("crypt/cues/hit.wav"));
  const state = preview.manifest.themes[0].states[0];
  assert.ok(!("mix" in state));
  assert.ok(!("master" in state.layers[0].file));
  const folder = dirname(preview.files.get("crypt/cues/hit.wav"));
  assert.ok(!existsSync(join(folder, "../mix")));
  assert.ok(!existsSync(join(folder, "../../masters")));

  const out = join(cwd, "export");
  ops.exportPackFile(new Project(root, undefined, cwd), example, { out });
  const exportedWatch = new Map();
  const exported = await prepare(join(out, "manifest.json"), { cwd, watch: exportedWatch });
  assert.equal(exported.files.size, preview.files.size);
  assert.ok(existsSync(join(out, exported.manifest.themes[0].states[0].mix.path)));
  for (const [name, path] of preview.files) {
    assert.ok(readFileSync(path).equals(readFileSync(exported.files.get(name))), name);
  }
  assert.equal(inputsChanged(exportedWatch), false);
  rmSync(exported.files.get("crypt/cues/hit.wav"));
  assert.equal(inputsChanged(exportedWatch), true);
  assert.equal(readFileSync(theme, "utf8"), original);
});

test("reopen a pack, reuse unedited tracks, and recover from a broken preview", async t => {
  const cwd = scratch(t);
  const file = join(cwd, "theme.json"), pack = join(cwd, "pack.json");
  const theme = tinyTheme();
  writeJson(file, theme);
  writeJson(pack, { name: "test", title: "Test", themes: ["theme.json"] });
  const messages = [];
  const options = { cwd, progress: message => messages.push(message) };
  const first = await prepare(file, options);
  assert.ok(messages.some(m => m.startsWith("Preparing audio")));
  messages.length = 0;
  const second = await prepare(pack, options);
  assert.deepEqual(second, first);
  assert.ok(messages.some(m => m.includes("cached audio")));
  assert.ok(!messages.some(m => m.startsWith("Preparing audio")));

  messages.length = 0;
  theme.states.calm.parts.pad[0].notes[0].p = "B2";
  writeJson(file, theme);
  const changed = await prepare(pack, options);
  assert.deepEqual(messages.filter(m => m.startsWith("Rendering track")), ["Rendering track · pad"]);
  const item = "tiny/states/calm/bed.wav";
  assert.notEqual(changed.files.get(item), first.files.get(item));
  const original = readFileSync(changed.files.get(item));
  writeFileSync(changed.files.get(item), "truncated");
  const repaired = await prepare(pack, options);
  assert.ok(original.equals(readFileSync(repaired.files.get(item))));
  writeJson(pack, { name: "test", title: "Test", themes: ["theme.json"], sampleRate: 44100 });
  const resampled = await prepare(pack, options);
  assert.equal(resampled.manifest.sampleRate, 44100);
  assert.equal(readFileSync(resampled.files.get(item)).readUInt32LE(24), 44100);
});

test("a pack lists every theme but only prepares the selected theme", async t => {
  const cwd = scratch(t);
  const pack = join(cwd, "pack.json");
  const names = ["first", "second"];
  for (const name of names) writeJson(join(cwd, name + ".json"), tinyTheme({ name }));
  writeJson(pack, { name: "test", title: "Test", themes: names.map(name => name + ".json") });
  for (const name of names) {
    const result = await prepare(pack, { cwd, themeName: name });
    assert.deepEqual(result.choices.map(t => t.name), names);
    assert.deepEqual(result.manifest.themes.map(t => t.name), [name]);
    assert.ok([...result.files.keys()].every(path => path.startsWith(name + "/")));
  }
  const messages = [];
  const reopened = await prepare(pack, { cwd, progress: m => messages.push(m) });
  assert.equal(reopened.manifest.themes[0].name, "first");
  assert.ok(messages.some(m => m.includes("cached audio")));
});

test("a cache hit watches SFZ includes and missing, replaced or retuned samples", async t => {
  const cwd = scratch(t);
  const file = join(cwd, "theme.json");
  const sfz = join(cwd, "tone.sfz");
  const region = join(cwd, "region.sfz"), sample = join(cwd, "tone.wav");
  writeFileSync(sfz, '#include "region.sfz"\n');
  writeFileSync(region, "<region> sample=tone.wav pitch_keycenter=60\n");
  writeJson(file, tinyTheme({
    tracks: [{ id: "pad", instrument: { kind: "sfz", sfz } }],
    layers: { bed: { tracks: ["pad"] } },
    states: { calm: { bars: 1, parts: { pad: [{ notes: [{ t: 0, d: 1, p: "C4" }] }] } } },
  }));
  const first = await prepare(file, { cwd });
  assert.match(first.warnings.join(" "), /missing/);
  const watch = new Map();
  assert.deepEqual(await prepare(file, { cwd, watch }), first);
  assert.ok(watch.has(sfz) && watch.has(region) && watch.has(sample));
  assert.equal(inputsChanged(watch), false);
  sineWav(sample, 0.5, 220);
  utimesSync(sample, 1729000000, 1729000000);
  assert.equal(inputsChanged(watch), true);
  watch.clear();
  const repaired = await prepare(file, { cwd, watch });
  assert.doesNotMatch(repaired.warnings.join(" "), /missing|silent/);
  const audio = result => readFileSync(result.files.get("tiny/states/calm/bed.wav"));
  const low = audio(repaired);
  assert.equal(inputsChanged(watch), false);

  // Replace the audio while keeping its name, length and modification time.
  sineWav(sample, 0.5, 440);
  utimesSync(sample, 1729000000, 1729000000);
  assert.equal(inputsChanged(watch), true);
  watch.clear();
  const high = audio(await prepare(file, { cwd, watch }));
  assert.ok(!low.equals(high), "neither the preview nor the track cache can return the old samples");
  writeFileSync(region, "<region> sample=tone.wav pitch_keycenter=72\n");
  assert.equal(inputsChanged(watch), true);
  assert.ok(!high.equals(audio(await prepare(file, { cwd }))));
});

test("the player transfers PCM without copying header or loop metadata into the samples", async () => {
  const audio = E.makeBuffer(3, 48000);
  audio.left.set([1, 0, -1]);
  audio.right.set([0, -1, 1]);
  const bytes = E.encodeWav(audio, 16, { loop: [0, 3] }).buffer;
  const file = { frames: 3, path: "bed.wav" };
  const pcm = await readStem({ sampleRate: 48000 }, file, bytes);
  assert.equal(pcm.buffer, bytes);
  assert.deepEqual([...pcm], [32767, 0, 0, -32767, -32767, 32767]);
  const ctx = { sampleRate: 48000, decodeAudioData: async () => ({
    length: 3, numberOfChannels: 2, getChannelData: ch => ch ? audio.right : audio.left,
  }) };
  assert.deepEqual([...await readStem(ctx, file, E.encodeWav(audio, 24).buffer)], [32767, 0, 0, -32768, -32768, 32767]);
});

test("the player includes ring-outs and rejects audio outside the export", t => {
  const dir = scratch(t);
  const score = join(dir, "score");
  mkdirSync(score);
  for (const name of ["bed.wav", "bed.exits.wav"]) writeFileSync(join(score, name), "");
  const layer = { file: { path: "bed.wav" }, exits: { path: "bed.exits.wav" } };
  const manifest = { format: "oubliette-pack", version: 3, sampleRate: 48000, themes: [{
    director: { start: "a" }, states: [{ name: "a", layers: [layer] }], cues: [],
  }] };
  assert.equal(stems(manifest, score).size, 2);
  writeFileSync(join(dir, "outside.wav"), "");
  layer.file.path = "../outside.wav";
  assert.throws(() => stems(manifest, score), /Invalid stem/);
  if (process.platform !== "win32") {
    symlinkSync("../outside.wav", join(score, "link.wav"));
    layer.file.path = "link.wav";
    assert.throws(() => stems(manifest, score), /Invalid stem/);
  }
});
