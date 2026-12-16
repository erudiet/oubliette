/** Instrument patches: what a preset or an inline `instrument` describes. */

import type { FxSpec } from "./fx.js";

/**
 * `metal` is six detuned squares at the TR-808 cymbal ratios — the source for
 * hats, rides and cymbals. Filter it high; on its own it is a dissonant clang.
 */
export type Wave = "saw" | "square" | "pulse" | "tri" | "sine" | "noise" | "metal" | "string";

/**
 * Phase modulation of one oscillator by a sine, which is what "FM" means on
 * every FM synth that shipped. Metallic percussion, bells, growl basses and
 * the clank of industrial techno all live here.
 */
export interface FmSpec {
  /** modulator frequency as a ratio of the oscillator's (1.41, 2.76, 3.53 are metallic) */
  ratio?: number;
  /** modulator at a fixed frequency in Hz instead of a ratio */
  fixed?: number;
  /** peak modulation index — roughly how many sidebands; 0.5 warm, 3 bright, 8 harsh */
  index: number;
  /** seconds for the index to fall to about 1% (exponential); omit to hold it */
  decay?: number;
  /** fraction of `index` the decay settles at, 0..1 (default 0) */
  floor?: number;
  /** modulator feedback, 0..1 — turns the sine modulator towards a saw */
  feedback?: number;
}

export interface StringSpec {
  /** seconds for the string to ring down 60 dB (default 5) */
  decay?: number;
  /** 0..1 brightness of the loop: 0.3 nylon or palm-muted, 0.6 steel, 0.9 wire (default 0.6) */
  damp?: number;
  /** 0.02..0.5 picking position: 0.5 is hollow (the 12th fret), 0.1 near the bridge (default 0.13) */
  pick?: number;
}

export interface OscSpec {
  /**
   * `string` is a plucked string (Karplus-Strong), not a waveform: it is
   * picked at note-on and rings down on its own, so the amp envelope only
   * needs to gate it. Shape it with `string`. Ignores `fm`, `ring`, `sync`.
   */
  wave: Wave;
  /** settings for `wave: "string"` */
  string?: StringSpec;
  /** semitone offset */
  semis?: number;
  /** fine detune in cents */
  detune?: number;
  /** 0..1 linear level */
  level?: number;
  /** pulse width for `pulse`, 0..1 */
  width?: number;
  /** number of stacked detuned copies (supersaw-ish) */
  unison?: number;
  /** unison detune spread in cents */
  spread?: number;
  /** stereo spread of unison voices, 0..1 */
  stereo?: number;
  /**
   * Start phase at note-on, 0..1 of a cycle. Without it the oscillator is
   * free-running: each voice starts at its own seeded phase, so attacks vary
   * from note to note. Pinned, every note starts on the same point of the
   * waveform (0 is a sine's rising zero crossing) and every unison or
   * supersaw copy starts together. That is what a rolling trance or psytrance
   * bass needs: identical sixteenths, and a sub that does not change level
   * with the luck of the phase. A pinned oscillator also gives up its
   * per-voice tuning jitter. Ignored by `string` and `shepard`.
   */
  phase?: number;
  /**
   * Roland JP-8000 supersaw, after Adam Szabo's analysis: seven voices at the
   * measured non-uniform detune offsets, with the knob mapped through the
   * measured curve (shallow to ~0.5, steep after). 0..1; 0.2–0.45 is a trance
   * or techno lead, 0.7+ a hoover wash. Overrides `unison` and `spread`.
   */
  supersaw?: number;
  /** phase-modulate this oscillator by a sine — see FmSpec */
  fm?: FmSpec;
  /** multiply this oscillator by a sine — see RingSpec */
  ring?: RingSpec;
  /** an endless glissando of octave partials instead of one pitch — see ShepardSpec */
  shepard?: ShepardSpec;
  /**
   * Hard sync: a slave oscillator at `ratio` times the note, restarted on
   * every cycle of the note itself. The pitch stays the note's; the ratio
   * sets the timbre — the tearing Prophet / Jupiter sync lead. A bare number
   * is the ratio. `fm` and `ring` are ignored on a synced oscillator.
   */
  sync?: number | SyncSpec;
}

/**
 * Hard sync. Sweeping the ratio is what makes sync sound like sync: `sweep`
 * starts the slave that many semitones above `ratio` and lets it fall over
 * `decay`, and an LFO with `target: "sync"` moves it continuously.
 */
export interface SyncSpec {
  /** slave frequency as a ratio of the note, 1..16 (1 is no audible sync; 2–5 is the classic range) */
  ratio: number;
  /** semitones added to the slave at note-on, falling away over `decay` (default 0) */
  sweep?: number;
  /** seconds for the sweep to fall to about 1% (default 0.3) */
  decay?: number;
}

/**
 * Shepard–Risset glissando: octave-spaced copies of the oscillator gliding
 * together under a fixed bell over log frequency. Partials fade in at the
 * bottom and out at the top, so the pitch falls (or rises) forever and never
 * arrives. The note sets the register — the bell is centred on its pitch —
 * and pitch lanes, LFOs and the pitch envelope move the whole bell.
 * `unison`, `supersaw`, `fm` and `ring` are ignored on a shepard oscillator.
 * A sine is the classic tone; a triangle or saw thickens it.
 */
export interface ShepardSpec {
  /** semitones per second; negative falls (default -1, an octave in 12 s) */
  rate?: number;
  /** octaves the bell spans, and the number of partials, 2..12 (default 8) */
  octaves?: number;
}

/**
 * Ring modulation: the oscillator multiplied by a sine carrier. The output
 * holds the sum and difference frequencies and none of the originals, so a
 * non-integer `ratio` turns a bass into clanging metal that still follows the
 * notes — the MS-20 ring-mod bass of industrial and EBM. An integer ratio
 * stays harmonic and just hollows the tone out.
 */
export interface RingSpec {
  /** carrier frequency as a ratio of the oscillator's (default 1) */
  ratio?: number;
  /** carrier at a fixed frequency in Hz instead — no longer tracks the note */
  fixed?: number;
  /** 0..1, 1 = fully ring-modulated, 0.5 = half dry (default 1) */
  mix?: number;
}

export interface EnvSpec {
  /** seconds */
  a?: number;
  d?: number;
  /** 0..1 sustain level */
  s?: number;
  r?: number;
  /** envelope curve exponent; >1 = slower start */
  curve?: number;
  /**
   * `exp` makes decay and release true exponentials, with `d`/`r` the time to
   * fall to about -43 dB. That is the shape of every analog drum: use it for a
   * kick's pitch sweep and amp, and for any percussive decay.
   */
  shape?: "power" | "exp";
}

export interface FilterSpec {
  type?: "lp" | "hp" | "bp";
  /** Hz */
  cutoff?: number;
  /** resonance, 0..1 (0.99 self-oscillates) */
  q?: number;
  /** Hz added at full envelope */
  envAmount?: number;
  /** 0..1, how much note pitch opens the filter */
  keyTrack?: number;
  /** 12 or 24 dB/oct */
  slope?: 12 | 24;
  /**
   * Saturate the filter input and its resonance loop, like an analog ladder.
   * 1 is subtle, 2–4 is an acid line that growls instead of whistling. Omit
   * for the clean linear filter.
   */
  drive?: number;
  /**
   * `svf` (default) is the clean two-pole state-variable filter, cascaded for
   * 24 dB — Oberheim SEM, glassy. `ladder` is a four-pole transistor ladder
   * with saturation in its feedback loop: rounder and heavier, it loses some
   * bass as resonance rises and self-oscillates at `q: 1`. It is the Moog,
   * Jupiter and Prophet sound. On a ladder `slope: 12` taps the second pole,
   * and `drive` (default 0.5) sets how hard the loop saturates.
   */
  model?: "svf" | "ladder";
  /** Hz added to the cutoff at velocity 1, scaled by velocity — harder notes are brighter */
  velocity?: number;
}

/**
 * The imperfections of a real polysynth, which are most of why one sounds
 * expensive and a clean digital voice sounds cheap. Every field is opt-in.
 */
export interface AnalogSpec {
  /**
   * Cents each oscillator wanders on its own slow, seeded random walk. 2–4 is
   * a healthy Prophet-5, 6–10 a warm Juno pad, 15+ a tape-worn Polymoog.
   * Unison copies drift independently, so a stack beats and breathes instead
   * of phasing at one fixed rate.
   */
  drift?: number;
  /**
   * 0..1: how unlike each other the voice cards are. Notes are dealt to cards
   * round-robin, and each card has its own fixed tuning offset (up to ±6
   * cents), cutoff (±25%) and envelope timing (±15%), so a chord is a
   * little uneven the way hardware is. 0.2–0.5 is a well-used poly.
   */
  slop?: number;
  /** per-voice saturation after the filter, a VCA running hot: 1 warm, 3 thick (default 0, clean) */
  drive?: number;
}

export interface LfoSpec {
  rate?: number;
  shape?: "sine" | "tri" | "saw" | "square" | "random";
  /**
   * target-dependent: pitch=cents, filter=Hz, amp=0..1, pan=0..1, width=pulse
   * width offset (0.1–0.35 is the classic PWM; it moves `pulse` oscillators only),
   * sync=semitones added to every synced oscillator's slave
   */
  depth?: number;
  target?: "pitch" | "filter" | "amp" | "pan" | "width" | "sync";
  /** fade-in seconds */
  delay?: number;
  /** sync lfo phase to note start */
  retrigger?: boolean;
}

/**
 * What an accented step (`!` in a seq) does to a voice. Modelled on a 303,
 * where accent is not just "louder": it opens the filter and shortens the
 * envelope, which is what makes an acid line bite on the accented steps.
 */
export interface AccentSpec {
  /** extra velocity, added then clamped to 1 (default 0.25) */
  level?: number;
  /** extra filter cutoff in Hz on accented notes (default 0) */
  filter?: number;
  /** multiplies the amp decay on accented notes; <1 is snappier (default 1) */
  decay?: number;
}

export interface SynthPatch {
  name?: string;
  kind?: "synth";
  osc?: OscSpec[];
  /**
   * A noise source under the oscillators. `brown` is integrated white noise,
   * a roar with almost nothing above 1 kHz — the harsh-noise wall's floor.
   * `crackle` is sparse seeded impulses at `density` per second, each a click
   * of random size with the occasional pop: burnt vinyl, embers, rot.
   */
  noise?: { level?: number; color?: "white" | "pink" | "brown" | "crackle"; density?: number };
  filter?: FilterSpec;
  ampEnv?: EnvSpec;
  filterEnv?: EnvSpec;
  /** pitch envelope — essential for drums and bells. `amount` is in semitones. */
  pitchEnv?: EnvSpec & { amount: number };
  lfo?: LfoSpec[];
  /**
   * Portamento in seconds. Non-zero makes the patch **monophonic**: a new note
   * steals the running voice and slides into it rather than starting a new one.
   * This is how a 303 bassline works and what `-` slide steps drive.
   */
  glide?: number;
  /** force monophonic legato without portamento */
  mono?: boolean;
  /** what `!` accented steps do — see AccentSpec */
  accent?: AccentSpec;
  /** max simultaneous voices; older voices are stolen */
  voices?: number;
  /** voice-card imperfections: drift, slop and a hot VCA — see AnalogSpec */
  analog?: AnalogSpec;
  /**
   * 0..1: pan each voice card to its own place, alternating sides, the way an
   * OB-X's per-voice pan pots were set. A held chord spreads across the
   * stereo field note by note instead of every note sitting in the middle.
   * Ignored on a monophonic patch.
   */
  voicePan?: number;
  /** overall patch trim in dB */
  gain?: number;
  /** per-instrument insert effects */
  fx?: FxSpec[];
  /** per-note gain by pitch — see RegisterGain */
  registerGain?: RegisterGain;
  /**
   * Further synth patches played by every note alongside this one, each with
   * its own oscillators, filter, envelopes and fx, summed before this patch's
   * `fx`. This is how a kick is built — a sine body, a noise click and a sub
   * tail are three envelopes, not one — and how a bass gets a clean sub under
   * a driven mid. A layer's `gain` trims it in the stack.
   */
  layers?: SynthPatch[];
}

export interface SoundfontPatch {
  name?: string;
  kind: "soundfont";
  /** path to .sf2, relative to project root or absolute */
  sf2: string;
  program: number;
  bank?: number;
  gain?: number;
  fx?: FxSpec[];
  /** per-note gain by pitch — see RegisterGain */
  registerGain?: RegisterGain;
}

/**
 * A multisampled instrument from an .sfz file — the format free orchestral
 * libraries ship in. Played natively by the engine; see sfz.ts for the subset
 * of the format it reads.
 */
export interface SfzPatch {
  name?: string;
  kind: "sfz";
  /** path to the .sfz file, relative to the project root (conventionally sfz/) */
  sfz: string;
  /** output trim in dB */
  gain?: number;
  /** fine tune in cents, on top of the file's own tuning */
  tune?: number;
  /** seconds; overrides the file's ampeg_attack — a slower bow or breath */
  attack?: number;
  /** seconds; overrides the file's ampeg_release — how long the room hears a note stop */
  release?: number;
  /** max simultaneous voices (default 48) */
  voices?: number;
  fx?: FxSpec[];
  /** per-note gain by pitch — see RegisterGain */
  registerGain?: RegisterGain;
}


/** One lane of a drum kit. */
export interface KitVoice {
  /** "preset:drum-tenor" or an inline synth or sfz patch */
  instrument: string | Patch;
  /** control values for the lane's preset, 0..1 by name (see PresetControl) */
  controls?: Record<string, number>;
  /** pitch this lane plays at when a step names it (default C3) */
  note?: string | number;
  /** lane trim in dB */
  gain?: number;
  /** lane pan, -1..1 */
  pan?: number;
  /**
   * Name of a choke group. A new hit in a group cuts every sounding note in the
   * same group — an open hat closed by the next closed hat, the way one physical
   * hi-hat cannot be open and shut at once.
   */
  choke?: string;
  /**
   * Lanes are one-shot by default: a hit rings for as long as its own envelope
   * (a synth) or its sample (an sfz lane, cut short by the preset's `release`
   * when that is shorter) lasts and ignores the step's gate, the way a drum
   * machine does. Set false for a lane that should hold for the length of the
   * note written and then release: a snare roll, a tonal lane.
   */
  oneShot?: boolean;
}

/**
 * A drum kit: named lanes addressed by name from a step string, so a pattern
 * reads `"k . h k s . h ."` instead of a column of note numbers. Lanes render
 * independently and sum into the one stem.
 */
export interface KitPatch {
  name?: string;
  kind: "kit";
  voices: Record<string, KitVoice>;
  gain?: number;
  fx?: FxSpec[];
}

export type Patch = SynthPatch | SoundfontPatch | SfzPatch | KitPatch;

/**
 * Per-note gain by pitch: `[[note, dB], ...]` breakpoints in ascending pitch,
 * linear in semitones between them and held flat beyond the ends. Applied at
 * note-on, so a sampled section whose top octave was recorded hot can be
 * levelled without touching the sample map. Notes are names or MIDI numbers.
 */
export type RegisterGain = [string | number, number][];

/**
 * A named knob on a preset, 0..1. Every target is written into the preset
 * object at `path` before it is rendered: `from` at 0, `to` at 1, linear in
 * between, or geometric with `curve: "exp"` (for frequencies and times).
 * The value already at that path in the preset file is a placeholder.
 */
export interface PresetControl {
  description: string;
  default: number;
  targets: ControlTarget[];
}

export interface ControlTarget {
  /** dotted path into the preset: `filter.cutoff`, `osc[1].string.damp`, `fx[0].highShelf[1]`, `voices.K.controls.ring` */
  path: string;
  from: number;
  to: number;
  curve?: "lin" | "exp";
}

export type Articulation = "sustained" | "short" | "plucked" | "struck";

/** What a preset file carries besides the patch itself. None of it is rendered except `controls` and `registerGain`. */
export interface PresetMeta {
  description?: string;
  tags?: string[];
  articulation?: Articulation;
  /** lowest and highest playable notes */
  range?: [string | number, string | number];
  /** where the samples or the design came from */
  source?: string;
  controls?: Record<string, PresetControl>;
}

export type PresetFile = Patch & PresetMeta;
