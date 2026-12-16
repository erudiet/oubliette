/**
 * Scenarios: timed game events played through the director, rendered with
 * the conductor's mixing rules, and summarised so an agent can check that a
 * theme does not thrash.
 */

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Scenario } from "../types/index.js";
import { encodeWav } from "../util/wav.js";
import { linToDb } from "../dsp.js";
import { fadeInGain, fadeOutGain } from "./conductor.js";
import {
  countActions, runDirector, type DirectorAction, type DirectorResult, type DirectorTheme, type ScenarioCounts,
  type ScheduledPlan,
} from "./director.js";
import { cueVoice, layerStem, mix, ringOf, type Voice } from "./playback.js";
import { peakOf, type RenderedState, type RenderedTheme } from "./render-theme.js";
import { beatsPerBar, cueCooldown, movesOf, phraseBars, stateDirector, themeDirector } from "./theme.js";

/** The director's model of a rendered theme: the same values export writes to the manifest. */
export function directorThemeOf(rt: RenderedTheme): DirectorTheme {
  const { theme, sampleRate } = rt;
  return {
    samplesPerBeat: (60 / theme.bpm) * sampleRate,
    beatsPerBar: beatsPerBar(theme),
    phraseBars: phraseBars(theme),
    states: rt.states.map((s) => ({
      name: s.name, loop: s.loop, next: s.next, frames: s.length,
      layers: s.layers.map((l) => ({
        name: l.name, intensity: l.intensity, fadeIn: l.fadeIn, fadeOut: l.fadeOut, at: l.at,
        ...(l.enterCue !== undefined ? { enterCue: l.enterCue } : {}),
        ...(l.exitCue !== undefined ? { exitCue: l.exitCue } : {}),
      })),
      director: stateDirector(theme, s.name),
    })),
    cues: rt.cues.map((c) => ({ name: c.name, kind: c.kind, landingFrame: c.landing, cooldown: cueCooldown(theme, theme.cues![c.name]) })),
    transitions: { moves: movesOf(theme) },
    director: themeDirector(theme),
  };
}

/**
 * The scenarios every theme is run through, between its calmest and its most
 * urgent looping state (lowest and highest priority; ties go to the start
 * state, then file order), plus a fight ending in its first one-shot, plus a
 * `ladder-<state>` for every looping state whose layers switch.
 */
export function builtInScenarios(dt: DirectorTheme, sampleRate: number): Scenario[] {
  return [...stateScenarios(dt), ...ladders(dt, sampleRate)];
}

/**
 * Intensity stepped from 0 to 1 and back through every layer threshold of one
 * state, each step held long enough for the switch to reach its boundary,
 * play its cue and finish its fade.
 */
function ladders(dt: DirectorTheme, sr: number): Scenario[] {
  const beat = dt.samplesPerBeat / sr;
  const span: Record<string, number> = { now: 0, beat, bar: beat * dt.beatsPerBar, phrase: beat * dt.beatsPerBar * dt.phraseBars };
  const landing = (name?: string) => (dt.cues.find((c) => c.name === name)?.landingFrame ?? 0) / sr;
  const h = dt.director.hysteresis;
  const r1 = (x: number) => Math.round(x * 100) / 100;
  const out: Scenario[] = [];
  for (const s of dt.states) {
    if (!s.loop || s.layers.length < 2) continue;
    const points = [...new Set(s.layers.flatMap((l) => [l.intensity[0], l.intensity[1]]).filter((p) => p > 0 && p < 1))].sort((a, b) => a - b);
    if (!points.length) continue;
    const wait = Math.max(...s.layers.map((l) => (span[l.at ?? "now"] ?? 0) + Math.max(landing(l.enterCue), landing(l.exitCue))));
    const fade = Math.max(...s.layers.map((l) => Math.max(l.fadeIn, l.fadeOut))) * beat;
    const levels: number[] = [];
    for (const v of [...points.map((p) => Math.min(1, r1(p + h + 0.02))), 1, ...[...points].reverse().map((p) => Math.max(0, r1(p - h - 0.02))), 0]) {
      if (levels[levels.length - 1] !== v) levels.push(v);
    }
    const events: Scenario["events"] = [{ at: 0, request: s.name, intensity: 0 }];
    let t = 1, prev = 0;
    for (const v of levels) {
      events.push({ at: t, intensity: v });
      const ramp = Math.abs(v - prev) / (v > prev ? dt.director.intensityRise : dt.director.intensityFall);
      t = Math.round((t + ramp + wait + fade + 1) * 10) / 10;
      prev = v;
    }
    out.push({
      name: `ladder-${s.name}`,
      description: `${s.name} alone, intensity stepped 0 -> 1 -> 0 through every layer threshold (${levels.join(", ")}), each step held until its switch has landed`,
      duration: t,
      start: s.name,
      intensity: 0,
      events,
    });
  }
  return out;
}

function stateScenarios(dt: DirectorTheme): Scenario[] {
  const loops = dt.states.filter((s) => s.loop);
  if (loops.length < 2) return [];
  const byPrio = (dir: 1 | -1) => [...loops].sort((a, b) =>
    dir * (a.director.priority - b.director.priority) || (b.name === dt.director.start ? 1 : 0) - (a.name === dt.director.start ? 1 : 0))[0];
  const low = byPrio(1).name, high = byPrio(-1).name;
  if (low === high || dt.states.find((s) => s.name === low)!.director.priority === dt.states.find((s) => s.name === high)!.director.priority) return [];
  const calm = (at: number) => ({ at, request: low, intensity: 0.3 });
  const fight = (at: number, intensity = 0.8) => ({ at, request: high, intensity });
  const out: Scenario[] = [
    {
      name: "flicker",
      description: `the threat appears, vanishes after 3 s, reappears after 5 s for a 20 s fight, 6 s quiet, a second 10 s fight, then 40 s of nothing (${low} <-> ${high})`,
      duration: 88,
      events: [calm(0), fight(4), calm(7), fight(12), calm(32), fight(38, 1), calm(48)],
    },
    {
      name: "short-fight",
      description: `a single 4 s fight (${low} -> ${high} -> ${low})`,
      duration: 40,
      events: [calm(0), fight(4), calm(8)],
    },
    {
      name: "swell",
      description: `intensity moves while transitions are under way: ${low} swells to full, ${high} is asked for mid-swell, ` +
        `intensity drops during the fight and rises again while it falls back to ${low}`,
      duration: 72,
      events: [
        { at: 0, request: low, intensity: 0.1 }, { at: 4, intensity: 1 }, { at: 5, request: high },
        { at: 22, intensity: 0.2 }, { at: 30, request: low }, { at: 40, intensity: 0.9 }, { at: 56, intensity: 0.1 },
      ],
    },
  ];
  const oneShot = dt.states.find((s) => !s.loop);
  if (oneShot) {
    out.push({
      name: "fight-then-" + oneShot.name,
      description: `a 30 s fight that ends in ${oneShot.name}, after which the game wants ${low}`,
      duration: 64,
      events: [calm(0), fight(4, 0.9), { at: 34, request: oneShot.name }, calm(35)],
    });
  }
  return out;
}

/**
 * The scenarios a theme is checked with: the built-ins, unless the theme
 * overrides one by name, then the theme's own. The audit plays these and
 * export writes them to the manifest, so a player can run the same ones.
 */
export function themeScenarios(rt: RenderedTheme): (Scenario & { builtIn: boolean })[] {
  const builtIn = builtInScenarios(directorThemeOf(rt), rt.sampleRate);
  const own = rt.theme.scenarios ?? [];
  return [
    ...builtIn.filter((b) => !own.some((o) => o.name === b.name)).map((b) => ({ ...b, builtIn: true })),
    ...own.map((o) => ({ ...o, builtIn: false })),
  ];
}

/* ------------------------------- rendering -------------------------------- */

interface VisitRender {
  state: string;
  start: number;
  offset: number;
  arriving?: ScheduledPlan;
  leaving?: ScheduledPlan;
  layers: Map<string, { frame: number; on: boolean }[]>;
}

/** Plan visits without loading the audio. A long performance can load each visit on demand. */
export function timelineParts(states: { name: string; layers: { name: string }[] }[], result: DirectorResult) {
  const byState = new Map(states.map((s) => [s.name, s] as const));
  const plans = new Map<number, ScheduledPlan>();
  const visits: VisitRender[] = [];
  const cueStarts: { cue: string; start: number }[] = [];
  let arriving: ScheduledPlan | undefined;
  for (const a of result.actions) {
    const v = visits[visits.length - 1];
    if (a.type === "schedule") plans.set(a.id, a.plan);
    else if (a.type === "commit") { v.leaving = plans.get(a.id); arriving = v.leaving; }
    else if (a.type === "enter") {
      const layers = new Map<string, { frame: number; on: boolean }[]>(
        byState.get(a.state)!.layers.map((l) => [l.name, [{ frame: a.frame, on: a.layers.includes(l.name) }]]));
      visits.push({ state: a.state, start: a.frame, offset: a.offset, arriving, layers });
      arriving = undefined;
    } else if (a.type === "layer") v.layers.get(a.layer)!.push({ frame: a.frame, on: a.on });
    else if (a.type === "cue") cueStarts.push({ cue: a.cue, start: a.frame });
  }

  return { visits, cueStarts };
}

/** One visit, including the fades that can overlap the visits on either side. */
export function visitVoices(s: RenderedState, v: VisitRender, spb: number): Voice[] {
  const voices: Voice[] = [];
  const inF = v.arriving?.destFadeFrames ?? 0;
  const out = v.leaving;
  for (const l of s.layers) {
    // the layer's own on/off fades, each starting from the level it had reached
    const fadeIn = Math.round(l.fadeIn * spb), fadeOut = Math.round(l.fadeOut * spb);
    const sw = v.layers.get(l.name)!;
    const levels: number[] = [];
    const at = (i: number, t: number): number => {
      const { frame, on } = sw[i];
      if (i === 0) return on ? 1 : 0;
      const g0 = levels[i];
      const F = on ? fadeIn : fadeOut;
      const x = F > 0 ? (t - frame) / F : 1;
      return on ? g0 + (1 - g0) * fadeInGain(x) : g0 * fadeOutGain(x);
    };
    for (let i = 1; i < sw.length; i++) levels[i] = at(i - 1, sw[i].frame);
    const layerGain = (t: number) => {
      let i = sw.length - 1;
      while (i > 0 && sw[i].frame > t) i--;
      return at(i, t);
    };
    const env = (t: number) => {
      let g = layerGain(t);
      if (inF > 0) g *= fadeInGain((t - v.start) / inF);
      if (out && out.sourceFadeFrames > 0 && t >= out.boundary) g *= fadeOutGain((t - out.boundary) / out.sourceFadeFrames);
      return g;
    };
    voices.push({
      label: `${s.name}/${l.name}`, ...layerStem(s, l), gainDb: s.gainDb, start: v.start, offset: v.offset,
      exitAt: out && out.sourceExits && s.loop ? out.boundary : undefined,
      ring: out && out.sourceExits ? ringOf(s, l, v.start, v.offset, out.boundary) : undefined,
      stopAt: out && out.sourceFadeFrames > 0 ? out.boundary + out.sourceFadeFrames : undefined,
      env,
    });
  }
  return voices;
}

/** Renders a director timeline to audio with the conductor's mixing rules. */
export function renderTimeline(rt: RenderedTheme, result: DirectorResult, tailSeconds = 6) {
  const sr = rt.sampleRate;
  const spb = (60 / rt.theme.bpm) * sr;
  const byState = new Map(rt.states.map((s) => [s.name, s] as const));
  const byCue = new Map(rt.cues.map((c) => [c.name, c] as const));
  const { visits, cueStarts } = timelineParts(rt.states, result);
  const voices = visits.flatMap((v) => visitVoices(byState.get(v.state)!, v, spb));
  for (const c of cueStarts) {
    const cue = byCue.get(c.cue);
    if (cue) voices.push(cueVoice(cue, c.start));
  }
  return mix(voices, 0, result.frames + Math.round(tailSeconds * sr), sr);
}

/* ------------------------------- reporting -------------------------------- */

/** Loop stays shorter than a phrase that ended in a fall. */
export function shortStays(result: DirectorResult, dt: DirectorTheme, sr: number) {
  const phrase = dt.phraseBars * dt.beatsPerBar * dt.samplesPerBeat;
  const why = new Map<number, string>();
  const out: { state: string; to: string; seconds: number }[] = [];
  let entered: { state: string; frame: number } | undefined;
  let leaving: string | undefined;
  for (const a of result.actions) {
    if (a.type === "schedule") why.set(a.id, a.why);
    else if (a.type === "commit") leaving = why.get(a.id);
    else if (a.type === "enter") {
      if (entered && leaving === "fall" && dt.states.find((s) => s.name === entered!.state)!.loop && a.frame - entered.frame < phrase - 1e-6) {
        out.push({ state: entered.state, to: a.state, seconds: (a.frame - entered.frame) / sr });
      }
      entered = { state: a.state, frame: a.frame };
      leaving = undefined;
    }
  }
  return out;
}

export type TimedAction = DirectorAction & { time: number };

export interface SwitchReport {
  state: string;
  layer: string;
  on: boolean;
  /** seconds */
  planned: number;
  at: string;
  /** seconds: the boundary the fade starts on */
  boundary: number;
  cue?: { cue: string; start: number };
  skipped: string[];
  /** "done", or the reason it was cancelled */
  outcome: string;
}

/** The layer switches of a timeline, planned or immediate, with their outcome. Times in seconds. */
export function layerSwitches(actions: DirectorAction[], sr: number): SwitchReport[] {
  const round = (x: number) => Math.round((x / sr) * 1000) / 1000;
  const byId = new Map<number, SwitchReport>();
  for (const a of actions) {
    if (a.type === "layer-plan") {
      byId.set(a.id, {
        state: a.state, layer: a.layer, on: a.on, planned: round(a.frame), at: a.at, boundary: round(a.boundary),
        ...(a.cue ? { cue: { cue: a.cue.cue, start: round(a.cue.start) } } : {}),
        skipped: a.skipped.map((k) => `${k.cue} (${k.reason})`), outcome: "pending",
      });
    } else if (a.type === "layer-cancel") byId.get(a.id)!.outcome = a.reason;
    else if (a.type === "skip" && a.via === "layer" && a.id !== undefined) {
      // a cue dropped when its start came round (one skipped at planning is already listed)
      const sw = byId.get(a.id)!;
      if (sw.cue?.cue === a.cue) { sw.skipped.push(`${a.cue} (${a.reason})`); delete sw.cue; }
    } else if (a.type === "layer") {
      if (a.id !== undefined) byId.get(a.id)!.outcome = "done";
      // an immediate switch (at "now", no cue) is its own plan
      else byId.set(-byId.size - 1, { state: a.state, layer: a.layer, on: a.on, planned: round(a.frame), at: "now", boundary: round(a.frame), skipped: [], outcome: "done" });
    }
  }
  return [...byId.values()];
}

export interface ScenarioReport {
  name: string;
  description?: string;
  builtIn: boolean;
  file?: string;
  events: Scenario["events"];
  timeline: TimedAction[];
  counts: ScenarioCounts;
  /** every layer switch: when it was decided, its boundary, its cue, and how it ended */
  switches: SwitchReport[];
  /** sample peak of the render, dBFS (when rendered) */
  peakDb?: number;
  problems: string[];
}

export function runScenario(
  rt: RenderedTheme, scenario: Scenario, opts: { outDir?: string; builtIn?: boolean } = {},
): ScenarioReport {
  const dt = directorThemeOf(rt);
  const sr = rt.sampleRate;
  const result = runDirector(dt, { sampleRate: sr, duration: scenario.duration, intensity: scenario.intensity, start: scenario.start, events: scenario.events });
  const counts = countActions(result, sr);
  const phraseSeconds = (dt.phraseBars * dt.beatsPerBar * dt.samplesPerBeat) / sr;
  const problems: string[] = [];
  // A loop left by a fall less than a phrase after it was entered is thrashing.
  // Stays ended by a rise, a lateral move, a force or a one-shot's handover are
  // the game asking for more, which the music must follow, so they never count.
  for (const s of shortStays(result, dt, sr)) {
    problems.push(`"${s.state}" played only ${s.seconds.toFixed(1)} s (less than a phrase of ${phraseSeconds.toFixed(1)} s) before it fell to "${s.to}"`);
  }
  let file: string | undefined;
  let peakDb: number | undefined;
  if (opts.outDir) {
    file = `scenario-${scenario.name}.wav`;
    const audio = renderTimeline(rt, result);
    peakDb = Math.round(linToDb(peakOf(audio)) * 100) / 100;
    if (peakDb > 0) problems.push(`the mix clips (${peakDb} dBFS) where cues and fades overlap; lower the cues' gain`);
    writeFileSync(join(opts.outDir, file), encodeWav(audio, 16, { dither: 7 }));
  }
  const round = (x: number) => Math.round(x * 1000) / 1000;
  return {
    name: scenario.name, description: scenario.description, builtIn: !!opts.builtIn, file, events: scenario.events,
    timeline: result.actions.map((a) => ({ ...a, time: round(a.frame / sr) })),
    counts, switches: layerSwitches(result.actions, sr), peakDb, problems,
  };
}

