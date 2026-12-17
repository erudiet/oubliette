# Instrument patches and preset controls

Set `instrument` on a [track](theme-format.md#tracks). Start with a preset.
For custom sounds, choose a synth, a SoundFont program, an SFZ sample map or a kit of named lanes.
For processing after the instrument, see [Effects](theme-effects.md).

## Presets and controls

`"instrument": "preset:<name>"` plays a preset from `presets/`. Run
`oubliette presets` for the list (family, articulation, range, controls) and
`oubliette presets <name>` for one. Presets are designed to be used as they
are, tuned with their **controls**: named knobs from 0 to 1, each with a
description and a default.

```json
{ "id": "harp", "instrument": "preset:harp-hearth", "controls": { "ring": 0.8, "brightness": 0.3 } }
```

A control you leave out takes its default, so a track sounds the same whether
or not it lists the defaults. An unknown name is an error; a value outside
0…1 is clamped with a warning. The preset's `range` is where it sounds right:
validation warns on notes outside it.

Some presets carry a `registerGain`, a list of `[note, dB]` points applied to
each note at note-on, linear in semitones between points and held beyond the
ends. It evens out samples that are louder at one end of the range; you do
not need to set it yourself.

## Synth

A synth patch is subtractive: oscillators → filter → amp, with envelopes and LFOs.

```json
{
  "kind": "synth",
  "voices": 12,
  "gain": -4,
  "osc": [
    { "wave": "saw", "level": 0.5, "unison": 5, "spread": 16, "stereo": 0.75 },
    { "wave": "saw", "semis": -12, "level": 0.3 }
  ],
  "noise": { "level": 0.012, "color": "pink" },
  "filter": { "type": "lp", "cutoff": 900, "q": 0.18, "envAmount": 700, "keyTrack": 0.35, "slope": 24 },
  "ampEnv":    { "a": 0.85, "d": 1.2, "s": 0.72, "r": 1.9, "curve": 1.6 },
  "filterEnv": { "a": 1.4,  "d": 2.0, "s": 0.5,  "r": 1.8 },
  "pitchEnv":  { "amount": 7, "a": 0.001, "d": 0.06, "s": 0, "r": 0.02 },
  "lfo": [{ "rate": 4.6, "shape": "sine", "depth": 9, "target": "pitch", "delay": 1.1 }],
  "fx": [{ "type": "chorus", "rate": 0.35, "depth": 5, "mix": 0.4 }]
}
```

- `wave`: `saw` `square` `pulse` `tri` `sine` `metal`. Use `noise` for noise, not
  an osc. `metal` is six squares at the TR-808 cymbal ratios — the source for hats,
  rides and crashes; high-pass it hard.
- `unison`/`spread`/`stereo` stack detuned copies — this is what makes a choir
  sound like many voices rather than one.
- `filter.q` above ~0.9 self-oscillates. `envAmount` is in Hz added at full envelope.
- LFO `depth` units depend on `target`: pitch = cents, filter = Hz, amp/pan = 0…1, sync = semitones.
- `pitchEnv.amount` is in semitones — the difference between a sine and a kick drum.

Sound-design fields, all opt-in:

| field | what it does |
|---|---|
| `osc[].wave: "string"` | a plucked string (Karplus-Strong) instead of a waveform: picked at note-on, ringing down on its own. `osc[].string`: `{ decay, damp, pick }`: seconds to −60 dB (default 5), loop brightness 0…1 (0.25 palm-muted, 0.6 steel), picking position 0.02…0.5 (0.12 near the bridge, 0.5 hollow). Follows glide, `bend` and pitch lanes; every track is a different take. Through an `amp` it is a guitar. Ignores `fm`, `ring`, `sync`. |
| `osc[].supersaw` (0…1) | JP-8000 supersaw: seven saws at the measured detune offsets. 0.2–0.45 stab/lead, 0.7+ hoover. Overrides `unison`. |
| `osc[].phase` (0…1) | pins the start phase at note-on. Without it every voice starts at its own seeded phase, so attacks differ from note to note. `0` on a saw or a sine sub makes every note identical: the retriggered oscillator of a rolling trance bass. All unison and supersaw copies start together. |
| `osc[].fm` | phase modulation by a sine: `{ ratio, index, decay, floor, feedback }` or `fixed` Hz instead of `ratio`. 1.41/2.76/3.53 are metallic; a decaying `index` is a bell, clank or ride. |
| `osc[].ring` | ring modulation by a sine: `{ ratio, fixed, mix }`. A non-integer `ratio` (1.41) is the MS-20 clang that still follows the note; `mix` 0.3–0.5 keeps the pitch readable. |
| `lfo[].target: "width"` | PWM: moves the duty cycle of `pulse` oscillators by `depth` (0.1–0.3). The classic SH-101 / EBM bass movement. |
| `ampEnv.shape: "exp"` (any env) | true exponential decay/release; `d`/`r` become the time to about −43 dB. Use it on every drum and on a kick's `pitchEnv`: the default power curve holds high and then crashes. |
| `filter.drive` | saturating ladder-style filter: 1 subtle, 2–4 a growling acid line or bass. |
| `osc[].shepard` | Shepard–Risset glissando: `{ rate, octaves }`. Octave partials (default 8) glide together at `rate` semitones per second (default −1, falling) under a bell centred on the note, so the pitch falls forever and never arrives. Pitch lanes, LFOs and the pitch envelope move the bell. Ignores `unison`, `supersaw`, `fm`, `ring`. |
| `noise.color` | `white`, `pink`, `brown` (integrated: a roar with almost nothing above 1 kHz) or `crackle` (sparse seeded clicks and pops at `noise.density` per second, default 30). |
| `layers` | further synth patches every note plays, each with its own envelopes, filter and `fx`, summed before the parent's `fx`. A kick is body + click + sub; a bass is clean sub + driven mid. |
| `filter.model: "ladder"` | four-pole transistor ladder: rounder and heavier than the default `svf`, thins as `q` rises, self-oscillates at `q: 1`. `slope: 12` taps two poles; `drive` (default 0.5) saturates the loop. |
| `filter.velocity` | Hz added to the cutoff at velocity 1 — loud notes are brighter. |
| `osc[].sync` | hard sync: a number (the ratio, 2–5 classic) or `{ ratio, sweep, decay }` — `sweep` semitones above the ratio at note-on, falling over `decay`. `lfo[].target: "sync"` moves the ratio in semitones. Ignores `fm`, `ring`. |
| `analog` | `{ drift, slop, drive }`: `drift` cents of slow per-oscillator wander (2–8), `slop` 0…1 per-voice-card tuning/cutoff/envelope variance, `drive` a hot per-voice VCA (1–3). |
| `voicePan` (0…1) | pans each voice card to its own side, alternating, so chords spread note by note. Ignored on mono patches; pair with `widen` `monoBelow`. |

```json
{ "kind": "synth", "layers": [
  { "osc": [{ "wave": "sine" }], "pitchEnv": { "amount": 30, "d": 0.085, "shape": "exp" },
    "ampEnv": { "a": 0.0004, "d": 0.55, "s": 0, "shape": "exp" } },
  { "gain": -8, "noise": { "level": 1 }, "filter": { "type": "bp", "cutoff": 3800 },
    "ampEnv": { "a": 0.0002, "d": 0.014, "s": 0, "shape": "exp" } }
], "fx": [{ "type": "distort", "amount": 2.8, "oversample": 4 }] }
```

## SoundFont

SoundFont patches shell out to `fluidsynth` (optional; if it is missing the track
renders silent and you get a warning from both `validate` and the render):

```json
{ "kind": "soundfont", "sf2": "sf2/MuseScore_General.sf3", "program": 52, "bank": 0, "gain": -6 }
```

`program` is a General MIDI program number, 0-indexed. The `filter`, `ampEnv`,
`filterEnv`, `pitchEnv` and `lfo` fields do not apply — shape these with track
`fx` instead.

## SFZ

SFZ patches play a sample map. This is what most orchestral presets are:

```json
{ "kind": "sfz", "sfz": "sfz/VSCO-2-CE/ViolinEnsSusVib.sfz", "attack": 0.2, "release": 1.4, "gain": -3 }
```

`attack` and `release` override the map's `ampeg_attack` and `ampeg_release`.
The reader supports regions, groups, `<control>` `default_path`, `#include`,
`#define`, key and velocity ranges, `pitch_keycenter`, `tune`, `transpose`,
`volume`, `amp_velcurve`, round robins (`seq_length`/`seq_position`),
`lorand`/`hirand`, `trigger=release`, `loop_mode` (`one_shot`,
`loop_continuous`, `loop_sustain`), `group`/`off_by`, velocity and key
crossfades (`xfin_*`, `xfout_*`, `xf_velcurve`, `xf_keycurve`) and the
`ampeg_` envelope (`attack`, `hold`, `decay`, `sustain`, `release`). Samples
must be WAV; a FLAC map fails with a clear message (see docs/flac.md).

A `one_shot` region plays to the end of its sample and ignores note-off.
When the patch sets `release`, the sample is damped from note-on so that it
dies away over roughly that time: that is how a `ring` control shortens a
struck sample.

## `kit` — named drum lanes

A kit is a set of lanes addressed by name from a [step string](theme-parts.md#seq--step-strings), so a pattern reads
`"k . h k s . h ."` instead of a column of note numbers. Lanes render
independently and sum into one stem: a drum kit goes through one channel with
one compressor on it.

```json
{
  "kind": "kit",
  "voices": {
    "b": { "instrument": "preset:drum-war-mallet", "note": "C4", "controls": { "ring": 0.6 } },
    "s": { "instrument": "preset:snare-field", "note": "C4", "gain": -2 },
    "r": { "instrument": "preset:snare-roll", "note": "C4", "oneShot": false }
  }
}
```

- A lane's instrument is a synth or sfz patch, or a preset of either. Its
  `controls` set that preset's controls. A kit preset can also have its own
  controls that reach into the lanes (`voices.b.controls.ring`): those are
  applied first, then each lane's preset is resolved with them.
- `note` is the pitch the lane plays at. Track and part `transpose` deliberately
  do **not** move it — a lane name is an address, not a pitch.
- `choke` groups lanes that cannot sound at once. A new hit in the group cuts the
  ones still ringing.
- Lanes are **one-shot**: a hit rings for as long as its own envelope (synth) or
  sample (sfz) lasts and ignores the step's gate, the way a drum is struck. On
  an sfz lane the preset's `release` damps the sample, so a `ring` control
  shortens it. Set `oneShot: false` on a lane that should hold for the written
  note length and then release: a roll, a tonal lane.
