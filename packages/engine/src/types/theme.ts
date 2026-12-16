/**
 * Themes and packs: the files an agent writes. A theme is one place or faction
 * in several moods (states), sharing one tempo, key, phrase length, hall and
 * band of tracks. A pack is a sellable set of themes.
 *
 * Everything that can be shared is declared once at theme level, so two states
 * cannot drift apart in tempo, tuning or mix: a state only says what its tracks
 * play and which layers it uses.
 */

import type { AutomationLane, DuckSpec } from "./automation.js";
import type { FxSpec, ReverbSpec } from "./fx.js";
import type { Part } from "./part.js";
import type { Patch } from "./patch.js";

export type Tuning = "equal" | "pythagorean" | "meantone" | "just" | number[] | { table: string | number[]; root?: string };

/** One instrument of the theme's band, shared by every state and cue that gives it parts. */
export interface Track {
  id: string;
  /** "preset:harp-hearth" or an inline patch object */
  instrument: string | Patch;
  /** the preset's controls, 0..1 by name; unset controls take the preset's default */
  controls?: Record<string, number>;
  /** dB */
  gain?: number;
  /** -1..1 */
  pan?: number;
  /** send to the theme's default reverb bus (`reverb`), in dB; omit or -Infinity for none */
  reverbSend?: number;
  /** sends to named busses declared in `reverbs`, in dB */
  sends?: Record<string, number>;
  transpose?: number;
  /** temperament for this track's pitched notes, overriding the theme's */
  tuning?: Tuning;
  fx?: FxSpec[];
  /** sidechain ducking, driven by other tracks' notes in the same state or cue */
  duck?: DuckSpec;
  /** free-form note for humans and agents */
  notes?: string;
}

/** A named group of tracks rendered to one stem per state. */
export interface LayerDef {
  tracks: string[];
  notes?: string;
}

/** How a layer behaves in one state. */
export interface StateLayer {
  /**
   * The layer sounds while the game's intensity is within `[low, high]`,
   * both 0..1 (default [0, 1], always on).
   */
  intensity?: [number, number];
  /** beats to fade in when intensity enters the range (default 2) */
  fadeIn?: number;
  /** beats to fade out when intensity leaves it (default 2) */
  fadeOut?: number;
  /**
   * The boundary of this state's grid a switch waits for: "now" (default)
   * starts the fade as soon as intensity crosses, "beat" | "bar" | "phrase"
   * starts it on the next such boundary. With fadeIn 0 and "bar" the layer
   * enters hard on a downbeat.
   */
  at?: LayerAt;
  /** a stinger played as the layer switches on, its landing on the switch's boundary */
  enterCue?: string;
  /** a stinger played as the layer switches off, its landing on the switch's boundary */
  exitCue?: string;
}

/** Where a layer switch starts. */
export type LayerAt = "now" | "beat" | "bar" | "phrase";

/**
 * How the director treats one state. The director is the logic that decides
 * when to act on what the game asks for; `docs/director.md` defines it.
 */
export interface StateDirector {
  /** urgency: a request for a higher-priority state is a rise, for a lower one a fall (default 0) */
  priority?: number;
  /** bars this state must have played before a fall may leave it (default 0) */
  minBars?: number;
  /** seconds the game must have wanted a lower state before a fall starts (default 0) */
  linger?: number;
  /** an intermediate state to fall to first, when it sits above the requested one */
  fallTo?: string;
  /** seconds a rise toward this state must persist before it is acted on (default 0) */
  enterDelay?: number;
  [key: string]: unknown;
}

/** One mood of the theme: a loop (or a one-shot) with its layers. */
export interface State {
  /** length in bars; a whole number of phrases */
  bars: number;
  /** false makes a one-shot (victory, defeat) that hands over to `next` when it ends (default true) */
  loop?: boolean;
  /**
   * The state a one-shot hands over to when it ends and the game has not
   * asked for another state meanwhile; "*" hands over to whatever the game
   * wants at that moment (the director's start state if that is this one).
   */
  next?: string;
  /** what each track plays, by track id, timed from the state's first beat */
  parts: Record<string, Part[]>;
  /** parameter curves per track id, in beats from the state's start; a looping lane must end where it began */
  automation?: Record<string, AutomationLane[]>;
  /** layer behaviour by layer name; a layer with parts here and no entry is always on */
  layers?: Record<string, StateLayer>;
  /** loudness relative to the pack target in LU, for a state meant to sit lower (default 0) */
  loudness?: number;
  director?: StateDirector;
  notes?: string;
}

/**
 * A one-shot musical event. A bridge carries the music from one state into
 * another; a stinger marks a moment over whatever is playing.
 */
export interface Cue {
  kind: "bridge" | "stinger";
  /** length of the musical body in bars */
  bars: number;
  /**
   * Beats from the cue's start to its landing: the downbeat it leads into.
   * Default: the end of the body for a bridge, the first beat for a stinger.
   */
  landing?: number;
  parts: Record<string, Part[]>;
  automation?: Record<string, AutomationLane[]>;
  /** dB trim on the rendered cue (default 0) */
  gain?: number;
  /**
   * Seconds after it starts before this cue may play again; while it cools
   * down a transition goes ahead without it and `fire` is dropped (default:
   * the director's `stingerCooldown` for a stinger, 0 for a bridge)
   */
  cooldown?: number;
  notes?: string;
}

export type LeaveAt = "now" | "beat" | "bar" | "phrase" | "loop";

/**
 * How the music gets from one state to another. Rules are matched most
 * specific first: a named `from` and `to` beat a wildcard, a wildcard beats
 * the default rule.
 */
export interface Transition {
  /** state name, list of names, or "*" */
  from: string | string[];
  to: string | string[];
  /** the boundary the source leaves on (default "bar") */
  leave?: LeaveAt;
  /** enter the destination at its first bar, or at the bar position the source was at (default "start") */
  enter?: "start" | "sync";
  /** beats over which the source fades out from the boundary (default 1) */
  fadeOut?: number;
  /** beats over which the destination fades in from the boundary (default 0) */
  fadeIn?: number;
  /** a bridge cue to play */
  bridge?: string;
  /**
   * `between` plays the bridge from the boundary and starts the destination
   * at its landing; `overlay` starts it early so its landing falls on the
   * boundary, over the source's last bars (default "between")
   */
  bridgeMode?: "between" | "overlay";
  /** a stinger cue that lands on the destination's first beat */
  stinger?: string;
}

/** Theme-wide director settings. */
export interface Director {
  /** the state the theme starts in (default: the first state) */
  start?: string;
  /** how fast the smoothed intensity may rise and fall, in units per second (default 0.5 and 0.08: 2 s up, 12.5 s down) */
  intensityRise?: number;
  intensityFall?: number;
  /** how far intensity must leave a layer's range before the layer switches off (default 0.05) */
  hysteresis?: number;
  /** default cooldown of every stinger, in seconds (default 25) */
  stingerCooldown?: number;
  [key: string]: unknown;
}

/** One timed input from the game, for scenarios. `at` is seconds from the start. */
export interface DirectorEvent {
  at: number;
  /** the state the game wants from now on */
  request?: string;
  /** skip the director's rules for this request (cutscenes, game over) */
  force?: boolean;
  /** the target intensity, 0..1 */
  intensity?: number;
  /** a stinger to play on the next beat */
  fire?: string;
}

/** A named sequence of game events the audit plays through the director. */
export interface Scenario {
  name: string;
  description?: string;
  /** seconds to simulate */
  duration: number;
  /** smoothed intensity at the start (default 0) */
  intensity?: number;
  /** the state it starts in (default the theme's director start) */
  start?: string;
  events: DirectorEvent[];
}

export interface Theme {
  $schema?: string;
  /** file-safe name, used for folders in an exported pack */
  name: string;
  title?: string;
  notes?: string;
  seed?: number;
  /** quarter notes per minute, the whole theme */
  bpm: number;
  /** `[beats, unit]`; a beat is always a quarter note (default [4, 4]) */
  timeSignature?: [number, number];
  /** the tonic every state shares, e.g. "D" */
  key: string;
  /** the theme's home mode, for humans and agents */
  mode?: string;
  /** bars per phrase; every state is a whole number of phrases (default 4) */
  phraseBars?: number;
  tuning?: Tuning;
  /** seconds of ring kept after a one-shot and after a loop's last pass (default 4) */
  tail?: number;
  /** the default reverb bus, addressed by `track.reverbSend` */
  reverb?: ReverbSpec;
  /** further named busses, addressed by `track.sends` */
  reverbs?: Record<string, ReverbSpec>;
  tracks: Track[];
  layers: Record<string, LayerDef>;
  states: Record<string, State>;
  cues?: Record<string, Cue>;
  transitions?: Transition[];
  director?: Director;
  /** game-event sequences the audit runs on top of the built-in ones */
  scenarios?: Scenario[];
}

/** A sellable set of themes. */
export interface Pack {
  $schema?: string;
  /** file-safe name */
  name: string;
  title: string;
  author?: string;
  description?: string;
  version?: string;
  license?: string;
  /** theme files, relative to the pack file */
  themes: string[];
  /** sample rate of every file in the pack (default 48000) */
  sampleRate?: number;
  loudness?: {
    /** integrated loudness of every state at full intensity, LUFS (default -16) */
    target?: number;
    /** highest sample peak a state may reach at full intensity, dBFS (default -1) */
    ceiling?: number;
  };
}
