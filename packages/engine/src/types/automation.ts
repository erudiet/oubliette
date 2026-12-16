/** Parameter curves and note-driven ducking. */

/** Where an automation point sits: beats from the start of the state or cue. */
export type AutoTime = number;

export interface AutoPoint {
  at: AutoTime;
  v: number;
  /**
   * Shape of the segment from this point to the next, overriding the lane's
   * `curve`. A stepped vowel lane can glide for one held note; a cutoff lane
   * can jump at a drop and sweep everywhere else.
   */
  curve?: "lin" | "exp" | "step";
}

export type AutoTarget =
  | "gain" | "pan" | "cutoff" | "q" | "feedback" | "delayMix" | "reverbSend" | "pitch" | "filter" | "drive" | "vowel"
  | "resonance" | "envMod" | "decay" | "shift" | "rotor"
  | `send:${string}`;

export interface AutomationLane {
  /**
   * - `gain` in dB, added to the track gain
   * - `pan` -1..1, replaces the track pan
   * - `cutoff` in Hz and `q` 0..1, replacing the instrument's filter settings
   * - `feedback` 0..0.95 and `delayMix` 0..1, driving the track's `delay` insert
   * - `reverbSend` / `send:<bus>` in dB
   * - `pitch` in semitones, bending every voice of a synth track (0 = as
   *   written). The pitch riser, the tape-stop dive, the hoover bend.
   * - `drive` sets the `amount` of every `distort` insert in `track.fx`, and
   *   the `drive` (0..1) of every `resonator` in it
   * - `vowel` 0..4 (u o a e i) drives every `formant` insert on the track,
   *   in `track.fx` or in the instrument's own `fx`
   * - `shift` in Hz replaces the `hz` of every `freqShift` insert on the
   *   track, in `track.fx` or the instrument's own `fx`
   * - `rotor` 0..1 (slow .. fast) is the speed switch of every `rotary`
   *   insert on the track; the rotors follow it with their own inertia
   * - `resonance` (0..1), `envMod` (Hz) and `decay` (seconds) reach inside a
   *   synth patch like `filter` does and replace its filter's `q`, its
   *   `envAmount` and its filter envelope's decay: with `filter`, the knobs
   *   of a 303. `decay` is read once per note, at its onset.
   */
  target: AutoTarget;
  /** `exp` is the right default for cutoff: linear Hz sweeps sound wrong */
  curve?: "lin" | "exp" | "step";
  points: AutoPoint[];
}

/**
 * Sidechain ducking. The pump. Driven from another track's *note schedule*
 * rather than its audio, so it is order-independent and exactly repeatable, and
 * so a track can duck against a kick that is muted or soloed away.
 */
export interface DuckSpec {
  /** track id, list of track ids, or a sync value like "1/4" for a metronomic pump */
  from: string | string[];
  /** how far the gain drops, 0..1 (default 0.7) */
  depth?: number;
  /** seconds to reach full duck (default 0.005) */
  attack?: number;
  /** seconds held at full duck before recovering (default 0.02) */
  hold?: number;
  /** seconds to recover (default 0.25) */
  release?: number;
  /** recovery curve exponent; >1 recovers late and pumps harder (default 2) */
  curve?: number;
  /**
   * Duck this track's reverb returns with the same envelope. Without it the
   * dry signal pumps but its hall tail sits on every kick — the wash that
   * muddies a busy drop and stops the mix breathing as one thing.
   */
  wet?: boolean;
}
