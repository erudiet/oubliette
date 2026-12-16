/**
 * The director: decides when the conductor acts on what the game asks for.
 *
 * A pure, deterministic function of a theme (in its manifest shape) and a
 * list of timed game events, returning a timeline of actions. The Godot
 * addon implements the same function (godot/addons/oubliette/director.gd);
 * `test/director/vectors/*.json` are the shared test vectors and
 * `docs/director.md` is the prose specification. Where they disagree, fix
 * the disagreement in all of them.
 *
 * Time is frames at the pack's sample rate. Decisions are taken once per
 * mix block (512 frames), at frames that are multiples of 512: a "tick".
 * Within a tick the order is fixed: commit a transition, start layer cues and
 * complete layer switches, arrive, apply the game's events, smooth intensity,
 * switch layers, apply the rules.
 */

import type { DirectorEvent, LeaveAt } from "../types/index.js";
import { MIX_BLOCK, nextBoundary, planTransition, type Clock, type TransitionRule } from "./conductor.js";

/* ------------------------------- the model -------------------------------- */

export interface DirectorStateConfig {
  priority: number;
  minBars: number;
  /** seconds */
  linger: number;
  fallTo?: string;
  /** seconds */
  enterDelay: number;
  [key: string]: unknown;
}

/** The parts of a manifest state the director reads. */
export interface DirectorStateModel {
  name: string;
  loop: boolean;
  next?: string;
  /** loop or body length in frames */
  frames: number;
  layers: DirectorLayerModel[];
  director: DirectorStateConfig;
}

/** A layer of a state as the director reads it. */
export interface DirectorLayerModel {
  name: string;
  intensity: [number, number];
  fadeIn: number;
  fadeOut: number;
  /** the boundary a switch waits for (default "now") */
  at?: string;
  /** stingers played with a switch on / off, landing on its boundary */
  enterCue?: string;
  exitCue?: string;
}

export interface DirectorCueModel {
  name: string;
  kind: "bridge" | "stinger";
  landingFrame: number;
  /** seconds */
  cooldown: number;
}

export interface ThemeDirectorConfig {
  start: string;
  intensityRise: number;
  intensityFall: number;
  hysteresis: number;
  stingerCooldown: number;
  [key: string]: unknown;
}

export interface ManifestRuleLike {
  leave: string;
  enter: string;
  fadeOut: number;
  fadeIn: number;
  bridge?: string;
  bridgeMode: string;
  stinger?: string;
}

/** What the director needs from a theme. A manifest theme entry has this shape. */
export interface DirectorTheme {
  samplesPerBeat: number;
  beatsPerBar: number;
  phraseBars: number;
  states: DirectorStateModel[];
  cues: DirectorCueModel[];
  transitions: { moves: Record<string, Record<string, ManifestRuleLike>> };
  director: ThemeDirectorConfig;
}

export interface DirectorInput {
  sampleRate: number;
  /** seconds to simulate */
  duration: number;
  /** smoothed intensity at frame 0 (default 0) */
  intensity?: number;
  /** the state to start in (default the theme's director.start) */
  start?: string;
  events: DirectorEvent[];
}

/* ------------------------------- the output ------------------------------- */

export type TransitionWhy = "rise" | "fall" | "lateral" | "handover" | "force";

/** A transition plan in absolute frames. */
export interface ScheduledPlan {
  leave: LeaveAt;
  boundary: number;
  destStart: number;
  destOffset: number;
  /** the first frame at which this transition is audible: after it, it is committed */
  audioStart: number;
  sourceExits: boolean;
  sourceFadeFrames: number;
  destFadeFrames: number;
  bridge?: { cue: string; start: number };
  stinger?: { cue: string; start: number };
}

export type SkipReason = "cooldown" | "no room" | "not a stinger" | "no such cue";

export type DirectorAction =
  | { frame: number; type: "enter"; state: string; offset: number; layers: string[] }
  | {
    frame: number; type: "schedule"; id: number; from: string; to: string; why: TransitionWhy;
    plan: ScheduledPlan; skipped: { cue: string; reason: "cooldown" | "no room" }[];
  }
  | { frame: number; type: "cancel"; id: number; from: string; to: string; reason: string }
  | { frame: number; type: "commit"; id: number; from: string; to: string }
  | { frame: number; type: "cue"; cue: string; kind: "bridge" | "stinger"; via: "transition" | "fire" | "layer" }
  /** `id` is the layer switch's, for a cue skipped by one */
  | { frame: number; type: "skip"; cue: string; reason: SkipReason; via: "transition" | "fire" | "layer"; id?: number }
  /** a layer switches: its fade starts at `frame`. `id` is the planned switch's, absent for an immediate one */
  | { frame: number; type: "layer"; state: string; layer: string; on: boolean; id?: number }
  /** a layer switch waiting for its boundary (`at` other than "now", or a cue) */
  | {
    frame: number; type: "layer-plan"; id: number; state: string; layer: string; on: boolean;
    at: string; boundary: number; cue?: { cue: string; start: number }; skipped: { cue: string; reason: SkipReason }[];
  }
  | { frame: number; type: "layer-cancel"; id: number; state: string; layer: string; on: boolean; reason: string };

export interface DirectorResult {
  actions: DirectorAction[];
  /** frames simulated */
  frames: number;
}

/* ------------------------------ the function ------------------------------ */

interface Visit {
  state: DirectorStateModel;
  /** absolute frame the state's clock started */
  start: number;
  /** clock position at `start` (enter: "sync") */
  offset: number;
  on: Map<string, boolean>;
}

/** A planned layer switch. Committed once its cue has started; it then completes at its boundary. */
export interface LayerSwitch {
  id: number;
  layer: string;
  on: boolean;
  boundary: number;
  cue?: { cue: string; start: number };
  committed: boolean;
}

interface Pending {
  id: number;
  from: string;
  to: string;
  why: TransitionWhy;
  plan: ScheduledPlan;
  committed: boolean;
}

const inRange = (x: number, r: [number, number]) => x >= r[0] && x <= r[1];

export function runDirector(theme: DirectorTheme, input: DirectorInput): DirectorResult {
  const director = createDirector(theme, input);
  const total = Math.round(input.duration * input.sampleRate);
  const events = input.events
    .map((e) => ({ ...e, frame: Math.round(e.at * input.sampleRate) }))
    .sort((a, b) => a.frame - b.frame);
  for (const e of events) {
    if (e.request !== undefined && !theme.states.some((s) => s.name === e.request)) throw new Error(`director: no state "${e.request}"`);
  }

  const actions: DirectorAction[] = [];
  let ei = 0;
  for (let now = 0; now <= total; now += MIX_BLOCK) {
    const start = ei;
    while (ei < events.length && events[ei].frame <= now) ei++;
    actions.push(...director.tick(start === ei ? undefined : events.slice(start, ei)));
  }
  actions.sort((a, b) => a.frame - b.frame);
  return { actions, frames: total };
}

export type TickEvent = Omit<DirectorEvent, "at"> & { frame: number };

/** A single playback's director. Tick once per MIX_BLOCK from frame 0, supplying
 * that tick's events in time order. Actions are returned in decision order,
 * including future cues. Run one tick ahead to catch between-tick boundaries. */
export function createDirector(theme: DirectorTheme, input: Pick<DirectorInput, "sampleRate" | "start" | "intensity">) {
  const sr = input.sampleRate;
  const sec = (s: number) => Math.round(s * sr);
  const clock: Clock = { samplesPerBeat: theme.samplesPerBeat, beatsPerBar: theme.beatsPerBar, phraseBars: theme.phraseBars };
  const barFrames = theme.samplesPerBeat * theme.beatsPerBar;
  const states = new Map(theme.states.map((s) => [s.name, s] as const));
  const cues = new Map(theme.cues.map((c) => [c.name, c] as const));
  const state = (n: string) => {
    const s = states.get(n);
    if (!s) throw new Error(`director: no state "${n}"`);
    return s;
  };
  const prio = (n: string) => state(n).director.priority;
  let actions: DirectorAction[] = [];
  const up = (theme.director.intensityRise * MIX_BLOCK) / sr;
  const down = (theme.director.intensityFall * MIX_BLOCK) / sr;
  const hyst = theme.director.hysteresis;

  let x = input.intensity ?? 0;
  let xTarget = x;
  let target = input.start ?? theme.director.start;
  let targetSince = 0;
  let forced = false;
  /** when the target last dropped below the current state, or null */
  let belowSince: number | null = null;
  let visit!: Visit;
  let pending: Pending | null = null;
  let nextId = 1;
  const lastStart = new Map<string, number>();
  /** planned layer switches of the current visit, by layer */
  const switches = new Map<string, LayerSwitch>();

  const layersOn = (s: DirectorStateModel) => new Map(s.layers.map((l) => [l.name, inRange(x, l.intensity)] as const));
  const current = () => (pending?.committed ? pending.to : visit.state.name);
  const resetFallClock = (at: number) => {
    belowSince = prio(target) < prio(current()) ? at : null;
  };

  const enter = (s: DirectorStateModel, start: number, offset: number) => {
    switches.clear();
    visit = { state: s, start, offset, on: layersOn(s) };
    actions.push({ frame: start, type: "enter", state: s.name, offset, layers: s.layers.filter((l) => visit.on.get(l.name)).map((l) => l.name) });
  };
  enter(state(target), 0, 0);

  const cooling = (cue: DirectorCueModel, at: number) => {
    const last = lastStart.get(cue.name);
    return last !== undefined && at - last < sec(cue.cooldown);
  };
  const playCue = (cue: DirectorCueModel, start: number, via: "transition" | "fire" | "layer") => {
    lastStart.set(cue.name, start);
    actions.push({ frame: start, type: "cue", cue: cue.name, kind: cue.kind, via });
  };

  /** Starts a planned layer switch's cue once its time has come, and completes the switch at its boundary. */
  const advanceSwitch = (sw: LayerSwitch, now: number) => {
    const s = visit.state.name;
    if (sw.cue && !sw.committed && sw.cue.start <= now) {
      const cue = cues.get(sw.cue.cue)!;
      if (lastStart.get(cue.name) === sw.cue.start) {
        // the same cue already starts on this frame (another layer, or the transition): it plays once
        sw.committed = true;
      } else if (cooling(cue, sw.cue.start)) {
        // something else played it meanwhile: the switch keeps its boundary, without the cue
        actions.push({ frame: now, type: "skip", cue: cue.name, reason: "cooldown", via: "layer", id: sw.id });
        sw.cue = undefined;
      } else {
        sw.committed = true;
        playCue(cue, sw.cue.start, "layer");
      }
    }
    if (sw.boundary <= now) {
      switches.delete(sw.layer);
      visit.on.set(sw.layer, sw.on);
      actions.push({ frame: sw.boundary, type: "layer", state: s, layer: sw.layer, on: sw.on, id: sw.id });
    }
  };
  const cancelSwitch = (sw: LayerSwitch, now: number, reason: string) => {
    switches.delete(sw.layer);
    actions.push({ frame: now, type: "layer-cancel", id: sw.id, state: visit.state.name, layer: sw.layer, on: sw.on, reason });
  };

  /** Commits a pending transition whose audio has started, and arrives at one whose destination has. */
  const advance = (now: number) => {
    if (pending && !pending.committed && pending.plan.audioStart <= now) {
      pending.committed = true;
      const p = pending;
      actions.push({ frame: p.plan.audioStart, type: "commit", id: p.id, from: p.from, to: p.to });
      for (const c of [p.plan.bridge, p.plan.stinger]) if (c) playCue(cues.get(c.cue)!, c.start, "transition");
      // the source is leaving: switches not yet under way are dropped, and so are
      // those whose boundary the source no longer reaches
      for (const l of visit.state.layers) {
        const sw = switches.get(l.name);
        if (sw && (!sw.committed || sw.boundary >= p.plan.destStart)) cancelSwitch(sw, p.plan.audioStart, `the state is changing to ${p.to}`);
      }
    }
    for (const l of visit.state.layers) {
      const sw = switches.get(l.name);
      if (sw) advanceSwitch(sw, now);
    }
    if (pending?.committed && pending.plan.destStart <= now) {
      const p = pending;
      pending = null;
      // a one-shot consumes the request that brought it: once it has handed
      // over, the game must ask for it again to hear it again
      if (p.why === "handover" && target === p.from) {
        target = p.to;
        targetSince = p.plan.destStart;
        forced = false;
      }
      enter(state(p.to), p.plan.destStart, p.plan.destOffset);
      resetFallClock(p.plan.destStart);
    }
  };

  const plan = (to: string, why: TransitionWhy, now: number): { plan: ScheduledPlan; skipped: { cue: string; reason: "cooldown" | "no room" }[] } => {
    const from = visit.state;
    const written = theme.transitions.moves[from.name]?.[to];
    if (!written) throw new Error(`director: no transition rule for ${from.name} -> ${to}`);
    const rule: TransitionRule = {
      leave: (why === "handover" ? "loop" : written.leave) as LeaveAt,
      enter: written.enter === "sync" ? "sync" : "start",
      fadeOut: written.fadeOut,
      fadeIn: written.fadeIn,
      bridge: written.bridge,
      bridgeMode: written.bridgeMode === "overlay" ? "overlay" : "between",
      stinger: written.stinger,
    };
    const base = visit.start - visit.offset;
    const pos = now - base;
    const skipped: { cue: string; reason: "cooldown" | "no room" }[] = [];
    for (;;) {
      const bridge = rule.bridge ? cues.get(rule.bridge) : undefined;
      const stinger = rule.stinger ? cues.get(rule.stinger) : undefined;
      const p = planTransition({
        clock, rule,
        source: { length: from.frames, loop: from.loop },
        dest: { length: state(to).frames, loop: state(to).loop },
        bridgeLanding: bridge?.landingFrame,
        stingerLanding: stinger?.landingFrame,
        // a one-shot's end is the boundary of its handover, even from its first frame
        request: why === "handover" ? Math.max(1, pos) : pos,
      });
      let drop: { which: "bridge" | "stinger"; cue: string; reason: "cooldown" | "no room" } | undefined;
      for (const [which, c, at] of [["bridge", bridge, p.bridge?.start], ["stinger", stinger, p.stinger?.start]] as const) {
        if (!c || at === undefined || drop) continue;
        if (base + at < now) drop = { which, cue: c.name, reason: "no room" };
        else if (cooling(c, base + at)) drop = { which, cue: c.name, reason: "cooldown" };
      }
      if (drop) {
        skipped.push({ cue: drop.cue, reason: drop.reason });
        rule[drop.which] = undefined;
        continue;
      }
      const starts = [p.boundary, p.bridge?.start, p.stinger?.start].filter((v): v is number => v !== undefined);
      return {
        skipped,
        plan: {
          leave: rule.leave,
          boundary: base + p.boundary,
          destStart: base + p.destStart,
          destOffset: p.destOffset,
          audioStart: base + Math.min(...starts),
          sourceExits: p.sourceExits,
          sourceFadeFrames: p.sourceFadeFrames,
          destFadeFrames: p.destFadeFrames,
          bridge: p.bridge && rule.bridge ? { cue: rule.bridge, start: base + p.bridge.start } : undefined,
          stinger: p.stinger && rule.stinger ? { cue: rule.stinger, start: base + p.stinger.start } : undefined,
        },
      };
    }
  };

  /** Where the rules want to go now, or null to stay. */
  const wanted = (now: number): { to: string; why: TransitionWhy } | null => {
    const cur = visit.state;
    const t = state(target);
    if (target !== cur.name && forced) return { to: target, why: "force" };
    const risePersisted = now - targetSince >= sec(t.director.enterDelay);
    if (!cur.loop) {
      if (target !== cur.name && prio(target) > cur.director.priority && risePersisted) return { to: target, why: "rise" };
      const dest = target !== cur.name ? target : cur.next && cur.next !== "*" ? cur.next : theme.director.start;
      return dest === cur.name ? null : { to: dest, why: "handover" };
    }
    if (target === cur.name) return null;
    if (prio(target) > cur.director.priority) return risePersisted ? { to: target, why: "rise" } : null;
    if (prio(target) === cur.director.priority) return { to: target, why: "lateral" };
    const d = cur.director;
    if (belowSince === null || now - belowSince < sec(d.linger) || now - visit.start < Math.round(d.minBars * barFrames)) return null;
    const to = d.fallTo && d.fallTo !== cur.name && states.has(d.fallTo) && prio(d.fallTo) > prio(target) ? d.fallTo : target;
    return { to, why: "fall" };
  };

  /** Plans a layer switch on its boundary, with its cue when the cue can reach it. */
  const planSwitch = (l: DirectorLayerModel, on: boolean, now: number) => {
    const s = visit.state;
    const at = l.at ?? "now";
    const base = visit.start - visit.offset;
    const pos = now - base;
    const skipped: { cue: string; reason: SkipReason }[] = [];
    const name = on ? l.enterCue : l.exitCue;
    let cue = name !== undefined ? cues.get(name) : undefined;
    if (name !== undefined && (!cue || cue.kind !== "stinger")) {
      skipped.push({ cue: name, reason: cue ? "not a stinger" : "no such cue" });
      cue = undefined;
    }
    let boundary: number;
    let cueAt: { cue: string; start: number } | undefined;
    for (;;) {
      const lead = cue ? cue.landingFrame : 0;
      const b = base + nextBoundary(at as LeaveAt, pos + lead, s.frames, s.loop, clock);
      if (cue) {
        const start = b - cue.landingFrame;
        const reason = start < now ? "no room" : cooling(cue, start) ? "cooldown" : undefined;
        if (reason) {
          skipped.push({ cue: cue.name, reason });
          cue = undefined;
          continue;
        }
        boundary = b;
        cueAt = { cue: cue.name, start };
      } else {
        // a one-shot has no boundary after its end: switch at once
        boundary = Math.max(b, now);
      }
      break;
    }
    const sw: LayerSwitch = { id: nextId++, layer: l.name, on, boundary, cue: cueAt, committed: false };
    switches.set(l.name, sw);
    actions.push({
      frame: now, type: "layer-plan", id: sw.id, state: s.name, layer: l.name, on, at, boundary,
      ...(cueAt ? { cue: cueAt } : {}), skipped,
    });
    for (const k of skipped) actions.push({ frame: now, type: "skip", cue: k.cue, reason: k.reason, via: "layer", id: sw.id });
    advanceSwitch(sw, now);
  };

  const fire = (name: string, now: number) => {
    const cue = cues.get(name);
    if (!cue) { actions.push({ frame: now, type: "skip", cue: name, reason: "no such cue", via: "fire" }); return; }
    if (cue.kind !== "stinger") { actions.push({ frame: now, type: "skip", cue: name, reason: "not a stinger", via: "fire" }); return; }
    const base = visit.start - visit.offset;
    const beat = base + nextBoundary("beat", now - base + cue.landingFrame, visit.state.frames, visit.state.loop, clock);
    const start = beat - cue.landingFrame;
    if (start < now) { actions.push({ frame: now, type: "skip", cue: name, reason: "no room", via: "fire" }); return; }
    if (cooling(cue, start)) { actions.push({ frame: now, type: "skip", cue: name, reason: "cooldown", via: "fire" }); return; }
    playCue(cue, start, "fire");
  };

  let now = 0;
  function tick(events: readonly TickEvent[] = []) {
    advance(now);

    for (const e of events) {
      if (e.request !== undefined) {
        if (e.request !== target) {
          target = e.request;
          targetSince = e.frame;
        }
        forced = e.force === true;
        const below = prio(target) < prio(current());
        if (!below) belowSince = null;
        else if (belowSince === null) belowSince = e.frame;
      }
      if (e.intensity !== undefined) xTarget = Math.min(1, Math.max(0, e.intensity));
      if (e.fire !== undefined) fire(e.fire, now);
    }

    x = x < xTarget ? Math.min(xTarget, x + up) : Math.max(xTarget, x - down);

    if (!pending?.committed) {
      for (const l of visit.state.layers) {
        const sw = switches.get(l.name);
        // a layer heading somewhere is judged against where it is heading
        const aim = sw ? sw.on : visit.on.get(l.name)!;
        const next = aim ? !(x < l.intensity[0] - hyst || x > l.intensity[1] + hyst) : inRange(x, l.intensity);
        if (next === aim) continue;
        if (sw) {
          // crossed back before the switch was under way: drop it. Once under way it completes first.
          if (!sw.committed) cancelSwitch(sw, now, "intensity crossed back");
          continue;
        }
        if ((l.at ?? "now") === "now" && (next ? l.enterCue : l.exitCue) === undefined) {
          visit.on.set(l.name, next);
          actions.push({ frame: now, type: "layer", state: visit.state.name, layer: l.name, on: next });
        } else {
          planSwitch(l, next, now);
        }
      }

      const w = wanted(now);
      if (pending && (!w || w.to !== pending.to)) {
        actions.push({
          frame: now, type: "cancel", id: pending.id, from: pending.from, to: pending.to,
          reason: w ? `replaced by a ${w.why} to ${w.to}` : target === visit.state.name ? "the game wants the current state again" : "no longer wanted",
        });
        pending = null;
      }
      if (w && !pending) {
        const { plan: p, skipped } = plan(w.to, w.why, now);
        const id = nextId++;
        pending = { id, from: visit.state.name, to: w.to, why: w.why, plan: p, committed: false };
        actions.push({ frame: now, type: "schedule", id, from: visit.state.name, to: w.to, why: w.why, plan: p, skipped });
        for (const s of skipped) actions.push({ frame: now, type: "skip", cue: s.cue, reason: s.reason, via: "transition" });
        advance(now);
      }
    }
    now += MIX_BLOCK;
    const batch = actions;
    actions = [];
    return batch;
  }
  return { tick, get intensity() { return x; } };
}

/* --------------------------- summary for agents --------------------------- */

export interface ScenarioCounts {
  /** state changes after the first state */
  stateChanges: number;
  entrances: Record<string, number>;
  /** stingers that played, by transition or by `fire` */
  stingers: number;
  bridges: number;
  /** cues skipped because they were cooling down or had no room */
  cuesSkipped: number;
  /** transitions scheduled and then cancelled before their audio started */
  cancelled: number;
  /** the shortest completed stay in any state (the last state is still playing, so it does not count) */
  shortestStay: { state: string; seconds: number } | null;
}

export function countActions(result: DirectorResult, sampleRate: number): ScenarioCounts {
  const enters = result.actions.filter((a) => a.type === "enter") as Extract<DirectorAction, { type: "enter" }>[];
  const entrances: Record<string, number> = {};
  for (const e of enters) entrances[e.state] = (entrances[e.state] ?? 0) + 1;
  let shortest: { state: string; seconds: number } | null = null;
  for (let i = 0; i + 1 < enters.length; i++) {
    const s = Math.round(((enters[i + 1].frame - enters[i].frame) / sampleRate) * 100) / 100;
    if (!shortest || s < shortest.seconds) shortest = { state: enters[i].state, seconds: s };
  }
  const cuesPlayed = result.actions.filter((a) => a.type === "cue") as Extract<DirectorAction, { type: "cue" }>[];
  return {
    stateChanges: enters.length - 1,
    entrances,
    stingers: cuesPlayed.filter((c) => c.kind === "stinger").length,
    bridges: cuesPlayed.filter((c) => c.kind === "bridge").length,
    cuesSkipped: result.actions.filter((a) => a.type === "skip").length,
    cancelled: result.actions.filter((a) => a.type === "cancel").length,
    shortestStay: shortest,
  };
}
