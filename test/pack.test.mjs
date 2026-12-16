// End to end on the fixture theme: validate, render, audit, export; then the
// manifest's timing against the files it describes.
import { before, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { E, FIXTURES, ROOT, tempDir } from "./helpers.mjs";

const project = new E.Project(ROOT);
const out = tempDir("e2e");
let manifest, exported;

before(() => {
  exported = E.ops.exportPackFile(project, join(FIXTURES, "pack.json"), { out: join(out, "pack"), cache: false });
  manifest = JSON.parse(readFileSync(join(out, "pack", "manifest.json"), "utf8"));
});

test("the fixture theme and pack validate cleanly", () => {
  for (const f of ["crypt.theme.json", "pack.json"]) {
    const r = E.ops.validateFile(project, join(FIXTURES, f));
    assert.ok(r.ok, JSON.stringify(r.errors));
    assert.deepEqual(r.warnings, []);
  }
});

test("render writes a preview, stems and cues", () => {
  const r = E.ops.renderThemeFile(project, join(FIXTURES, "crypt.theme.json"), { out: join(out, "render"), only: ["explore", "hit"] });
  assert.deepEqual(r.states.map((s) => s.name), ["explore"]);
  assert.equal(r.cues.length, 1);
  const pv = E.decodeWav(readFileSync(join(r.outDir, "explore.wav")));
  assert.ok(pv.length > 2 * 480000, "a loop preview plays the loop twice");
  assert.ok(Math.abs(r.states[0].lufs - -16) < 0.2);
});

test("audit plays every move and finds no clicks, cut tails or open loops", () => {
  const r = E.ops.auditThemeFile(project, join(FIXTURES, "crypt.theme.json"), { out: join(out, "audit") });
  assert.equal(r.moves.filter((m) => !m.handover).length, 6);
  assert.ok(r.moves.some((m) => m.handover && m.from === "victory" && m.to === "explore"));
  for (const m of r.moves) {
    assert.ok(m.clickDb <= 12, `${m.from}->${m.to} seam ${m.clickDb} dB`);
    assert.deepEqual(m.cutTails, []);
    assert.ok(readFileSync(join(r.outDir, m.file)).length > 44);
  }
  for (const l of r.loops) assert.ok(l.ok, `${l.state}/${l.layer} ${l.closureDb}`);
  // every stem and cue starts from silence without a step
  assert.equal(r.entries.length, manifest.themes[0].states.reduce((n, s) => n + s.layers.length, 0) + manifest.themes[0].cues.length);
  for (const e of r.entries) assert.ok(e.ok, `${e.stem} starts with a step of ${e.stepDb} dB (${e.levelDb} dBFS)`);

  // director scenarios: the built-ins plus the theme's own
  const sc = Object.fromEntries(r.scenarios.map((s) => [s.name, s]));
  assert.deepEqual(Object.keys(sc).sort(), ["ambush", "fight-then-victory", "flicker", "ladder-combat", "ladder-explore", "short-fight", "swell"]);
  for (const s of r.scenarios) {
    assert.ok(readFileSync(join(r.outDir, s.file)).length > 44);
    assert.deepEqual(s.problems, [], `${s.name}: ${s.problems}`);
  }
  // combat lingers 8 s, so the flicker's lulls (3, 6 s) never drop it: one fight, entered once
  assert.equal(sc.flicker.counts.entrances.combat, 1);
  assert.equal(sc.flicker.counts.stateChanges, 2);
  assert.equal(sc["fight-then-victory"].counts.entrances.victory, 1);
  assert.deepEqual(sc["fight-then-victory"].timeline.filter((a) => a.type === "enter").map((a) => a.state), ["explore", "combat", "victory", "explore"]);
  // the ambush fires hit twice inside its 20 s cooldown: once heard, then skipped twice (fire and transition)
  assert.equal(sc.ambush.counts.stingers, 1);
  assert.equal(sc.ambush.counts.cuesSkipped, 2);
  // swell: a layer switches while a transition is under way (scheduled, or its source still fading out)
  const swell = sc.swell.timeline;
  const spans = swell.filter((a) => a.type === "schedule").map((a) => [a.frame, Math.max(a.plan.destStart, a.plan.boundary + a.plan.sourceFadeFrames)]);
  assert.ok(swell.some((a) => a.type === "layer" && spans.some(([f, t]) => a.frame >= f && a.frame < t)), "a layer switch during a transition");
  // ladders: each state alone, intensity stepped through its thresholds. Combat's drums
  // wait for a bar (2.5 s at 96 bpm) and come in under a one-beat pickup that lands on it.
  const bar = (60 / 96) * 4;
  assert.equal(sc["ladder-combat"].timeline[0].state, "combat");
  const drums = sc["ladder-combat"].switches;
  assert.deepEqual(drums.map((w) => [w.layer, w.on, w.at, w.outcome]), [["drums", true, "bar", "done"], ["drums", false, "bar", "done"]]);
  for (const w of drums) assert.ok(Math.abs(w.boundary / bar - Math.round(w.boundary / bar)) < 1e-3, `boundary ${w.boundary} on a bar`);
  assert.equal(drums[0].cue.cue, "lift");
  assert.ok(Math.abs(drums[0].boundary - drums[0].cue.start - 60 / 96) < 1e-3, "the pickup lands on the boundary");
  assert.deepEqual(sc["ladder-explore"].switches.map((w) => [w.layer, w.on, w.at]), [["melody", true, "now"], ["melody", false, "now"]]);
});

test("short stays: only a fall that comes too soon is flagged", () => {
  const dt = { samplesPerBeat: 100, beatsPerBar: 4, phraseBars: 2, states: [{ name: "a", loop: true }, { name: "b", loop: true }, { name: "w", loop: false }] };
  const enter = (frame, state) => ({ frame, type: "enter", state });
  const move = (frame, id, why) => [{ frame, type: "schedule", id, why }, { frame, type: "commit", id }];
  const actions = [
    enter(0, "a"), ...move(100, 1, "rise"), enter(200, "b"), // opening stay ended by a rise: never flagged
    ...move(300, 2, "fall"), enter(400, "a"), // b fell after 200 frames < phrase 800: flagged
    ...move(500, 3, "rise"), enter(600, "w"), ...move(700, 4, "handover"), enter(800, "b"), // one-shot handover: not flagged
    ...move(2000, 5, "fall"), enter(2100, "a"), // b fell after a whole phrase: fine
  ];
  assert.deepEqual(E.shortStays({ actions, frames: 3000 }, dt, 100), [{ state: "b", to: "a", seconds: 2 }]);
});

test("manifest: header and loudness", () => {
  assert.equal(manifest.format, "oubliette-pack");
  assert.equal(manifest.version, 3);
  assert.equal(manifest.sampleRate, 48000);
  assert.equal(manifest.preRoll, 9375);
  assert.equal(manifest.preRoll, Math.round((48000 * 25) / 128));
  assert.equal(manifest.postRoll, 256);
  assert.equal(manifest.mixBlock, 512);
  assert.deepEqual(manifest.loudness, { target: -18, ceiling: -1, unit: "LUFS" });
  for (const s of manifest.themes[0].states) {
    assert.ok(Math.abs(s.loudness.lufs - -18) < 0.1 || exported.notes.some((n) => n.includes(s.name)), `${s.name} at ${s.loudness.lufs}`);
    assert.ok(s.loudness.peakDb <= -1 + 1e-9);
  }
});

test("manifest: state timing in frames and beats matches the files", () => {
  const t = manifest.themes[0];
  assert.equal(t.samplesPerBeat, 30000);
  for (const s of t.states) {
    assert.equal(s.beats, s.bars * t.beatsPerBar);
    assert.equal(s.frames, Math.round(s.beats * t.samplesPerBeat));
    for (const l of s.layers) {
      const f = l.file;
      const data = readFileSync(join(out, "pack", f.path));
      const wav = E.decodeWav(data);
      assert.equal(wav.length, f.frames, f.path);
      assert.equal(f.frames, manifest.preRoll + f.introFrames + s.frames + f.tailFrames + manifest.postRoll);
      assert.equal(f.preRoll, manifest.preRoll);
      for (let i = 0; i < f.preRoll; i++) assert.ok(wav.left[i] === 0 && wav.right[i] === 0, `pre-roll not silent at ${i}`);
      if (s.loop) {
        assert.ok(f.introFrames === 0 || f.introFrames === s.frames, `${f.path}: first pass ${f.introFrames}`);
        assert.equal(f.loopStart, manifest.preRoll + f.introFrames);
        assert.equal(f.loopEnd - f.loopStart, s.frames);
        assert.deepEqual(E.readWavLoop(data), [f.loopStart, f.loopEnd]);
      } else {
        assert.equal(f.introFrames, 0);
        assert.equal(f.loopStart, undefined);
        assert.equal(E.readWavLoop(data), undefined);
      }
      const master = E.decodeWav(readFileSync(join(out, "pack", f.master)));
      assert.equal(master.length, f.introFrames + s.frames + f.tailFrames);
      assert.equal(master.left[1000].toFixed(3), wav.left[f.preRoll + 1000].toFixed(3), "master and conductor file hold the same audio");
    }
    const mix = E.decodeWav(readFileSync(join(out, "pack", s.mix.path)));
    assert.equal(mix.length, s.mix.frames);
    if (s.loop) {
      assert.equal(s.mix.loopEnd - s.mix.loopStart, s.frames);
      assert.equal(mix.length, s.mix.loopEnd);
      assert.ok(s.mix.loopStart === 0 || s.mix.loopStart === s.frames);
    }
  }
});

test("loop stems start with a clean first pass that runs on into the loop", () => {
  const t = manifest.themes[0];
  const explore = t.states.find((s) => s.name === "explore");
  const withIntro = explore.layers.filter((l) => l.file.introFrames > 0);
  assert.ok(withIntro.length > 0, "the fixture's explore has a first pass");
  let coldLoopSteps = 0;
  for (const l of withIntro) {
    const f = l.file;
    const wav = E.decodeWav(readFileSync(join(out, "pack", f.path)));
    const from = (a) => ({ left: wav.left.slice(a), right: wav.right.slice(a), length: wav.length - a, sampleRate: 48000 });
    // the first pass starts from silence; the loop's own head, started cold, would not
    assert.ok(E.entryStep(from(f.preRoll)).stepDb <= 12, `${f.path}: first pass starts with a step`);
    if (E.entryStep(from(f.loopStart)).stepDb > 12) coldLoopSteps++;
    // and the seam between the first pass and the loop is no louder than the waveform around it
    let jump = 0, norm = 0;
    for (let i = f.loopStart - 200; i < f.loopStart + 200; i++) {
      const d = Math.abs(wav.left[i] - wav.left[i - 1]);
      if (Math.abs(i - f.loopStart) <= 1) jump = Math.max(jump, d); else norm = Math.max(norm, d);
    }
    assert.ok(jump <= norm * 2 + 1e-4, `${f.path}: seam into the loop ${jump} vs ${norm}`);
  }
  assert.ok(coldLoopSteps > 0, "the check catches a loop head started from silence");
});

test("entry check: a stem that starts mid-waveform fails, one that starts from silence passes", () => {
  const sr = 48000, n = 4800;
  const mk = (phase) => {
    const b = { left: new Float32Array(n), right: new Float32Array(n), length: n, sampleRate: sr };
    for (let i = 0; i < n; i++) b.left[i] = b.right[i] = 0.2 * Math.sin(2 * Math.PI * 110 * i / sr + phase);
    return b;
  };
  assert.ok(E.entryStep(mk(0)).stepDb <= 12, "a sine from zero phase");
  const mid = E.entryStep(mk(2));
  assert.ok(mid.stepDb > 12 && mid.levelDb > -60, `a sine from mid-cycle: ${JSON.stringify(mid)}`);
  // too quiet to hear
  assert.ok(E.entryStep(mk(2), -60).levelDb <= -60);
});

test("conductor: a voice that enters part-way ramps in on the next mix block; one at the top plays the first pass", () => {
  const sr = 48000, L = 4096, intro = L;
  // first pass = 1, loop = 2, tail = 3
  const buf = { left: new Float32Array(intro + L + 1024), right: new Float32Array(intro + L + 1024), length: intro + L + 1024, sampleRate: sr };
  buf.left.fill(1, 0, intro); buf.left.fill(2, intro, intro + L); buf.left.fill(3, intro + L);
  buf.right.set(buf.left);
  const stem = { intro, length: L, loop: true };
  const v = (start, offset, extra = {}) => ({ label: "x", buf, gainDb: 0, stem, start, offset, env: () => 1, ...extra });
  // from the top: the first pass, then the loop
  let o = E.mix([v(0, 0)], 0, 3 * L, sr);
  assert.equal(o.left[10], 1);
  assert.equal(o.left[L + 10], 2);
  assert.equal(o.left[2 * L + 10], 2);
  // exits at the end of its first pass: the tail follows the first pass
  o = E.mix([v(0, 0, { exitAt: L })], 0, 2 * L, sr);
  assert.equal(o.left[L - 1], 1);
  assert.equal(o.left[L + 10], 3);
  // part-way (offset 100, starting at frame 700): the loop, silent to frame 1024, then a 512-frame ramp
  o = E.mix([v(700, 100)], 0, 3000, sr);
  assert.equal(o.left[699], 0);
  assert.equal(o.left[1023], 0);
  assert.equal(o.left[1024], 0);
  assert.ok(Math.abs(o.left[1024 + 256] - 2 * 0.5) < 1e-6);
  assert.equal(o.left[1536 + 10], 2);
  assert.equal(E.stemFrame(stem, 5000, 100), intro + (5000 % L));
  assert.equal(E.stemFrame(stem, -10, 0), -10);
  assert.equal(E.entryRampStart(1024, 3), 1024);
  assert.equal(E.entryRampStart(1025, 3), 1536);
  assert.equal(E.entryRampStart(700, 0), undefined);
});

test("manifest: cues, landings and transitions", () => {
  const t = manifest.themes[0];
  const rise = t.cues.find((c) => c.name === "rise");
  assert.equal(rise.kind, "bridge");
  assert.equal(rise.landingBeat, 4);
  assert.equal(rise.landingFrame, 120000);
  assert.equal(rise.file.frames, manifest.preRoll + rise.frames + rise.tailFrames + manifest.postRoll);
  const hit = t.cues.find((c) => c.name === "hit");
  assert.equal(hit.landingFrame, 0);
  const names = t.states.map((s) => s.name);
  for (const a of names) for (const b of names) if (a !== b) assert.ok(t.transitions.moves[a][b], `${a}->${b}`);
  assert.equal(t.transitions.moves.explore.combat.bridge, "rise");
  assert.equal(t.transitions.default.leave, "bar");
  assert.equal(hit.cooldown, 20);
  assert.equal(rise.cooldown, 0);
});

test("manifest: the director model is the manifest itself", () => {
  const t = manifest.themes[0];
  const combat = t.states.find((s) => s.name === "combat");
  assert.deepEqual(combat.director, { priority: 2, minBars: 2, linger: 8, enterDelay: 0 });
  assert.deepEqual(t.director, { start: "explore", intensityRise: 0.5, intensityFall: 0.08, hysteresis: 0.05, stingerCooldown: 20 });
  const r = E.runDirector(t, { sampleRate: manifest.sampleRate, duration: 20, events: [{ at: 1, request: "combat" }, { at: 3, request: "explore" }] });
  assert.deepEqual(r.actions.filter((a) => a.type === "enter").map((a) => a.state), ["explore", "combat", "explore"]);
});

test("manifest: self-contained, no reference to the source theme", () => {
  const text = JSON.stringify(manifest);
  for (const s of ["preset:", ".theme.json", "fixtures", "seed", ROOT]) assert.ok(!text.includes(s), s);
});

test("manifest scenarios: the audit's, and the director on the manifest plays them as the audit did", () => {
  const t = manifest.themes[0];
  const audit = E.ops.auditThemeFile(project, join(FIXTURES, "crypt.theme.json"), { out: join(out, "audit-m"), target: -18 });
  assert.deepEqual(t.scenarios.map((s) => [s.name, s.builtIn]), audit.scenarios.map((s) => [s.name, s.builtIn]));
  for (const sc of t.scenarios) {
    const { actions } = E.runDirector(t, { sampleRate: manifest.sampleRate, duration: sc.duration, intensity: sc.intensity, start: sc.start, events: sc.events });
    const fromAudit = audit.scenarios.find((s) => s.name === sc.name).timeline.map(({ time, ...a }) => a);
    assert.deepEqual(JSON.parse(JSON.stringify(actions)), JSON.parse(JSON.stringify(fromAudit)), sc.name);
  }
  assert.ok(existsSync(join(out, "pack", "masters", ".gdignore")));
});

test("export is byte-for-byte reproducible", () => {
  const again = E.ops.exportPackFile(project, join(FIXTURES, "pack.json"), { out: join(out, "again"), cache: false });
  assert.equal(again.outDir, join(out, "again"));
  const t = manifest.themes[0];
  for (const rel of ["manifest.json", t.states[0].layers[0].file.path, t.cues[0].file.path, t.states[0].mix.path]) {
    assert.ok(readFileSync(join(out, "pack", rel)).equals(readFileSync(join(out, "again", rel))), rel);
  }
});

test("validation: layer switches wait for a known boundary and land a stinger", () => {
  const theme = JSON.parse(readFileSync(join(FIXTURES, "crypt.theme.json"), "utf8"));
  const issues = (t) => E.validateTheme(t, project.presets);
  assert.deepEqual(issues(theme).filter((i) => i.level !== "info"), []);
  const drums = () => theme.states.combat.layers.drums;
  const at = (l) => issues(theme).filter((i) => i.path.startsWith("states.combat.layers.drums")).map((i) => [i.level, i.path]);
  Object.assign(drums(), { at: "loop" });
  assert.deepEqual(at(), [["error", "states.combat.layers.drums.at"]]);
  Object.assign(drums(), { at: "bar", enterCue: "nowhere" });
  assert.deepEqual(at(), [["error", "states.combat.layers.drums.enterCue"]]);
  Object.assign(drums(), { enterCue: "lift", exitCue: "rise" });
  assert.deepEqual(at(), [["error", "states.combat.layers.drums.exitCue"]]);
  delete drums().exitCue;
  // a hard entry anywhere in the bar is allowed, with a warning
  Object.assign(drums(), { at: "now" });
  assert.deepEqual(at(), [["warning", "states.combat.layers.drums.fadeIn"]]);
});
