// Ring-outs: a loop left on a boundary with no fade stops playing there and
// rings out. The ring-out's render must be the loop itself up to the
// boundary, and nothing may start after it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { E, ROOT, SR, renderCtx, rms, tempDir, tinyTheme, writeJson } from "./helpers.mjs";

const digest = (buf) => createHash("sha256").update(E.encodeWav(buf, 24)).digest("hex");
const ringing = (over = {}) => tinyTheme({
  transitions: [
    { from: "*", to: "*", leave: "bar", fadeOut: 0 },
    { from: "fight", to: "calm", leave: "phrase", fadeOut: 0 },
    { from: "calm", to: "fight", leave: "beat", fadeOut: 0 },
  ],
  ...over,
});

test("the exit grid of a state is the finest boundary a move rings out from", () => {
  const theme = ringing();
  assert.equal(E.exitGrid(theme, "calm"), "beat");
  assert.deepEqual(E.exitBeats(theme, "calm"), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(E.exitGrid(theme, "fight"), "bar");
  assert.deepEqual(E.exitBeats(theme, "fight"), []); // one bar: its only boundary is the loop's end
  assert.equal(E.exitGrid(theme, "win"), undefined); // a one-shot rings out from its end only
  assert.equal(E.exitGrid(tinyTheme(), "calm"), undefined); // every move fades
});

test("a ring-out continues the loop exactly, then only rings", () => {
  const rt = E.renderTheme(renderCtx(ringing()), { exits: true });
  const calm = rt.states.find((s) => s.name === "calm");
  assert.equal(calm.exitGrid, "beat");
  for (const l of calm.layers) {
    assert.equal(l.exits.length, 7);
    for (const x of l.exits) {
      // what the exit render played before the boundary is the loop, to the sample
      for (let i = 0; i < x.lead.length; i++) {
        const k = x.frame - x.lead.length + i;
        assert.equal(x.lead.left[i], l.buffer.left[k], `${l.name} beat ${x.beat} @${i}`);
        assert.equal(x.lead.right[i], l.buffer.right[k]);
      }
      assert.ok(x.buffer.length <= calm.tail + 1 || x.buffer.length <= SR);
    }
  }
  // the pluck stops on beat 4: its ring-out dies away, where the loop goes on to its next note
  const top = calm.layers.find((l) => l.name === "top");
  const x = top.exits.find((e) => e.beat === 4);
  const loopAfter = { ...top.buffer, left: top.buffer.left.subarray(x.frame), right: top.buffer.right.subarray(x.frame), length: top.buffer.length - x.frame };
  assert.ok(rms(x.buffer, 0.6, 0.9) < 0.25 * rms(loopAfter, 0.6, 0.9), "the ring-out decays");
  assert.ok(rms(x.buffer, 0, 0.05) > 0, "it rings at first");
  // without `exits` nothing extra is rendered
  assert.equal(E.renderTheme(renderCtx(ringing()), {}).states[0].layers[0].exits, undefined);
});

test("ring-outs come out of the stem cache, and from other processes, bit for bit", () => {
  const theme = ringing();
  const fresh = E.renderTheme(renderCtx(theme), { exits: true });
  const cacheDir = tempDir("ring-cache");
  let jobs = 0;
  const warmed = E.renderTheme(renderCtx(theme, { cacheDir }), {
    exits: true,
    prewarm: (j) => { jobs = j.reduce((n, x) => n + x.missing.length, 0); E.prewarmer(ROOT, cacheDir, SR)(theme, j); },
  });
  assert.ok(jobs > 14, "the missing renders were listed");
  assert.equal(warmed.rendered, 0, "every stem came from the cache the workers filled");
  for (const [i, s] of fresh.states.entries()) {
    for (const [j, l] of s.layers.entries()) {
      assert.equal(digest(warmed.states[i].layers[j].buffer), digest(l.buffer));
      for (const [k, x] of (l.exits ?? []).entries()) assert.equal(digest(warmed.states[i].layers[j].exits[k].buffer), digest(x.buffer));
    }
  }
});

test("a move with no fade plays the loop to the boundary, then its ring-out, with no fade", () => {
  const rt = E.renderTheme(renderCtx(ringing()), { exits: true });
  const calm = rt.states.find((s) => s.name === "calm");
  const top = calm.layers.find((l) => l.name === "top");
  const B = top.exits[2].frame; // beat 3
  const v = { label: "top", ...E.layerStem(calm, top), gainDb: 0, start: 0, offset: 0, exitAt: B, ring: E.ringOf(calm, top, 0, 0, B), env: () => 1 };
  const out = E.mix([v], 0, B + SR, SR);
  const stem = E.layerStem(calm, top).buf;
  for (const i of [0, 100, B - 1]) assert.equal(out.left[i], stem.left[i]);
  for (const i of [0, 1, 4000]) assert.equal(out.left[B + i], top.exits[2].buffer.left[i] ?? 0);
  // a pass later the same boundary rings out the same way; the loop's end uses the tail
  assert.equal(E.ringOf(calm, top, 0, 0, calm.length + B), top.exits[2].buffer);
  assert.equal(E.ringOf(calm, top, 0, 0, calm.length), undefined);
});

test("export writes one ring-out file per layer, and the audit finds every join clean", () => {
  const dir = tempDir("ring-pack");
  const theme = ringing({ name: "ringing", tail: 4 });
  writeJson(join(dir, "ringing.theme.json"), theme);
  writeJson(join(dir, "pack.json"), { name: "ring-pack", title: "Ring", themes: ["ringing.theme.json"] });
  const project = new E.Project(ROOT);
  E.ops.exportPackFile(project, join(dir, "pack.json"), { out: join(dir, "out"), cache: false });
  const manifest = JSON.parse(readFileSync(join(dir, "out", "manifest.json"), "utf8"));
  const calm = manifest.themes[0].states.find((s) => s.name === "calm");
  assert.equal(calm.exitGrid, "beat");
  assert.equal(manifest.themes[0].states.find((s) => s.name === "fight").layers[0].exits, undefined);
  for (const l of calm.layers) {
    const x = l.exits;
    assert.equal(x.lead, E.EXIT_LEAD);
    assert.equal(x.regions.length, 7);
    const wav = E.decodeWav(readFileSync(join(dir, "out", x.path)));
    assert.equal(wav.length, x.frames);
    const stem = E.decodeWav(readFileSync(join(dir, "out", l.file.path)));
    let end = 0;
    for (const r of x.regions) {
      assert.equal(r.frame, Math.round(r.beat * manifest.themes[0].samplesPerBeat));
      assert.ok(r.start - x.lead >= end, "regions do not overlap");
      end = r.start + r.frames + x.gap;
      // the lead is the loop's own audio before the boundary (16-bit, each file with its own dither)
      for (const i of [1, 500, x.lead]) {
        const a = wav.left[r.start - i], b = stem.left[l.file.loopStart + r.frame - i];
        assert.ok(Math.abs(a - b) < 4 / 32768, `${l.name} beat ${r.beat}`);
      }
    }
    assert.ok(end <= x.frames + x.gap);
  }
  const audit = E.ops.auditThemeFile(project, join(dir, "ringing.theme.json"), { out: join(dir, "audit") });
  assert.ok(audit.exits.length >= 2 && audit.exits.every((e) => e.ok));
  const move = audit.moves.find((m) => m.from === "calm" && m.to === "fight");
  assert.ok(move.clickDb <= 12, `click ${move.clickDb}`);
  assert.deepEqual(audit.problems.filter((p) => /ring-out|is cut/.test(p)), []);
});
