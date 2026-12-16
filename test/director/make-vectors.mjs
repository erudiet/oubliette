// Generates the director test vectors in test/director/vectors/. Each vector
// is self-contained: a small theme in the manifest's shape, a scenario of
// game events, and the expected timeline of actions. The TypeScript director
// (test/director.test.mjs) and the GDScript director (stage 3) must both
// reproduce `expected` exactly.
//
// Every vector carries a check of the rule it covers, run here before the
// file is written, so regenerating after a change to the director cannot
// silently bless a wrong timeline. Run: node test/director/make-vectors.mjs
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as E from "../../packages/engine/dist/index.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const SR = 48000;
const S = (sec) => Math.round(sec * SR); // seconds to frames
const BEAT = S(0.5), BAR = S(2); // 120 bpm, 4/4

const rule = (r = {}) => ({ leave: "bar", enter: "start", fadeOut: 1, fadeIn: 0, bridgeMode: "between", ...r });
const layers = [
  { name: "bed", intensity: [0, 1], fadeIn: 2, fadeOut: 2 },
  { name: "high", intensity: [0.5, 1], fadeIn: 1, fadeOut: 2 },
];
const state = (name, bars, director, extra = {}) => ({
  name, loop: true, frames: bars * BAR, layers, director: { minBars: 0, linger: 0, enterDelay: 0, ...director }, ...extra,
});

function baseTheme(start = "calm") {
  const states = [
    state("calm", 2, { priority: 0 }),
    state("tense", 2, { priority: 1, linger: 2, minBars: 1 }),
    state("fight", 4, { priority: 2, linger: 4, minBars: 2, fallTo: "tense", enterDelay: 0.5 }),
    state("fight2", 4, { priority: 2, linger: 4, minBars: 2, fallTo: "tense" }),
    state("win", 2, { priority: 3 }, { loop: false, next: "*" }),
    state("boss", 4, { priority: 4, linger: 1, minBars: 4 }),
  ];
  const moves = {};
  for (const a of states) {
    moves[a.name] = {};
    for (const b of states) {
      if (a === b) continue;
      let r = rule();
      if (b.name === "calm") r = rule({ leave: "phrase", fadeOut: 4, fadeIn: 2 });
      if (b.name === "win") r = rule({ leave: "beat", stinger: "fill" });
      if (b.name === "boss") r = rule({ leave: "beat", stinger: "hit" });
      if (a.name === "calm" && b.name === "fight") r = rule({ leave: "beat", bridge: "rise", bridgeMode: "overlay", stinger: "hit" });
      if (a.name === "calm" && b.name === "tense") r = rule({ leave: "phrase", fadeOut: 2 });
      if (a.name === "tense" && b.name === "fight") r = rule({ leave: "bar", stinger: "hit" });
      if (a.name.startsWith("fight") && b.name.startsWith("fight")) r = rule({ leave: "bar", enter: "sync" });
      if (a.name.startsWith("fight") && b.name === "tense") r = rule({ leave: "bar", fadeOut: 2 });
      moves[a.name][b.name] = r;
    }
  }
  return {
    samplesPerBeat: BEAT, beatsPerBar: 4, phraseBars: 2,
    states,
    cues: [
      { name: "rise", kind: "bridge", landingFrame: BAR, cooldown: 0 },
      { name: "hit", kind: "stinger", landingFrame: 0, cooldown: 10 },
      { name: "fill", kind: "stinger", landingFrame: S(0.25), cooldown: 0 },
    ],
    transitions: { moves },
    director: { start, intensityRise: 0.5, intensityFall: 0.25, hysteresis: 0.05, stingerCooldown: 10 },
  };
}

const of = (actions, type) => actions.filter((a) => a.type === type);
const enters = (a) => of(a, "enter").map((e) => [e.state, e.frame]);

const VECTORS = [
  {
    name: "rule1-cancel-fall",
    rule: 1,
    description: "fight; the game wants calm at 1 s but fight again at 3 s, so the fall clock resets. Calm again at 6 s: after fight's 4 s linger a fall to tense is scheduled at 10 s for the bar at 12 s, and cancelled when the game wants fight again at 11 s.",
    start: "fight",
    scenario: { duration: 16, events: [{ at: 0, request: "fight" }, { at: 1, request: "calm" }, { at: 3, request: "fight" }, { at: 6, request: "calm" }, { at: 11, request: "fight" }] },
    check(a) {
      const [s] = of(a, "schedule");
      assert.equal(s.why, "fall"); assert.equal(s.to, "tense");
      assert.ok(s.frame >= S(10) && s.frame < S(10) + 512, "scheduled once the linger from 6 s has passed, not from 1 s");
      assert.equal(s.plan.boundary, S(12));
      const [c] = of(a, "cancel");
      assert.ok(c.frame >= S(11) && c.frame < S(11) + 512);
      assert.deepEqual(enters(a), [["fight", 0]]);
    },
  },
  {
    name: "rule2-rise-enter-delay",
    rule: 2,
    description: "calm; a request for fight (enterDelay 0.5 s) at 0.5 s is withdrawn at 0.8 s, so nothing happens. A request at 3 s is acted on at 3.5 s: an over-bridge (one bar) and a stinger, leaving on the beat at 6 s.",
    scenario: { duration: 8, events: [{ at: 0.5, request: "fight" }, { at: 0.8, request: "calm" }, { at: 3, request: "fight" }] },
    check(a) {
      const sch = of(a, "schedule");
      assert.equal(sch.length, 1);
      assert.equal(sch[0].why, "rise");
      assert.ok(sch[0].frame >= S(3.5) && sch[0].frame < S(3.5) + 512);
      assert.equal(sch[0].plan.boundary, S(6));
      assert.equal(sch[0].plan.bridge.start, S(4));
      assert.deepEqual(enters(a), [["calm", 0], ["fight", S(6)]]);
      assert.deepEqual(of(a, "cue").map((c) => [c.cue, c.frame]), [["rise", S(4)], ["hit", S(6)]]);
    },
  },
  {
    name: "rule3-staged-fall",
    rule: 3,
    description: "fight; the game wants calm from 2 s. After fight's linger (4 s) it falls to tense (fallTo, above calm) on the bar at 8 s; tense's own linger (2 s) and minBars (1 bar) count from its arrival, so it falls to calm on its phrase at 12 s.",
    start: "fight",
    scenario: { duration: 16, events: [{ at: 0, request: "fight" }, { at: 2, request: "calm" }] },
    check(a) {
      assert.deepEqual(enters(a), [["fight", 0], ["tense", S(8)], ["calm", S(12)]]);
      const sch = of(a, "schedule");
      assert.deepEqual(sch.map((s) => [s.why, s.to]), [["fall", "tense"], ["fall", "calm"]]);
      assert.ok(sch[1].frame >= S(10) && sch[1].frame < S(10) + 512, "tense lingers 2 s from its arrival at 8 s");
    },
  },
  {
    name: "rule3-min-bars",
    rule: 3,
    description: "boss (linger 1 s, minBars 4 bars = 8 s); the game wants calm from 0.5 s. The linger is over at 1.5 s, but boss must have played 4 bars first, so the fall is scheduled at 8 s (its phrase boundary is that same frame).",
    start: "boss",
    scenario: { duration: 10, events: [{ at: 0, request: "boss" }, { at: 0.5, request: "calm" }] },
    check(a) {
      const [s] = of(a, "schedule");
      assert.equal(s.to, "calm");
      assert.equal(s.frame, S(8));
      assert.deepEqual(enters(a), [["boss", 0], ["calm", S(8)]]);
    },
  },
  {
    name: "rule4-lateral",
    rule: 4,
    description: "fight to fight2 (same priority) is scheduled at once, on the next bar, entering fight2 at the same position (sync).",
    start: "fight",
    scenario: { duration: 6, events: [{ at: 0, request: "fight" }, { at: 1, request: "fight2" }] },
    check(a) {
      const [s] = of(a, "schedule");
      assert.equal(s.why, "lateral");
      assert.ok(s.frame >= S(1) && s.frame < S(1) + 512);
      assert.equal(s.plan.boundary, S(2));
      assert.equal(s.plan.destOffset, S(2));
      assert.deepEqual(enters(a).at(-1), ["fight2", S(2)]);
    },
  },
  {
    name: "rule5-replace",
    rule: 5,
    description: "calm; a rise to tense waits for calm's phrase at 4 s. At 1 s the game wants boss instead: the pending move has not started, so it is cancelled and replaced by a rise to boss on the next beat.",
    scenario: { duration: 6, events: [{ at: 0.2, request: "tense" }, { at: 1, request: "boss" }] },
    check(a) {
      const sch = of(a, "schedule");
      assert.deepEqual(sch.map((s) => s.to), ["tense", "boss"]);
      assert.equal(sch[0].plan.boundary, S(4));
      const [c] = of(a, "cancel");
      assert.equal(c.to, "tense");
      assert.match(c.reason, /replaced/);
      assert.deepEqual(enters(a), [["calm", 0], ["boss", S(1.5)]]);
    },
  },
  {
    name: "rule5-committed",
    rule: 5,
    description: "calm; the rise to fight starts its over-bridge at 1 s for a landing at 3 s. At 2 s the game wants calm again, but the bridge is already playing: the move completes, and fight's rules then run from its arrival (linger 4 s, minBars 2 bars) and it falls to tense on fight's next bar, at 9 s (fight's bars count from its arrival at 3 s).",
    scenario: { duration: 10, events: [{ at: 0, request: "fight" }, { at: 2, request: "calm" }] },
    check(a) {
      assert.equal(of(a, "cancel").length, 0);
      assert.deepEqual(of(a, "commit").map((c) => [c.to, c.frame]), [["fight", S(1)], ["tense", S(9)]]);
      assert.deepEqual(enters(a), [["calm", 0], ["fight", S(3)], ["tense", S(9)]]);
    },
  },
  {
    name: "rule6-one-shot-remembers",
    rule: 6,
    description: "fight; win (a higher-priority one-shot) is entered on the beat at 1.5 s with a pickup stinger. Requests for calm and then tense during it are remembered; at its end (5.5 s) it hands over to the last one, tense, without lingering.",
    start: "fight",
    scenario: { duration: 8, events: [{ at: 0, request: "fight" }, { at: 1, request: "win" }, { at: 2, request: "calm" }, { at: 3, request: "tense" }] },
    check(a) {
      assert.deepEqual(enters(a), [["fight", 0], ["win", S(1.5)], ["tense", S(5.5)]]);
      assert.deepEqual(of(a, "cue").map((c) => [c.cue, c.frame]), [["fill", S(1.25)]]);
      assert.equal(of(a, "schedule").at(-1).why, "handover");
    },
  },
  {
    name: "rule6-one-shot-interrupted",
    rule: 6,
    description: "win is interrupted by a request for boss (higher priority) at 2.6 s, on the next beat.",
    start: "fight",
    scenario: { duration: 6, events: [{ at: 0, request: "fight" }, { at: 1, request: "win" }, { at: 2.6, request: "boss" }] },
    check(a) {
      assert.deepEqual(enters(a), [["fight", 0], ["win", S(1.5)], ["boss", S(3)]]);
      assert.ok(of(a, "cancel").some((c) => c.to === "calm" || c.to === "fight"), "the pending handover is replaced");
    },
  },
  {
    name: "rule6-one-shot-next",
    rule: 6,
    description: "win with next \"*\" and no other request: at its end it hands over to the theme's start state (calm), and the request for win is consumed, so it does not play again until the game asks again at 7 s.",
    scenario: { duration: 12, events: [{ at: 0, request: "win" }, { at: 7, request: "win" }] },
    check(a) {
      assert.deepEqual(enters(a), [["calm", 0], ["win", S(0.5)], ["calm", S(4.5)], ["win", S(7.5)], ["calm", S(11.5)]]);
    },
  },
  {
    name: "rule7-cooldown",
    rule: 7,
    description: "calm to fight plays the stinger hit (cooldown 10 s) at 3 s. Forced back to calm, the second rise at 8 s goes ahead without hit, which is still cooling; firing hit at 9 s is dropped; firing at 14 s plays it on the next beat. Firing a bridge is refused.",
    scenario: {
      duration: 16,
      events: [
        { at: 0, request: "fight" }, { at: 4, request: "calm", force: true }, { at: 7.5, request: "fight" },
        { at: 9, fire: "hit" }, { at: 9.5, fire: "rise" }, { at: 14.2, fire: "hit" },
      ],
    },
    check(a) {
      const cues = of(a, "cue").map((c) => [c.cue, c.via, c.frame]);
      assert.deepEqual(cues.filter((c) => c[0] === "hit"), [["hit", "transition", S(3)], ["hit", "fire", S(14.5)]]);
      const skips = of(a, "skip").map((s) => [s.cue, s.via, s.reason]);
      assert.deepEqual(skips, [["hit", "transition", "cooldown"], ["hit", "fire", "cooldown"], ["rise", "fire", "not a stinger"]]);
      assert.equal(of(a, "enter").filter((e) => e.state === "fight").length, 2);
    },
  },
  {
    name: "rule8-intensity",
    rule: 8,
    description: "calm with intensity rising 0.5/s and falling 0.25/s. The high layer [0.5, 1] switches on as smoothed intensity reaches 0.5 (about 1 s), stays on at 0.47 (inside the 0.05 hysteresis), switches off below 0.45 after the target drops to 0.3, and on again when it rises to 1.",
    scenario: { duration: 10, events: [{ at: 0, intensity: 0.6 }, { at: 3, intensity: 0.47 }, { at: 5, intensity: 0.3 }, { at: 8, intensity: 1 }] },
    check(a) {
      const l = of(a, "layer").map((x) => [x.layer, x.on, x.frame]);
      assert.equal(l.length, 3);
      assert.deepEqual(l.map((x) => [x[0], x[1]]), [["high", true], ["high", false], ["high", true]]);
      assert.ok(Math.abs(l[0][2] - S(1)) <= 1024, "on at about 1 s");
      assert.ok(Math.abs(l[1][2] - S(5.08)) <= 1024, "off once below 0.45, about 5.1 s");
      assert.ok(l[2][2] > S(8) && l[2][2] < S(8.5));
    },
  },
  {
    name: "force",
    rule: "force",
    description: "a forced request skips linger, minBars and enterDelay; the transition rule still sets the boundary (fight to calm: the phrase at 4 s).",
    start: "fight",
    scenario: { duration: 6, events: [{ at: 0, request: "fight" }, { at: 1, request: "calm", force: true }] },
    check(a) {
      const [s] = of(a, "schedule");
      assert.equal(s.why, "force");
      assert.ok(s.frame >= S(1) && s.frame < S(1) + 512);
      assert.deepEqual(enters(a), [["fight", 0], ["calm", S(4)]]);
    },
  },
  // Planned layer switches: `at`, `enterCue` and `exitCue` on a state's layers.
  {
    name: "layers-at-bar",
    rule: 9,
    description: "calm's high layer has at: bar and fadeIn 0. Intensity reaches 0.5 at about 1 s: the switch is planned then and happens on the bar at 2 s. The target drops to 0.3 at 4 s; below 0.45 (about 4.6 s) the switch off is planned for the bar at 6 s.",
    tweak: (t) => layer(t, "calm", "high", { at: "bar", fadeIn: 0 }),
    scenario: { duration: 8, events: [{ at: 0, intensity: 0.6 }, { at: 4, intensity: 0.3 }] },
    check(a) {
      const p = of(a, "layer-plan");
      assert.equal(p.length, 2);
      assert.ok(Math.abs(p[0].frame - S(1)) <= 1024 && p[0].boundary === S(2) && p[0].on);
      assert.ok(p[1].frame > S(4.5) && p[1].frame < S(4.7) && p[1].boundary === S(6) && !p[1].on);
      assert.deepEqual(of(a, "layer").map((x) => [x.on, x.frame, x.id]), [[true, S(2), p[0].id], [false, S(6), p[1].id]]);
    },
  },
  {
    name: "layers-enter-cue",
    rule: 9,
    description: "calm's high layer has at: bar and enterCue fill (landing 0.25 s). Intensity starts rising at 0.9 s and reaches 0.5 at about 1.9 s: the bar at 2 s is too close for fill's pickup, so the switch is planned for the bar at 4 s with fill starting at 3.75 s.",
    tweak: (t) => layer(t, "calm", "high", { at: "bar", fadeIn: 0, enterCue: "fill" }),
    scenario: { duration: 6, events: [{ at: 0.9, intensity: 1 }] },
    check(a) {
      const [p] = of(a, "layer-plan");
      assert.ok(p.frame > S(1.85) && p.frame < S(2));
      assert.equal(p.boundary, S(4));
      assert.deepEqual(p.cue, { cue: "fill", start: S(3.75) });
      assert.deepEqual(of(a, "cue").map((c) => [c.cue, c.frame, c.via]), [["fill", S(3.75), "layer"]]);
      assert.deepEqual(of(a, "layer").map((x) => [x.on, x.frame]), [[true, S(4)]]);
    },
  },
  {
    name: "layers-cancel",
    rule: 9,
    description: "calm's high layer has at: phrase. Planned at about 1 s for the phrase at 4 s; the target drops to 0.3 at 2 s and smoothed intensity falls below 0.45 (hysteresis) at about 2.6 s, before the boundary: the switch is cancelled and never happens.",
    tweak: (t) => layer(t, "calm", "high", { at: "phrase" }),
    scenario: { duration: 6, events: [{ at: 0, intensity: 0.6 }, { at: 2, intensity: 0.3 }] },
    check(a) {
      const [p] = of(a, "layer-plan");
      const [c] = of(a, "layer-cancel");
      assert.equal(p.boundary, S(4));
      assert.equal(c.id, p.id);
      assert.ok(c.frame > S(2.5) && c.frame < S(2.7));
      assert.equal(of(a, "layer").length, 0);
    },
  },
  {
    name: "layers-cue-cooldown",
    rule: 9,
    description: "calm's high layer has at: bar and enterCue hit (cooldown 10 s). The game fires hit at 0; when the layer's switch is planned at about 1 s, hit is cooling down: it is skipped and the switch keeps its bar at 2 s without it.",
    tweak: (t) => layer(t, "calm", "high", { at: "bar", enterCue: "hit" }),
    scenario: { duration: 4, events: [{ at: 0, fire: "hit", intensity: 1 }] },
    check(a) {
      const [p] = of(a, "layer-plan");
      assert.deepEqual(p.skipped, [{ cue: "hit", reason: "cooldown" }]);
      assert.equal(p.cue, undefined);
      assert.deepEqual(of(a, "skip").map((k) => [k.cue, k.reason, k.via]), [["hit", "cooldown", "layer"]]);
      assert.deepEqual(of(a, "cue").map((c) => [c.cue, c.frame, c.via]), [["hit", 0, "fire"]]);
      assert.deepEqual(of(a, "layer").map((x) => [x.on, x.frame]), [[true, S(2)]]);
    },
  },
  {
    name: "layers-transition",
    rule: 9,
    description: "tense's high layer has at: phrase and enterCue fill. Planned at about 1 s for the phrase at 4 s (fill at 3.75 s). Fight is asked for at 1.2 s; after its 0.5 s enter delay the move is scheduled for the bar at 2 s and commits there, which drops the layer switch before its cue. Fight's layers are decided on arrival.",
    start: "tense",
    tweak: (t) => layer(t, "tense", "high", { at: "phrase", enterCue: "fill" }),
    scenario: { duration: 5, events: [{ at: 0, request: "tense", intensity: 1 }, { at: 1.2, request: "fight" }] },
    check(a) {
      const [p] = of(a, "layer-plan");
      const [c] = of(a, "layer-cancel");
      assert.equal(p.boundary, S(4));
      assert.equal(c.id, p.id);
      assert.equal(c.frame, S(2));
      assert.match(c.reason, /fight/);
      assert.ok(!of(a, "cue").some((x) => x.cue === "fill"));
      assert.deepEqual(of(a, "layer").length, 0);
      assert.deepEqual(of(a, "enter").map((e) => [e.state, e.frame, e.layers]), [["tense", 0, ["bed"]], ["fight", S(2), ["bed", "high"]]]);
    },
  },
];

/** Sets fields on one layer of one state (each state gets its own copy of the layer list). */
function layer(theme, stateName, layerName, fields) {
  const s = theme.states.find((x) => x.name === stateName);
  s.layers = s.layers.map((l) => (l.name === layerName ? { ...l, ...fields } : l));
}

const dir = join(HERE, "vectors");
mkdirSync(dir, { recursive: true });
for (const v of VECTORS) {
  const theme = baseTheme(v.start ?? "calm");
  v.tweak?.(theme);
  const input = { sampleRate: SR, ...v.scenario };
  const { actions } = E.runDirector(theme, input);
  try {
    v.check(actions);
  } catch (e) {
    console.error(`${v.name}: ${e.message}`);
    for (const x of actions) console.error("   ", (x.frame / SR).toFixed(3), JSON.stringify({ ...x, frame: undefined }));
    process.exitCode = 1;
    continue;
  }
  const file = {
    $comment: "Director test vector: run the director on `theme` with `input` and compare the actions with `expected`, in order. Frames are at input.sampleRate. See docs/director.md.",
    name: v.name, rule: v.rule, description: v.description, theme, input, expected: actions,
  };
  writeFileSync(join(dir, `${v.name}.json`), JSON.stringify(file, null, 1) + "\n");
  console.log(`wrote ${v.name}.json (${actions.length} actions)`);
}
