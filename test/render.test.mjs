import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { E, SR, renderCtx, tempDir, tinyTheme } from "./helpers.mjs";

const digest = (buf) => createHash("sha256").update(E.encodeWav(buf, 24)).digest("hex");

test("rendering is deterministic: the same theme gives the same samples twice", () => {
  const theme = tinyTheme();
  const a = E.renderTheme(renderCtx(theme), { target: -18 });
  const b = E.renderTheme(renderCtx(theme), { target: -18 });
  for (let i = 0; i < a.states.length; i++) {
    for (let j = 0; j < a.states[i].layers.length; j++) {
      assert.equal(digest(a.states[i].layers[j].buffer), digest(b.states[i].layers[j].buffer), `${a.states[i].name}/${a.states[i].layers[j].name}`);
    }
    assert.equal(a.states[i].gainDb, b.states[i].gainDb);
  }
});

test("the stem cache returns exactly what a fresh render does", () => {
  const theme = tinyTheme();
  const cacheDir = tempDir("cache");
  const fresh = E.renderTheme(renderCtx(theme), {});
  const first = E.renderTheme(renderCtx(theme, { cacheDir }), {});
  const second = E.renderTheme(renderCtx(theme, { cacheDir }), {});
  assert.equal(first.cached, 0);
  assert.equal(second.rendered, 0);
  for (let i = 0; i < fresh.states.length; i++) {
    for (let j = 0; j < fresh.states[i].layers.length; j++) {
      assert.equal(digest(second.states[i].layers[j].buffer), digest(fresh.states[i].layers[j].buffer));
      assert.equal(digest(second.states[i].layers[j].lead ?? E.makeBuffer(0, SR)), digest(fresh.states[i].layers[j].lead ?? E.makeBuffer(0, SR)));
    }
  }
});

test("a different seed gives different audio", () => {
  const a = E.renderTheme(renderCtx(tinyTheme()), { only: ["calm"] });
  const b = E.renderTheme(renderCtx(tinyTheme({ seed: 4 })), { only: ["calm"] });
  assert.notEqual(digest(a.states[0].layers[0].buffer), digest(b.states[0].layers[0].buffer));
});

test("loopRate rounds a modulation rate to whole cycles per loop", () => {
  assert.equal(E.loopRate(0.3, 10), 0.3);
  assert.equal(E.loopRate(0.33, 10), 0.3);
  assert.equal(E.loopRate(0.01, 10), 0.1); // at least one cycle
  assert.equal(E.loopRate(-0.33, 10), -0.3);
  assert.equal(E.loopRate(0.33, undefined), 0.33);
});

test("loops close: every stem's end continues seamlessly into its start", () => {
  // chorus, tremolo, a delay and an FDN reverb all run across the loop point
  const rt = E.renderTheme(renderCtx(tinyTheme()), {});
  const report = E.auditTheme(rt, { outDir: tempDir("audit") });
  assert.ok(report.loops.length >= 3);
  for (const l of report.loops) assert.ok(l.ok && l.closureDb < -60, `${l.state}/${l.layer}: ${l.closureDb} dB`);
});

test("a frequency shifter on a shift lane turns a whole number of times per pass, so its loop closes", () => {
  const theme = tinyTheme();
  theme.tracks.find((t) => t.id === "pad").fx = [{ type: "freqShift", hz: 0, mix: 0.5 }];
  // 8 beats at 120 bpm: the lane's area is -1.7 cycles, which is not a whole number
  theme.states.calm.automation = { pad: [{ target: "shift", curve: "lin", points: [{ at: 0, v: 0 }, { at: 4, v: -0.85 }, { at: 8, v: 0 }] }] };
  const rt = E.renderTheme(renderCtx(theme), { only: ["calm"] });
  const report = E.auditTheme(rt, { outDir: tempDir("audit") });
  for (const l of report.loops) assert.ok(l.ok && l.closureDb < -60, `${l.state}/${l.layer}: ${l.closureDb} dB`);
});

test("a loop's tail and the audio after the loop end continue the last pass", () => {
  const rt = E.renderTheme(renderCtx(tinyTheme()), { only: ["calm"] });
  const s = rt.states[0];
  assert.equal(s.length, 2 * 4 * 24000);
  assert.ok(s.tail > 0 && s.tail <= 48000);
  for (const l of s.layers) assert.equal(l.buffer.length, s.length + s.tail);
});

test("validation: lanes in a loop must return to their start; states are whole phrases; one-shots need next", () => {
  const theme = tinyTheme({ phraseBars: 2 });
  theme.states.calm.automation = { pad: [{ target: "cutoff", points: [{ at: 0, v: 400 }, { at: 8, v: 2000 }] }] };
  theme.states.fight.bars = 1;
  delete theme.states.win.next;
  const issues = E.validateTheme(theme).filter((i) => i.level === "error");
  const paths = issues.map((i) => i.path);
  assert.ok(paths.includes("states.calm.automation.pad[0]"), JSON.stringify(issues));
  assert.ok(paths.includes("states.fight.bars"));
  assert.ok(paths.includes("states.win.next"));
});

test("validation warns when a beat is not a whole number of samples, and suggests tempos", () => {
  const issues = E.validateTheme(tinyTheme({ bpm: 97 }));
  const w = issues.find((i) => i.path === "bpm");
  assert.ok(w && w.level === "warning" && /96/.test(w.message), JSON.stringify(w));
  assert.equal(E.validateTheme(tinyTheme()).filter((i) => i.level === "error").length, 0);
});
