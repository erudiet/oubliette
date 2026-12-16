/** Insert effects and reverb busses. */

export type FxSpec =
  | { type: "delay"; time?: number; sync?: string; feedback?: number; mix?: number; pingpong?: boolean; damp?: number; lowcut?: number }
  | { type: "chorus"; rate?: number; depth?: number; mix?: number; voices?: number }
  | {
      /**
       * Bucket-brigade ensemble — the other half of every expensive analog
       * pad. `strings` is the Solina / ARP string ensemble: three delays swept
       * 120° apart by a slow and a fast LFO, so the copies thicken without the
       * pitch ever wobbling as a whole. `juno` is the Juno-60 chorus (I at
       * 0.5 Hz, II at 0.83 Hz): one triangle-swept delay per side, the right
       * inverted. `dimension` is the Roland SDD-320: subtle, cross-mixed and
       * mono-safe, for basses and leads that must stay centred.
       */
      type: "ensemble";
      mode?: "strings" | "juno" | "dimension";
      /** slow LFO rate in Hz (default strings 0.6, juno 0.513, dimension 0.3) */
      rate?: number;
      /** sweep depth in ms (default strings 2.4, juno 1.85, dimension 0.9) */
      depth?: number;
      /** strings only: depth of the fast ~6 Hz LFO as a share of `depth` (default 0.2) */
      shimmer?: number;
      /** low-pass on the wet path, Hz — the dark of a BBD (default 9000) */
      tone?: number;
      /** wet share, 0..1 (default strings 0.6, juno 0.5, dimension 0.5) */
      mix?: number;
    }
  | { type: "drive"; amount?: number; tone?: number; mix?: number }
  | { type: "bitcrush"; bits?: number; rate?: number; mix?: number }
  | {
      type: "eq"; lowShelf?: [number, number]; highShelf?: [number, number]; peak?: [number, number, number];
      /** high-pass, Hz, 24 dB/oct — clear the kick's room out of everything else */
      hp?: number;
      /** low-pass, Hz, 24 dB/oct */
      lp?: number;
      /** further bells: [hz, db, q] each */
      peaks?: [number, number, number][];
    }
  | {
      type: "tape"; drive?: number; wow?: number; flutter?: number; hiss?: number; rolloff?: number;
      /**
       * Surface noise of a worn record: clicks per second, each a short
       * band-limited pop at a random level (0 = none, 4-8 an old pressing,
       * 20+ a shellac 78). Seeded, and off by default.
       */
      crackle?: number;
      /** loudest crackle click in dBFS (default -30) */
      crackleLevel?: number;
    }
  | { type: "tremolo"; rate?: number; depth?: number; shape?: "sine" | "square" }
  | {
      /**
       * Trance gate: a tempo-synced step pattern. `x` open, `o` half, `.`
       * closed, `-` tie the previous open step through this one. Whitespace
       * is ignored. Aligned to the top of the piece at the theme tempo.
       */
      type: "gate";
      pattern?: string;
      /** step length as a sync value (default "1/16") */
      step?: string;
      /** fraction of each step the gate stays open (default 0.7) */
      length?: number;
      /** 0..1, how far a closed step drops (default 1 = silence) */
      depth?: number;
      /** seconds (default 0.002 / 0.018): keep them above a millisecond or it clicks */
      attack?: number;
      release?: number;
      mix?: number;
    }
  | {
      type: "widen"; amount?: number; monoBelow?: number;
      /**
       * Haas delay in ms (8–15 typical): the right side above `monoBelow`
       * (default 200 Hz) arrives this much later. Widens a mono source.
       */
      haas?: number;
    }
  | {
      /**
       * Feed-forward compressor. On a drum bus this is glue; on a bass it is
       * how the part stays at one level under a filter sweep.
       */
      type: "compressor";
      /** dB */
      threshold?: number;
      /** :1 (default 4) */
      ratio?: number;
      /** seconds */
      attack?: number;
      release?: number;
      /** soft knee width in dB */
      knee?: number;
      /** dB of make-up gain */
      makeup?: number;
      /** 0..1 parallel blend (1 = fully compressed) */
      mix?: number;
      /** detect on a windowed RMS rather than the peak */
      rms?: boolean;
      /** high-pass the detector, Hz — stops the kick pumping the whole bus */
      sidechainHp?: number;
    }
  | {
      /** Distortion with more teeth than `drive`: for reese bass and hard kicks. */
      type: "distort";
      amount?: number;
      /** waveshaper flavour */
      mode?: "tanh" | "fold" | "clip" | "rectify";
      /** lowpass after the shaper, Hz — tames the fizz without losing the grind */
      tone?: number;
      mix?: number;
      /** run the shaper at 2x or 4x the sample rate so it does not alias */
      oversample?: 1 | 2 | 4;
    }
  | {
      /**
       * A high-gain amplifier and its speaker cabinet: a tightening high-pass,
       * three cascaded asymmetric gain stages run at 4x, a tone stack, and a
       * cabinet's resonance, presence peak and steep top roll-off. `distort`
       * is one waveshaper; this is the whole rig, and the cabinet is what
       * makes a saw through 40 dB of gain a wall instead of a buzz. The
       * output level is set by the amp, not by what went in.
       */
      type: "amp";
      /** preamp gain in dB, spread over the three stages (default 30; 12 crunch, 45 a wall) */
      gain?: number;
      /** high-pass before the first stage, Hz: higher is tighter, lower is doomier (default 80) */
      tight?: number;
      /** tone stack, dB: low shelf at 120 Hz, peak at 650 Hz, high shelf at 3 kHz (default 0 each) */
      bass?: number;
      mid?: number;
      treble?: number;
      /** dB at 3.6 kHz after the cabinet (default 0) */
      presence?: number;
      /** speaker model (default "4x12"); `2x15` is a bass stack, `radio` a small torn speaker, `none` the bare preamp */
      cab?: "4x12" | "2x15" | "radio" | "none";
      /** 0..1 supply sag: loud input pulls the gain down and it blooms back over ~150 ms (default 0) */
      sag?: number;
      /** 0..1 stage asymmetry, the even harmonics (default 0.3) */
      bias?: number;
      /** output trim, dB (default 0) */
      level?: number;
      mix?: number;
    }
  | {
      /**
       * Phaser: a chain of all-pass stages swept by a slow sine, summed with
       * the dry signal so notches travel through the spectrum. Before an
       * `amp` or `distort` the notches change which harmonics the shaper
       * makes, which moves far more than a phaser after it.
       */
      type: "phaser";
      /** sweep rate in Hz (default 0.3), or `sync` for a sweep per note value */
      rate?: number;
      sync?: string;
      /** all-pass stages, 2..12 (default 6); each pair is one notch */
      stages?: number;
      /** sweep range, Hz (default 180 to 2400) */
      min?: number;
      max?: number;
      /** 0..0.95 resonance (default 0.4) */
      feedback?: number;
      /** 0..1 of a cycle between the left and right sweeps (default 0) */
      stereo?: number;
      /** 0..1 notch depth: 1 is equal dry and swept, the deepest (default 1) */
      mix?: number;
    }
  | {
      /**
       * Flanger: one short delay swept by a slow sine and fed back into
       * itself, so a comb of notches an octave apart climbs and falls through
       * the spectrum: the jet. Slower and deeper than a phaser, and it has a
       * pitch of its own at high `feedback`. Before an `amp` it turns a held
       * chord over; after one it is the 1970s swoosh on a wall.
       */
      type: "flanger";
      /** sweep rate in Hz (default 0.15), or `sync` for a sweep per note value */
      rate?: number;
      sync?: string;
      /** shortest delay, ms (default 0.4): where the top of the sweep sits */
      delay?: number;
      /** sweep width, ms (default 5) */
      depth?: number;
      /** -0.95..0.95 (default 0.6); negative is the hollow, odd-harmonic comb */
      feedback?: number;
      /** 0..1 of a cycle between the left and right sweeps (default 0) */
      stereo?: number;
      /** 0..1: 1 is equal dry and delayed, the deepest comb (default 1) */
      mix?: number;
    }
  | {
      /**
       * Frequency shifter (Bode / single-sideband): every partial moves by
       * the same number of **Hz**, not the same interval, so a harmonic
       * sound stops being harmonic. 1–5 Hz is a slow beating sourness, 10–60
       * a hymn turning to bells and scrap, hundreds a ring-mod clang without
       * the lower sideband. A `shift` automation lane moves it: the
       * corruption as a knob. With `feedback` each pass through the `time`
       * delay is shifted again, a spiral that climbs or falls forever.
       */
      type: "freqShift";
      /** shift in Hz, negative down (default -12); a `shift` lane replaces it */
      hz?: number;
      /** 0..0.9 of the shifted signal fed back through the `time` delay (default 0) */
      feedback?: number;
      /** feedback delay in seconds (default 0.045) */
      time?: number;
      /** 0..1 of a carrier cycle between left and right (default 0): the beating crosses the field */
      stereo?: number;
      /** 0 dry .. 1 only shifted (default 1). Half and half beats at the shift rate */
      mix?: number;
    }
  | {
      /**
       * Rotary speaker (a Leslie cabinet): the signal is split at 800 Hz, the
       * top goes to a spinning horn and the bottom to a spinning drum, and two
       * microphones hear each come round: Doppler vibrato, tremolo and a
       * moving image, at different rates for the two rotors. `slow` is the
       * chorale, `fast` the tremolo, and the change between them is the
       * instrument: the horn takes under a second to spin up and the drum
       * four. A `rotor` automation lane (0 slow .. 1 fast) throws the switch.
       */
      type: "rotary";
      /** `slow` (default), `fast`, `stop`, or 0..1 between slow and fast */
      speed?: "slow" | "fast" | "stop" | number;
      /** 0..1 Doppler and tremolo depth (default 0.7) */
      depth?: number;
      /** 0..4 tube preamp ahead of the rotors (default 0, clean) */
      drive?: number;
      /** 0..1 angle between the two microphones (default 0.8) */
      width?: number;
      /** 0..1 (default 1) */
      mix?: number;
    }
  | {
      /** Resonant filter as an insert, for whole-stem sweeps driven by automation. */
      type: "filter";
      kind?: "lp" | "hp" | "bp";
      cutoff?: number;
      q?: number;
      /** 12 or 24 dB/oct */
      slope?: 12 | 24;
    }
  | {
      /**
       * Reverses the buffer, runs a reverb, and reverses it back — the swell
       * that runs into a drop. Sounds nothing like a plain reverb.
       */
      type: "reverseReverb";
      size?: number;
      mix?: number;
      damp?: number;
    }
  | {
      /**
       * Gated reverb, the 1980s snare: a dense room keyed open by the dry hit,
       * held for `hold` seconds and then shut. The tail stops dead instead of
       * decaying, which is what makes it sound big without washing the groove.
       */
      type: "gatedReverb";
      size?: number;
      damp?: number;
      /** seconds the gate stays open after the key falls below threshold (default 0.22) */
      hold?: number;
      /** seconds for the gate to close (default 0.012) */
      release?: number;
      /** key threshold in dBFS on the dry signal (default -30) */
      threshold?: number;
      /** wet level, 0..1+ (default 0.6) */
      mix?: number;
      /** low cut into the reverb, Hz (default 250) */
      lowcut?: number;
    }
  | ({
      /**
       * A reverb as an insert, on one track only. Not the shared bus: this is
       * for sound design — the rumble behind a techno kick is a 100% wet
       * reverb (`dry: 0`) followed by distortion and a low-pass.
       */
      type: "reverb";
      /** wet level (default 0.5) */
      mix?: number;
      /** dry level (default 1); 0 keeps only the tail */
      dry?: number;
    } & ReverbSpec)
  | {
      /**
       * Transient shaper: level-independent, so it works the same on a quiet
       * kit as a loud one. Positive `attack` sharpens the front of every hit,
       * negative `sustain` shortens the ring — punch without a compressor.
       */
      type: "transient";
      /** dB of gain on the attack portion, -12..12 */
      attack?: number;
      /** dB of gain on the sustain/tail portion, -12..12 */
      sustain?: number;
    }
  | {
      /**
       * Soft clipper. Shaves peaks that are too short to hear as distortion,
       * which is how a club master gets loud: the limiter behind it then has
       * far less work to do and stops pumping. Oversampled by default.
       */
      type: "clipper";
      /** input gain in dB before the clip (default 0) */
      drive?: number;
      /** output ceiling in dBFS (default -0.3) */
      ceiling?: number;
      /** 0 = hard clip, 1 = very soft knee (default 0.5) */
      knee?: number;
      /** default 4 */
      oversample?: 1 | 2 | 4;
      mix?: number;
    }
  | {
      /**
       * Three-band upward-and-downward compressor — the "OTT" sound of modern
       * electronic production. Loud detail gets pushed down, quiet detail gets
       * dragged up, per band: hats sizzle, stabs get dense, tails come forward.
       * Use `depth` 0.2–0.5; at 1 everything is equally loud.
       */
      type: "ott";
      /** 0..1 amount (default 0.4) */
      depth?: number;
      /** crossover frequencies, Hz (default [120, 2500]) */
      bands?: [number, number];
      /** downward threshold, dBFS (default -24) */
      threshold?: number;
      /** upward threshold, dBFS (default -42) */
      upThreshold?: number;
      /** downward ratio (default 4) */
      ratio?: number;
      /** maximum upward gain, dB (default 12) */
      maxUp?: number;
      /** band output trims, dB: [low, mid, high] */
      gains?: [number, number, number];
      /** detector times, seconds */
      attack?: number;
      release?: number;
      mix?: number;
    }
  | {
      /**
       * Formant filter: four band-passes at the formants of a sung vowel,
       * morphing along u–o–a–e–i (round the vowel triangle, so every glide is
       * one a mouth can make). Put a buzzy source through it and it talks —
       * the barked chant, the "yoi" bass, a drone with a throat. A `vowel`
       * automation lane (0..4) overrides `vowel` and `pattern`.
       */
      type: "formant";
      /** "u" "o" "a" "e" "i", or a position 0..4 along that axis (default "a" = 2) */
      vowel?: string | number;
      /**
       * Vowel sequence, one letter per step, on the theme's beat grid: "aoau",
       * "a-o-". `-` holds the previous vowel. Whitespace is ignored.
       */
      pattern?: string;
      /** pattern step as a sync value (default "1/4") */
      step?: string;
      /** seconds to glide between vowels (default 0.03) */
      glide?: number;
      /** formant frequency scale: 0.8 a bigger, darker throat; 1.2 smaller (default 1) */
      shift?: number;
      /** bandwidth scale: <1 whistly and vocal, >2 a soft wah (default 1.5) */
      bandwidth?: number;
      /** make-up gain in dB (default 15.5, which keeps a saw at about its dry level) */
      gain?: number;
      mix?: number;
    }
  | {
      /**
       * Delay-line pitch shifter: two crossfaded taps sweeping through a short
       * window. `semis: -12` under a chant is the sub-octave double; with
       * `feedback` each repeat is shifted again, so the wet signal spirals
       * down (or up) interval by interval and fades through `damp`.
       */
      type: "pitchShift";
      /** shift in semitones, -24..24 (default -12) */
      semis?: number;
      /** grain window in ms: 30 tight and grainy, 120 smooth and smeared (default 70) */
      window?: number;
      /** wet signal fed back into the shifter, 0..0.9 — the spiral (default 0) */
      feedback?: number;
      /** low-pass on the wet path, Hz, so each pass darkens (default 6000) */
      damp?: number;
      mix?: number;
    }
  | {
      /**
       * Tuned resonator: a bank of feedback combs, one per note, that rings
       * at those pitches whatever goes in. Noise becomes a bowed metal chord,
       * a kit becomes a tuned, haunted room. Output is normalised so a
       * broadband source keeps about its level.
       */
      type: "resonator";
      /** pitches to ring at: note names ("E2", "Bb2") or MIDI numbers */
      notes: (string | number)[];
      /** ring time in seconds to -60 dB (default 1.5) */
      decay?: number;
      /** low-pass inside each comb's loop, Hz — lower is duller wood, higher is glass (default 5000) */
      damp?: number;
      /** 0..1: alternate combs between the channels and detune each side a little (default 0.5) */
      width?: number;
      /**
       * 0..1: saturate each comb's loop and raise its gain towards unity. Up
       * to 0.9 the ring gets longer, denser and more compressed; past 0.9 a
       * comb, once excited, sustains itself as a feedback howl held at a
       * ceiling by the saturator, until the drive comes back down.
       * A `drive` automation lane drives it (default 0, the clean comb).
       */
      drive?: number;
      /**
       * Cents each comb wanders, slowly and independently, on a seeded random
       * walk. 3-8 is a howl that will not sit still; 20+ is seasick (default 0).
       */
      drift?: number;
      /** output trim, dB (default 0) */
      gain?: number;
      mix?: number;
    }
  | {
      /**
       * Subharmonic generator: follows the input's pitch by its zero
       * crossings and synthesises a tone one octave (`divide: 2`) or a
       * twelfth (`divide: 3`) below it, at the input's own level. It is the
       * period-doubling of a throat singer's kargyraa and of a death growl:
       * put it before a `formant` and a moaning voice gains a second, lower
       * throat. Wants a clear, mostly monophonic source; on a chord it
       * follows whatever is loudest and stutters.
       */
      type: "subharmonic";
      /** 2 an octave down, 3 an octave and a fifth down (default 2) */
      divide?: 2 | 3;
      /** `square` growls, `sine` is a clean sub (default "square") */
      shape?: "square" | "sine";
      /** low-pass on the pitch detector, Hz: just above the source's highest fundamental (default 900) */
      track?: number;
      /** 0..1 seeded jitter of each subharmonic period and its level — the rasp (default 0) */
      rough?: number;
      /** low-pass on the generated tone, Hz (default 2500) */
      tone?: number;
      /** trim on the generated tone, dB (default 0) */
      gain?: number;
      /** 0..1 crossfade from the source to the subharmonic; 0.5 sums the two at half level (default 0.5) */
      mix?: number;
    };

export interface ReverbSpec {
  /** 0..1 — maps to tail length; 0.85 is a big hall */
  size?: number;
  /** 0..1 high frequency absorption */
  damp?: number;
  /** 0..1 stereo width */
  width?: number;
  /** pre-delay in ms */
  predelay?: number;
  /** low cut on the reverb input, Hz */
  lowcut?: number;
  /**
   * `fdn` is an eight-line feedback delay network: denser and smoother than
   * the default freeverb, without its metallic ring on sustained sounds. Its
   * tail is set with `decay` as a real RT60.
   */
  algo?: "freeverb" | "fdn";
  /** fdn: RT60 in seconds (default 0.3 + 5·size²) */
  decay?: number;
  /** fdn: slow delay modulation that blurs the tail, 0..1 (default 0.3) */
  mod?: number;
  /**
   * fdn: pitch-shift the tail by this many semitones on every pass through
   * the network, -12..12. Each recirculation lands another interval away, so
   * with `shift: -12` a chord's tail falls octave by octave into the floor —
   * the inverse of a shimmer reverb. `shiftMix` sets how much of each pass
   * is shifted (default 0, off).
   */
  shift?: number;
  /** 0..0.9: share of the tail fed back through the shifter (default 0.6 when `shift` is set) */
  shiftMix?: number;
}
