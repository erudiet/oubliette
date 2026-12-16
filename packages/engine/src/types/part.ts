/** What a track plays: notes, step sequences, arpeggios, and how they are placed in a state or cue. */

export interface NoteEvent {
  /** start, in beats from the start of the part */
  t: number;
  /** duration in beats */
  d: number;
  /** "D3" / "F#4" / midi number */
  p: string | number;
  /** velocity 0..1 (default 0.8) */
  v?: number;
  /** kit lane or sampler slice this event addresses */
  voice?: string;
  /** accented — see SynthPatch.accent */
  accent?: boolean;
  /** slide into the next note (needs a `glide` on the patch) */
  slide?: boolean;
  /**
   * Bend this one note, synth tracks only. A number is semitones: the note
   * starts as written and has moved that far by its end (`-12` is an octave
   * dive across the note). The object form places the move inside the note
   * (`start`/`end` as fractions of its length) and `scoop` reverses it: the
   * note starts `semis` away and arrives at the written pitch.
   */
  bend?: number | NoteBend;
}

export interface NoteBend {
  /** semitones away from the written pitch */
  semis: number;
  /** 0..1 of the note's length where the move begins (default 0) */
  start?: number;
  /** 0..1 of the note's length where it is complete (default 1) */
  end?: number;
  /** start `semis` away and arrive at the written pitch, instead of leaving it */
  scoop?: boolean;
}

export interface EuclidSpec {
  /** hits to distribute */
  pulses: number;
  /** across this many steps */
  steps: number;
  /** rotate the pattern left by this many steps */
  rotate?: number;
  /** what to place on a hit — a note name or a kit lane (default "x") */
  note?: string;
}

export interface SeqSpec {
  /**
   * Step string. Tokens separated by whitespace:
   *
   *   "D3"          note
   *   "k"           kit lane, when the instrument is a kit
   *   "s3"          slice 3, when the instrument is a sampler with slices
   *   "."           rest
   *   "~"           tie / extend the previous note
   *   "D3:0.4"      explicit velocity
   *   "k*3"         ratchet: three evenly spaced hits inside the step
   *   "k?0.6"       plays with probability 0.6 (seeded, so still deterministic)
   *   "D3!"         accent
   *   "D3-"         slide into the next note
   *   "[D3 F3 A3]"  stack
   *
   * Modifiers combine in any order: "k*4?0.5", "D2!-".
   */
  steps?: string;
  /** generate `steps` from a euclidean rhythm instead of writing them out */
  euclid?: EuclidSpec;
  /** length of one step in beats (default 0.25 = 16ths) */
  step?: number;
  /** gate length as a fraction of the step (default 0.9) */
  gate?: number;
  /** default velocity */
  v?: number;
  /** delay every other step by this fraction of a step, 0..1. 0.15 is a light shuffle. */
  shuffle?: number;
  /** humanise timing, in beats */
  swing?: number;
  jitter?: number;
  /** velocity variation, 0..1, seeded */
  humanize?: number;
  /**
   * Roll `?` probabilities afresh on every repeat of the part (seeded, so
   * still deterministic). Without it a step's roll is made once and every
   * repeat plays the same mask, so a sparse `?0.2` step either always sounds
   * or never does. The first repeat is unchanged either way.
   */
  reroll?: boolean;
}

export interface ArpSpec {
  /** chord, e.g. ["D3","F3","A3"] or "Dm" */
  chord: string[] | string;
  mode?: "up" | "down" | "updown" | "random";
  octaves?: number;
  step?: number;
  gate?: number;
  /** total length in beats */
  length: number;
  v?: number;
}

/**
 * One phrase of one track, placed in a state or cue. A state or cue lists its
 * parts per track id; every part is timed from the start of its state or cue.
 */
export interface Part {
  /** bar offset from the start of the state or cue (default 0) */
  at?: number;
  /** repeat the part content this many times back to back */
  repeat?: number;
  /**
   * Loop length in beats for `repeat`/`fill`. Defaults to the content's own
   * length (the end of the last note, or the step count), which is short when
   * a phrase finishes on a rest.
   */
  length?: number;
  /** repeat to the end of the state or cue — the usual intent for an ostinato or a drum loop */
  fill?: boolean;
  notes?: NoteEvent[];
  seq?: SeqSpec;
  arp?: ArpSpec;
  /** transpose this part only, in semitones */
  transpose?: number;
  /** velocity scale for this part */
  velocity?: number;
  /**
   * Roll every chord in this part across its notes instead of striking them
   * together — a strummed guitar, a spread piano chord, a snare flam. A bare
   * number is the gap between strings in milliseconds, strummed down.
   */
  strum?: number | StrumSpec;
  /**
   * Backmask the part. Each repeat of it is rendered on its own and played
   * backwards within its own window, so releases become swells that rise into
   * where the notes started. The ring-out of the last notes, up to `tail`
   * seconds, becomes a swell *before* the window. Only the dry instrument is
   * reversed: inserts and reverb sends run forwards over it, as on a tape
   * played backwards through a live desk.
   */
  reverse?: boolean | { tail?: number };
  /**
   * Sing the part: one vowel per note onset, cycled, for a track with a
   * `formant` insert (its own or its instrument's). `"a o u e - i"` gives
   * successive notes those vowels; `-` keeps the previous one, which is a
   * melisma (several notes on one syllable). A chord is one onset. The cycle
   * runs on across repeats, so a seven-syllable text over a four-note phrase
   * never says the same thing twice, and a text as long as the phrase is a
   * refrain. A `vowel` automation lane on the track overrides it.
   */
  syllables?: string;
}

export interface StrumSpec {
  /** gap between successive notes of a chord, in milliseconds (default 16) */
  ms?: number;
  /**
   * `down` plays low to high, `up` high to low, and `alternate` strums down
   * on even grid positions and up on odd ones, the way a strumming hand moves.
   * For a kit or sampler "low to high" is the order the chord is written in.
   */
  dir?: "down" | "up" | "alternate";
  /** grid in beats that `alternate` counts on (default the seq step, else 0.5) */
  grid?: number;
  /** velocity scale on up-strokes, which catch fewer strings and less weight (default 0.85) */
  upVelocity?: number;
  /** random variation of each gap, 0..1 (default 0.25). Seeded. */
  humanize?: number;
}
