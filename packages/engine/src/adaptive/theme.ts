/**
 * Theme helpers shared by rendering, validation, export and audit: defaults,
 * layer membership, the segments a theme renders, and transition matching.
 */

import type { SegmentSpec } from "../render/segment.js";
import type { Cue, LayerAt, LeaveAt, State, StateLayer, Theme, Transition } from "../types/index.js";
import { barBeats } from "../util/theory.js";
import type { DirectorStateConfig, ManifestRuleLike, ThemeDirectorConfig } from "./director.js";

export const DEFAULT_SAMPLE_RATE = 48000;
export const DEFAULT_LOUDNESS_TARGET = -16;
export const DEFAULT_CEILING = -1;

export function beatsPerBar(theme: Theme): number {
  return barBeats(theme.timeSignature);
}

export function phraseBars(theme: Theme): number {
  return theme.phraseBars ?? 4;
}

export function isLoop(state: State): boolean {
  return state.loop !== false;
}

/** The layer each track belongs to (undefined for tracks only cues use). */
export function layerOfTrack(theme: Theme): Map<string, string> {
  const out = new Map<string, string>();
  for (const [name, layer] of Object.entries(theme.layers ?? {})) {
    for (const id of layer.tracks ?? []) if (!out.has(id)) out.set(id, name);
  }
  return out;
}

/** Layers that have at least one part in a state, in theme order. */
export function layersInState(theme: Theme, state: State): string[] {
  const of = layerOfTrack(theme);
  const used = new Set(Object.keys(state.parts ?? {}).map((id) => of.get(id)).filter((x): x is string => !!x));
  return Object.keys(theme.layers ?? {}).filter((l) => used.has(l));
}

export interface ResolvedStateLayer {
  intensity: [number, number];
  fadeIn: number;
  fadeOut: number;
  at: LayerAt;
  enterCue?: string;
  exitCue?: string;
}

export function stateLayer(state: State, layer: string): ResolvedStateLayer {
  const l: StateLayer = state.layers?.[layer] ?? {};
  return {
    intensity: l.intensity ?? [0, 1],
    fadeIn: l.fadeIn ?? 2,
    fadeOut: l.fadeOut ?? 2,
    at: l.at ?? "now",
    ...(l.enterCue !== undefined ? { enterCue: l.enterCue } : {}),
    ...(l.exitCue !== undefined ? { exitCue: l.exitCue } : {}),
  };
}

export function stateSegment(name: string, state: State): SegmentSpec {
  return { kind: "state", name, bars: state.bars, loop: isLoop(state), parts: state.parts ?? {}, automation: state.automation };
}

export function cueSegment(name: string, cue: Cue): SegmentSpec {
  return { kind: "cue", name, bars: cue.bars, loop: false, parts: cue.parts ?? {}, automation: cue.automation };
}

/** Beats from a cue's start to its landing. */
export function cueLanding(theme: Theme, cue: Cue): number {
  return cue.landing ?? (cue.kind === "bridge" ? cue.bars * beatsPerBar(theme) : 0);
}

export interface ResolvedTransition {
  from: string;
  to: string;
  leave: LeaveAt;
  enter: "start" | "sync";
  fadeOut: number;
  fadeIn: number;
  bridge?: string;
  bridgeMode: "between" | "overlay";
  stinger?: string;
  /** index of the rule in `theme.transitions`, or -1 for the built-in default */
  rule: number;
}

/** The built-in rule, used when no rule in the theme matches. */
export const DEFAULT_TRANSITION: Omit<ResolvedTransition, "from" | "to" | "rule"> = {
  leave: "bar", enter: "start", fadeOut: 1, fadeIn: 0, bridgeMode: "between",
};

function names(x: string | string[]): string[] {
  return Array.isArray(x) ? x : [x];
}

/** 2 for a named match, 1 for a wildcard, -1 for no match. */
function matchScore(pattern: string | string[], name: string): number {
  const list = names(pattern);
  if (list.includes(name)) return 2;
  if (list.includes("*")) return 1;
  return -1;
}

/**
 * The rule for one move. Most specific wins: a rule naming both ends beats
 * one naming the source, which beats one naming the destination, which beats
 * `* -> *`. Among equals the first in the file wins.
 */
export function resolveTransition(theme: Theme, from: string, to: string): ResolvedTransition {
  let best: { rule: Transition; index: number; score: number } | undefined;
  (theme.transitions ?? []).forEach((rule, index) => {
    const f = matchScore(rule.from, from);
    const t = matchScore(rule.to, to);
    if (f < 0 || t < 0) return;
    // source specificity counts more than destination
    const score = f * 3 + t;
    if (!best || score > best.score) best = { rule, index, score };
  });
  const r = best?.rule;
  return {
    from, to,
    leave: r?.leave ?? DEFAULT_TRANSITION.leave,
    enter: r?.enter ?? DEFAULT_TRANSITION.enter,
    fadeOut: r?.fadeOut ?? DEFAULT_TRANSITION.fadeOut,
    fadeIn: r?.fadeIn ?? DEFAULT_TRANSITION.fadeIn,
    bridge: r?.bridge,
    bridgeMode: r?.bridgeMode ?? DEFAULT_TRANSITION.bridgeMode,
    stinger: r?.stinger,
    rule: best ? best.index : -1,
  };
}

/**
 * The grid a looping state needs ring-outs on: the finest boundary any move
 * out of it rings out from (`fadeOut: 0` on `beat`, `bar` or `phrase`), or
 * undefined when none does. The loop's end always has one: the stem's tail.
 */
export function exitGrid(theme: Theme, from: string): LayerAt | undefined {
  const state = theme.states?.[from];
  if (!state || !isLoop(state)) return undefined;
  const order: LayerAt[] = ["beat", "bar", "phrase"];
  let best = order.length;
  for (const to of Object.keys(theme.states ?? {})) {
    if (to === from) continue;
    const r = resolveTransition(theme, from, to);
    if (r.fadeOut !== 0) continue;
    const i = order.indexOf(r.leave as LayerAt);
    if (i >= 0 && i < best) best = i;
  }
  return order[best];
}

/** The exit boundaries of a looping state, in beats from its start: every `grid` line inside the loop. */
export function exitBeats(theme: Theme, from: string): number[] {
  const grid = exitGrid(theme, from);
  if (!grid) return [];
  const bpb = beatsPerBar(theme);
  const step = grid === "beat" ? 1 : grid === "bar" ? bpb : bpb * phraseBars(theme);
  const out: number[] = [];
  for (let b = step; b < theme.states[from].bars * bpb - 1e-9; b += step) out.push(b);
  return out;
}

/** Every state-to-state move the game could make (a state never transitions to itself). */
export function allMoves(theme: Theme): [string, string][] {
  const states = Object.keys(theme.states ?? {});
  const out: [string, string][] = [];
  for (const a of states) for (const b of states) if (a !== b) out.push([a, b]);
  return out;
}

/* --------------------------- director defaults ---------------------------- */

export const DIRECTOR_DEFAULTS = {
  intensityRise: 0.5,
  intensityFall: 0.08,
  hysteresis: 0.05,
  stingerCooldown: 25,
} as const;

/** A state's director settings with defaults filled in, as the manifest carries them. */
export function stateDirector(theme: Theme, name: string): DirectorStateConfig {
  const d = theme.states[name]?.director ?? {};
  const out: DirectorStateConfig = {
    ...d,
    priority: d.priority ?? 0,
    minBars: d.minBars ?? 0,
    linger: d.linger ?? 0,
    enterDelay: d.enterDelay ?? 0,
  };
  if (d.fallTo === undefined) delete out.fallTo;
  return out;
}

/** The theme's director settings with defaults filled in. */
export function themeDirector(theme: Theme): ThemeDirectorConfig {
  const d = theme.director ?? {};
  return {
    ...d,
    start: d.start ?? Object.keys(theme.states ?? {})[0],
    intensityRise: d.intensityRise ?? DIRECTOR_DEFAULTS.intensityRise,
    intensityFall: d.intensityFall ?? DIRECTOR_DEFAULTS.intensityFall,
    hysteresis: d.hysteresis ?? DIRECTOR_DEFAULTS.hysteresis,
    stingerCooldown: d.stingerCooldown ?? DIRECTOR_DEFAULTS.stingerCooldown,
  };
}

/** Seconds a cue cools down after it starts. */
export function cueCooldown(theme: Theme, cue: Cue): number {
  return cue.cooldown ?? (cue.kind === "stinger" ? themeDirector(theme).stingerCooldown : 0);
}

/** A resolved rule in the manifest's shape. */
export function ruleOut(r: ResolvedTransition): ManifestRuleLike {
  const out: ManifestRuleLike = {
    leave: r.leave, enter: r.enter, fadeOut: r.fadeOut, fadeIn: r.fadeIn,
    bridge: r.bridge, bridgeMode: r.bridgeMode, stinger: r.stinger,
  };
  if (out.bridge === undefined) delete out.bridge;
  if (out.stinger === undefined) delete out.stinger;
  return out;
}

/** The resolved rule for every state-to-state move: moves[from][to]. */
export function movesOf(theme: Theme): Record<string, Record<string, ManifestRuleLike>> {
  const moves: Record<string, Record<string, ManifestRuleLike>> = {};
  for (const [a, b] of allMoves(theme)) (moves[a] ??= {})[b] = ruleOut(resolveTransition(theme, a, b));
  return moves;
}
