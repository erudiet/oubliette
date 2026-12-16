import { test } from "node:test";
import assert from "node:assert/strict";
import { E } from "./helpers.mjs";

const clock = { samplesPerBeat: 30000, beatsPerBar: 4, phraseBars: 2 };
const L = 16 * 30000; // a 4-bar loop
const rule = (over = {}) => ({ leave: "bar", enter: "start", fadeOut: 1, fadeIn: 0, bridgeMode: "between", ...over });
const plan = (r, request, extra = {}) => E.planTransition({
  clock, rule: rule(r), source: { length: L, loop: true }, dest: { length: L, loop: true }, request, ...extra,
});

test("boundaries fall on the beat, bar, phrase and loop grid, across passes", () => {
  assert.equal(E.nextBoundary("beat", 30001, L, true, clock), 60000);
  assert.equal(E.nextBoundary("bar", 1, L, true, clock), 120000);
  assert.equal(E.nextBoundary("bar", 120000, L, true, clock), 120000);
  assert.equal(E.nextBoundary("phrase", 130000, L, true, clock), 240000);
  assert.equal(E.nextBoundary("loop", 130000, L, true, clock), L);
  assert.equal(E.nextBoundary("bar", L + 5, L, true, clock), L + 120000);
  assert.equal(E.nextBoundary("now", 777, L, true, clock), 777);
});

test("a plain move fades the source out over its beats from the boundary", () => {
  const p = plan({}, 5);
  assert.equal(p.boundary, 120000);
  assert.equal(p.destStart, 120000);
  assert.equal(p.sourceFadeFrames, 30000);
  assert.equal(p.destFadeFrames, 0);
});

test("a fade is never shorter than one mix block; no fade on a boundary lets a loop ring out", () => {
  assert.equal(plan({ fadeOut: 0.001 }, 5).sourceFadeFrames, E.MIX_BLOCK);
  // "now" is not a musical boundary: it is cut. A one-shot has a ring-out only at its end:
  // interrupted earlier it fades over a beat
  assert.equal(plan({ leave: "now", fadeOut: 0 }, 5).sourceFadeFrames, E.MIX_BLOCK);
  const shot = E.planTransition({ clock, rule: rule({ fadeOut: 0 }), source: { length: L, loop: false }, dest: { length: L, loop: true }, request: 5 });
  assert.equal(shot.sourceFadeFrames, clock.samplesPerBeat);
  assert.ok(!shot.sourceExits);
  for (const leave of ["beat", "bar", "phrase", "loop"]) {
    const exit = plan({ leave, fadeOut: 0 }, 5);
    assert.equal(exit.sourceFadeFrames, 0, leave);
    assert.ok(exit.sourceExits, leave);
  }
  assert.ok(plan({ leave: "loop", fadeOut: 2 }, 5).sourceExits);
  assert.ok(!plan({ leave: "bar", fadeOut: 2 }, 5).sourceExits);
});

test("a loop left on a boundary rings out from that boundary's region, or from its tail at the loop's end", () => {
  const regions = [{ frame: 120000, frames: 9 }, { frame: 240000, frames: 7 }];
  assert.equal(E.exitRegion(regions, 120000, L), regions[0]);
  assert.equal(E.exitRegion(regions, 3 * L + 240000, L), regions[1]);
  assert.equal(E.exitRegion(regions, L, L), "tail");
  assert.equal(E.exitRegion(regions, 2 * L, L), "tail");
  assert.equal(E.exitRegion(regions, 360000, L), undefined);
  assert.equal(E.exitRegion(undefined, 120000, L), undefined);
});

test("a between bridge delays the destination by its landing", () => {
  const p = plan({ bridge: "rise" }, 5, { bridgeLanding: 120000 });
  assert.equal(p.bridge.start, 120000);
  assert.equal(p.destStart, 240000);
});

test("an overlay bridge starts early so it lands on the boundary, which must leave room for it", () => {
  const p = plan({ bridge: "rise", bridgeMode: "overlay" }, 5, { bridgeLanding: 120000 });
  assert.equal(p.boundary, 240000); // bar 1 is too soon for a one-bar riser
  assert.equal(p.bridge.start, 120000);
  assert.equal(p.destStart, 240000);
});

test("a stinger lands on the destination's first beat", () => {
  const p = plan({ stinger: "hit" }, 5, { stingerLanding: 15000 });
  assert.equal(p.stinger.start, p.destStart - 15000);
  assert.ok(p.stinger.start >= 5);
});

test("enter sync keeps the bar position", () => {
  const p = plan({ enter: "sync" }, L + 130000);
  assert.equal(p.boundary, L + 240000);
  assert.equal(p.destOffset, 240000);
});

test("equal-power fades keep constant power through a crossfade", () => {
  for (const x of [0, 0.1, 0.25, 0.5, 0.9, 1]) {
    assert.ok(Math.abs(E.fadeOutGain(x) ** 2 + E.fadeInGain(x) ** 2 - 1) < 1e-12);
  }
});

test("pre-roll is 25/128 s: whole frames at 48 kHz and exact in binary", () => {
  assert.equal(E.preRollFrames(48000), 9375);
  assert.equal(E.preRollFrames(48000) / 48000, 25 / 128);
});

test("transition rules: most specific wins, ties go to the first rule, the default fills in", () => {
  const theme = {
    states: { a: {}, b: {}, c: {} },
    transitions: [
      { from: "*", to: "*", leave: "beat" },
      { from: "*", to: "b", leave: "phrase" },
      { from: "a", to: "*", leave: "loop" },
      { from: ["a", "c"], to: "b", leave: "now" },
      { from: "a", to: "b", leave: "bar" },
    ],
  };
  assert.equal(E.resolveTransition(theme, "a", "b").leave, "now");
  assert.equal(E.resolveTransition(theme, "a", "c").leave, "loop");
  assert.equal(E.resolveTransition(theme, "b", "c").leave, "beat");
  assert.equal(E.resolveTransition(theme, "c", "b").leave, "now");
  const d = E.resolveTransition({ states: { a: {}, b: {} } }, "a", "b");
  assert.deepEqual([d.leave, d.enter, d.fadeOut, d.fadeIn], ["bar", "start", 1, 0]);
});
