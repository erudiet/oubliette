# Insert effects

Available in `patch.fx` and `track.fx`. A theme has no master chain: the
game sums the stems, so each stem must already be finished.
For shared space use [reverb busses](theme-automation.md#reverb-busses).
For parameters that change over time use [automation](theme-automation.md).

## Parameters by effect


| type | key parameters |
|---|---|
| `delay` | `sync` (`"3/16"`, `"1/8."`, `"1/4t"`) or `time`, `feedback`, `mix`, `pingpong`, `damp`, `lowcut` |
| `chorus` | `rate`, `depth` (ms), `mix`, `voices` |
| `ensemble` | BBD ensemble: `mode` `strings` (Solina, three-phase, default) / `juno` (Juno-60; `rate` 0.513 = I, 0.863 = II) / `dimension` (SDD-320, mono-safe), `rate`, `depth` (ms), `shimmer` (strings fast-LFO share, default 0.08; above about 0.12 a held note audibly wobbles), `tone` (wet low-pass Hz), `mix`. Unity level. |
| `drive` | `amount`, `tone` (Hz), `mix` |
| `bitcrush` | `bits`, `rate`, `mix` |
| `eq` | `lowShelf: [hz, db]`, `highShelf: [hz, db]`, `peak: [hz, db, q]`, `peaks: [[hz, db, q], …]`, `hp`, `lp` (Hz, 24 dB/oct) |
| `tape` | `drive`, `wow` (slow, 0.4–1.3 Hz) and `flutter` (6–11 Hz) as peak tape-speed deviation: 0.001 is ±1.7 cents, 0.003 a worn cassette, above 0.006 broken. `hiss`, `rolloff`, `crackle` (record clicks per second), `crackleLevel` (dBFS, default −30) |
| `tremolo` | `rate`, `depth`, `shape` |
| `gate` | trance gate: `pattern` (`x` open, `o` half, `.` closed, `-` tie), `step` (sync, default `"1/16"`), `length` (0…1 of the step), `depth`, `attack`, `release`, `mix` |
| `widen` | `amount`, `monoBelow` (Hz), `haas` (ms) |
| `compressor` | `threshold`, `ratio`, `attack`, `release`, `knee`, `makeup`, `mix`, `rms`, `sidechainHp` |
| `distort` | `amount`, `mode` (`tanh` \| `fold` \| `clip` \| `rectify`), `tone`, `mix`, `oversample` (1 \| 2 \| 4) |
| `amp` | amplifier and cabinet: `gain` (dB of preamp, default 30), `tight` (Hz high-pass before the stages), `bass` / `mid` / `treble` / `presence` (dB), `cab` (`4x12` \| `2x15` \| `radio` \| `none`), `sag` (0…1), `bias` (0…1 asymmetry), `level` (dB), `mix` |
| `phaser` | `rate` (Hz) or `sync`, `stages` (2–12, default 6), `min` / `max` (sweep range, Hz), `feedback` (0…0.95), `stereo` (0…1 of a cycle between L and R), `mix` (1 is the deepest notch) |
| `flanger` | `rate` (Hz) or `sync`, `delay` (shortest delay, ms, default 0.4), `depth` (sweep width, ms, default 5), `feedback` (−0.95…0.95; negative is hollow), `stereo` (0…1 of a cycle between L and R), `mix` |
| `freqShift` | `hz` (shift in Hz, negative down), `feedback` (0…0.9) through a `time` (s) delay, `stereo`, `mix` (default 1). A `shift` lane replaces `hz` |
| `rotary` | rotary speaker: `speed` (`slow` \| `fast` \| `stop`, or 0…1), `depth`, `drive` (0…4 tube preamp), `width` (microphone angle), `mix`. A `rotor` lane (0 slow … 1 fast) is the speed switch |
| `filter` | `kind` (`lp` \| `hp` \| `bp`), `cutoff`, `q`, `slope` |
| `reverseReverb` | `size`, `damp`, `mix` |
| `gatedReverb` | `size`, `damp`, `hold` (s), `release` (s), `threshold` (dBFS key), `mix`, `lowcut` |
| `reverb` | an insert reverb: `mix` (wet), `dry`, plus every reverb-bus field (`algo`, `size`, `decay`, `damp`, `predelay`, `lowcut`, `mod`) |
| `transient` | `attack` (dB), `sustain` (dB) — level-independent punch or tightening |
| `clipper` | `drive` (dB in), `ceiling` (dBFS), `knee` (0 hard … 1 soft), `oversample` (default 4), `mix` |
| `ott` | three-band upward/downward compression: `depth` (0…1), `bands`, `threshold`, `upThreshold`, `ratio`, `maxUp`, `gains`, `attack`, `release`, `mix` |
| `formant` | vowel filter: `vowel` (`u` `o` `a` `e` `i`, or 0…4 along that axis), `pattern` (`"aoae"`, `-` holds) stepped at `step` (sync, default `"1/4"`), `glide` (s), `shift` (throat size, 0.8 darker), `bandwidth` (default 1.5), `gain`, `mix`. A part's `syllables` moves it note by note |
| `pitchShift` | `semis` (−24…24, default −12), `window` (ms, default 70), `feedback` (0…0.9), `damp` (Hz on the wet path), `mix` (default 0.5) |
| `resonator` | tuned comb bank: `notes` (e.g. `["F2", "B2"]`), `decay` (s to −60 dB, default 1.5), `damp` (Hz inside each loop), `width` (0…1), `drive` (0…1, the howl), `drift` (cents of seeded wander), `gain`, `mix` (default 1) |
| `subharmonic` | undertone generator: `divide` (2 an octave down, 3 a twelfth), `shape` (`square` growl \| `sine`), `track` (Hz, detector low-pass), `rough` (0…1 seeded period jitter), `tone` (Hz), `gain`, `mix` (default 0.5) |

## Rumble, width and distortion

`reverb` as an insert is for sound design, not space: the techno **rumble** is a
kick through `{ "type": "reverb", "algo": "fdn", "decay": 3, "mix": 1, "dry": 0 }`,
then `distort` and `eq` `lp: 150`, on its own track ducked against the kick.

`widen`'s `haas` delays the right
channel's content above `monoBelow` by a few milliseconds, which widens a mono
source (a clap, an open hat) that M/S scaling cannot.

`distort`'s `oversample`
runs the shaper at 2x or 4x so a hard-driven kick does not alias.

## Vowels and pitch shifting

`formant` makes a buzzy source talk: four band-passes at the formants of a
sung vowel, on an axis that runs round the vowel triangle — 0 u, 1 o, 2 a,
3 e, 4 i — so a glide from 0 to 2 is "oo-oh-ah", never "oo-ee-ah". Put a saw
or pulse through it for a chant, a "yoi" bass or a drone with a throat. Keep
the source's oscillators in tune with each other: a narrow formant isolates one
or two harmonics, and a 9-cent detune beating on them becomes a 10 dB tremolo. A `pattern` steps vowels on the score grid, aligned to the top
of the piece like `gate`; a part's `syllables` gives each note its own
vowel instead; a `vowel` automation lane overrides all of them.

`pitchShift` is a delay-line shifter: grainy at a 30 ms `window`, smeared at
120. At `semis: -12` and `mix` 0.3–0.45 under a chant or drone it is the
sub-octave double, the demonic second voice; put an `eq` `hp` after it so the
shifted copy stays out of the sub. With `feedback` the wet signal re-enters
the shifter, so each pass moves another `semis`: `-1` with `feedback` 0.85 and
a 140 ms window slides every held note chromatically down into the dark over
two or three seconds, and `damp` darkens each pass.

## Tuned resonance and feedback

`resonator` rings at fixed pitches whatever goes into it, at about the level
it went in. Pink noise through it is a bowed metal
chord; a hand-drum loop through it at `mix` 0.4 becomes tuned and haunted.
The notes are absolute, so tune them to the key: root and fifth are a drone,
root and tritone or root, ♭2 and fifth are the dissonant ones. Two to four
notes is plenty.

`drive` saturates each comb's loop and raises its gain towards unity. Up to
0.9 the ring lengthens and thickens. Past 0.9 a comb sustains itself once
excited, a feedback howl held at a ceiling, and keeps howling until the drive
comes down. 1 is the loudest, most saturated howl. Drive it with a `drive` automation lane (0…1): up into
the howl, back to 0 to let it die. `drift` (3–8 cents) walks each comb's
tuning on its own seeded path, so the howl will not sit still. A drift
never repeats, so in a looping state it may tick at the seam: validation
warns, and `drift: 0` loops cleanly.

## Amplification, phaser and flanger

`amp` is a whole rig where `distort` is one waveshaper: a tightening
high-pass, three cascaded asymmetric gain stages at 4x oversampling, a tone
stack and a speaker cabinet. The cabinet is most of it. `4x12` is a guitar
stack (thump at 110 Hz, nothing above 4.7 kHz), `2x15` a bass stack, `radio`
a small torn speaker for a megaphone voice. `gain` 12 is crunch, 30 heavy,
40–45 a wall; `tight` 70 is loose and doomy, 150 tight. `sag` pulls the gain
down under loud input and lets it bloom back over 150 ms. The output level is
set by the amp, not by what went in, so set the track gain again after adding
one. Chords through it intermodulate: fifths and octaves growl, thirds turn to
mud.

`phaser` sweeps a chain of all-pass stages with a slow sine and sums it with
the dry signal, so notches travel through the spectrum. After a distortion it
is the familiar swirl. *Before* an `amp` or `distort` it changes which
harmonics the shaper makes, and a held note turns over instead of standing
still. The sweep is locked to the state's timeline and, in a looping state,
rounded to a whole number of cycles per loop so the loop closes.

`flanger` is one short delay, swept and fed back: a comb of evenly spaced
notches where a phaser has a few. It is slower and more obvious, and at
`feedback` 0.7 it rings at the delay's own pitch. Like the phaser it is
locked to the timeline, and before an `amp` it decides which harmonics the
amp makes. One sweep per 20–30 seconds
(`rate` 0.03–0.05) is a jet passing; 0.3 is a wobble.

## Frequency shifting and rotary speakers

`freqShift` is a single-sideband frequency shifter. A pitch shifter
multiplies every partial; this adds the same number of Hz to each, so the
harmonics of a note are no longer multiples of anything. A few Hz is a slow
sourness in a held chord, 10–30 Hz turns an organ or choir into bells and
scrap while the progression is still there, hundreds is a clang. Automate it
with a `shift` lane (Hz) on the track: from 0, where it is transparent, down
as the piece goes wrong, and back. `feedback` sends the shifted signal round
again through a `time` delay, each pass shifted once more: with `hz: -4`,
`feedback: 0.7`, `time: 0.11` and `mix` 0.4 every note leaves a trail that
sinks. Low notes suffer most: 20 Hz is nothing
to a 2 kHz partial and a tritone to a 65 Hz one, so high-pass or keep it off
the bass.

`rotary` is a Leslie cabinet: the signal splits at 800 Hz into a horn and a
drum that spin at different speeds past two microphones, which gives
vibrato, tremolo and movement at once. `slow` (under 1 Hz) is the chorale
and `fast` (about 7 Hz) the tremolo. The gesture is the change: with a
`rotor` lane stepped from 0 to 1 the horn is at speed in under a second and
the drum takes four, and they come back down as unevenly. `drive` is the
cabinet's tube preamp. It sums to mono before the rotors, so put it before
any widening.

## Subharmonics

`subharmonic` follows a source's pitch by its zero crossings and adds a tone
`divide` times lower, phase-locked and at the source's level: the
period-doubling of kargyraa and of a death growl. Put it before a `formant`
on a mono voice such as an inline saw lead with `rough` 0.3–0.6 for a
rasp. Set `track` just above the source's highest fundamental. On a chord it
follows whatever is loudest and stutters, so use it on a single line. After
50 ms without a crossing it fades out rather than drone on.

## Gated reverb, delay and dynamics

`gatedReverb` is the one reverb that belongs on a track or a kit lane rather
than a bus: a dense room keyed open by the dry hit and shut `hold` seconds later.
Put it in a snare or clap lane's patch `fx` for the 1980s gated snare.

A delay's `damp` low-passes the feedback loop and `lowcut` high-passes it, so
each repeat loses top and bottom — the dub echo that thins out as it recedes.
`widen`'s `monoBelow` removes the side channel under that frequency: a wide pad
keeps its width above 200 Hz and sums to mono below it.

`compressor`'s `sidechainHp` high-passes the *detector* only, so a drum bus keeps
its glue without the kick modulating the hats. For ducking one track against
another, use [`track.duck`](theme-automation.md#ducking).

## Loop closure

A looping state is rendered as several
identical passes and the last one is kept, so reverb, delay and release tails
from the end of the loop are already ringing at its start. Free-running
modulation (chorus, ensemble, tremolo, phaser, flanger, rotary, tape wow and
flutter, the FDN reverb's own modulation) is rounded to a whole number of
cycles per loop, which moves a rate by at most half a cycle per loop length.
A frequency shifter on a `shift` lane is trimmed the same way, by a constant
of at most half a cycle per loop. Two things cannot be rounded: a resonator's `drift` and a `rotor` lane in a
looping state; validation warns about both, and `oubliette audit` measures
every stem's seam.
