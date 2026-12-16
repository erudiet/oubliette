# Theme format

A **theme** is one place or faction of a game (a crypt, a war camp, a
tavern) in several moods. It is one JSON file, `themes/<name>.theme.json`,
and it is the whole source of truth: the band of instruments, what each plays
in every state, the halls, the transitions between states and the director's
timing. Render it on any machine and you get the same bytes.

A **pack** is a sellable set of themes: `packs/<name>.pack.json`. Export
turns a pack into the folder a game ships (see `docs/pack-format.md`).

Read `adaptive-music` for how to compose a theme and `fantasy` for what the
states sound like. This document is the reference for the file.

## Top level

```json
{
  "name": "crypt",
  "title": "The Sunken Crypt",
  "seed": 7,
  "bpm": 96,
  "timeSignature": [4, 4],
  "key": "D",
  "mode": "dorian",
  "phraseBars": 4,
  "tail": 4,
  "reverb": { "algo": "fdn", "decay": 3.2, "size": 0.8, "lowcut": 200 },
  "tracks": [...],
  "layers": {...},
  "states": {...},
  "cues": {...},
  "transitions": [...],
  "director": {...}
}
```

- `name` — lowercase letters, digits, `-` and `_`. It names folders in the
  exported pack.
- `seed` — everything random (unison detune, noise, humanise, round robins)
  derives from it. Pin it.
- `bpm`, `timeSignature`, `key`, `phraseBars`, `tuning` and the reverbs are
  fixed for the whole theme. Every state shares them, so any state can follow
  any other on a bar or phrase line.
- `bpm` counts quarter notes, and every beat in a theme (`t`, `d`, `step`,
  `length`, sync values, automation `at`, fade lengths) is a quarter note.
  `timeSignature` only sets how many quarters a bar holds: `[3, 4]` is three,
  `[6, 8]` three grouped 3+3 eighths. A 6/8 jig at dotted-quarter 112 is
  `"bpm": 168`.
- Prefer a tempo at which a beat is a whole number of samples at 48 kHz (bpm
  dividing 2 880 000: 60, 64, 72, 75, 80, 90, 96, 100, 120, 128, 150, 160…).
  Validation warns otherwise and suggests the nearest ones.
- `key` is the tonic every state shares. `mode` is documentation.
- `phraseBars` — bars per phrase (default 4). Every state is a whole number
  of phrases.
- `tail` — seconds kept after a one-shot and after a loop's exit, so the
  reverb and long releases ring out (default 4; a big hall needs 6–8). Trailing
  silence is trimmed.

## Tracks

```json
{
  "id": "harp",
  "instrument": "preset:harp-hearth",
  "controls": { "ring": 0.7 },
  "gain": -6,
  "pan": -0.2,
  "reverbSend": -10,
  "fx": [...]
}
```

- `instrument` — `"preset:<name>"` or an inline patch object.
- `controls` — the preset's knobs, 0…1 by name (see *Presets and controls*).
- `gain` in dB, `pan` −1…+1, `reverbSend` in dB to `reverb`, `sends` in dB to
  named busses, `transpose` in semitones, `tuning` to override the theme's.
- A track plays in any state or cue that gives it parts, with the same
  instrument and mix everywhere. A track that should sound different in
  combat is a second track.

## Layers

```json
"layers": {
  "bed":    { "tracks": ["pad", "drone"] },
  "melody": { "tracks": ["harp"] },
  "drums":  { "tracks": ["drums", "boom"] }
}
```

A layer is a group of tracks rendered to one stem per state. The game fades
layers in and out by intensity. A track belongs to at most one layer, and
every track that plays in a state must be in one. Tracks that play only in
cues need none.

## States

```json
"states": {
  "explore": {
    "bars": 8,
    "parts": { "pad": [...], "harp": [...] },
    "layers": { "melody": { "intensity": [0.3, 1], "fadeIn": 4, "fadeOut": 4 } },
    "director": { "priority": 0 }
  },
  "combat": { "bars": 8, "parts": {...}, "layers": { "drums": { "intensity": [0.5, 1] } },
              "director": { "priority": 2, "minBars": 8, "linger": 10, "enterDelay": 0.3 } },
  "victory": { "bars": 4, "loop": false, "next": "*", "parts": {...}, "director": { "priority": 3 } }
}
```

- `bars` — a whole number of phrases.
- `loop` — default true. `false` makes a one-shot (victory, defeat) that hands
  over when its body ends: to the state the game asked for meanwhile, else to
  `next` (`"*"`: whatever the game wants, else the start state).
- `parts` — what each track plays, by track id, timed from the state's first
  beat (see *Parts*).
- `automation` — parameter lanes by track id (see *Automation*).
- `layers` — per layer: `intensity` `[low, high]` where it is heard (default
  `[0, 1]`, always on), `fadeIn`/`fadeOut` in beats (default 2). A layer
  with parts in the state and no entry is always on. See *Layer switches*.
- `loudness` — LU relative to the pack target, for a state meant to sit
  lower (default 0). Every state is otherwise brought to the same loudness at
  full intensity.
- `director` — when the music acts on the game's requests: `priority`,
  `minBars`, `linger` (seconds), `fallTo`, `enterDelay` (seconds). The
  rules are in `docs/director.md`; read it before setting these.

A loop's last bar flows into its first: notes, reverb and release tails that
cross the loop point are heard at the top of the loop, as they would be in a
real repeat. Write the loop as music that repeats, not as a clip.

### Layer switches

By default a layer fades the moment smoothed intensity crosses its range,
wherever the music is. To make an intensity change sound arranged, give the
layer a boundary to wait for and, if it should be announced, a cue:

```json
"layers": {
  "drums": { "intensity": [0.5, 1], "at": "bar", "fadeIn": 0, "fadeOut": 4, "enterCue": "fill" },
  "brass": { "intensity": [0.75, 1], "at": "phrase", "fadeIn": 2, "exitCue": "fall-off" }
}
```

- `at` — `now` (default), `beat`, `bar` or `phrase`: the boundary of the
  state's grid the switch waits for. The fade starts on that boundary, so
  `fadeIn: 0` with `at: "bar"` puts the layer in hard on a downbeat.
- `enterCue` / `exitCue` — a **stinger** played as the layer switches on
  (off), placed so that its `landing` falls on the boundary, as a
  transition's stinger is. A pickup fill that lands on the bar where the
  drums come in is the typical enter cue. The director takes the first
  boundary the cue can still reach, so a cue with a long pickup can push the
  switch one boundary later. A cue still cooling down is skipped and the
  switch goes ahead on the nearest boundary without it. Set the cue's
  `cooldown` to 0 for one that should play on every switch.
- A planned switch is dropped if intensity crosses back (past `hysteresis`)
  before its cue starts, or before its boundary when there is no cue. A
  state transition drops the switches still waiting; the next state's layers
  start as intensity has them, without enter cues.
- `validate` rejects an unknown `at` and a cue that is missing or is a
  bridge. It warns about `fadeIn: 0` with `at: "now"` on a layer that starts
  off, because that layer cuts in mid-bar.
- `audit` plays a `ladder-<state>` scenario for each looping state with more
  than one layer and prints each switch: when it was decided, its boundary,
  its cue. Listen to `scenario-ladder-<state>.wav`.

`docs/director.md` (rule 9) has the exact timing.

## Cues

```json
"cues": {
  "rise": { "kind": "bridge", "bars": 1, "parts": { "rise": [...], "drums": [...] } },
  "hit":  { "kind": "stinger", "bars": 1, "landing": 0, "parts": { "boom": [...] } }
}
```

- `kind` — `bridge` carries the music from one state into another; `stinger`
  marks a moment over whatever plays.
- `bars` — the musical body. Its ring-out is kept after it.
- `landing` — beats from the cue's start to the downbeat it leads into.
  Default: the end of the body for a bridge, 0 for a stinger. A riser that
  hits at its end lands at its end; a stinger with a pickup (a drum fill into
  a crash) lands on the crash.
- `parts`, `automation`, `gain` (dB trim) as for a state.
- `cooldown` — seconds after it starts before it may play again; while it
  cools down a transition goes ahead without it (default: the director's
  `stingerCooldown` for a stinger, 0 for a bridge).

## Transitions

```json
"transitions": [
  { "from": "*", "to": "*", "leave": "bar", "fadeOut": 2 },
  { "from": "explore", "to": "combat", "leave": "beat", "bridge": "rise", "bridgeMode": "overlay", "stinger": "hit" },
  { "from": "combat", "to": "explore", "leave": "phrase", "fadeOut": 4, "fadeIn": 2 },
  { "from": "*", "to": "victory", "leave": "beat", "fadeOut": 0.5, "stinger": "hit" }
]
```

```json
{ "from": "explore", "to": "combat", "leave": "bar", "fadeOut": 0, "fadeIn": 0, "stinger": "hit" }
```

The most specific rule wins: a named state or list beats `"*"`, and `from`
counts more than `to`. Ties go to the rule
written first. With no matching rule the default is `leave: "bar"`,
`enter: "start"`, `fadeOut: 1`, `fadeIn: 0`.

- `leave` — the boundary the source leaves on: `now`, `beat`, `bar`,
  `phrase`, or `loop` (the end of the loop, or of a one-shot's body).
- `enter` — `start` (the destination's first bar) or `sync` (the same
  position within the bar grid that the source had reached, for two states
  written over the same harmony).
- `fadeOut` / `fadeIn` — beats, equal-power.
- `fadeOut: 0` on `beat`, `bar`, `phrase` or `loop` is not a fade at all: the
  source **rings out**. It plays up to the boundary and stops there, as a
  band does on a bar line: held notes are released, nothing new starts, and
  the hall rings on at full level under the destination, which starts on the
  same downbeat (`fadeIn: 0`). No crossfade, so nothing is ever heard at half
  level. Export renders a ring-out for every boundary of that kind in the
  loop (a one-shot interrupted before its end fades over a beat instead); `bar` is the usual choice, and `beat` on a long loop is slow to
  render and large on disk (validation warns).
- `bridge` — a bridge cue. `bridgeMode: "between"` plays it from the
  boundary and starts the destination at its landing; `"overlay"` starts it
  early so its landing falls on the boundary, over the source's last bars.
- `stinger` — a stinger cue whose landing falls on the destination's first
  beat.

`oubliette audit` plays every allowed move this way and reports the seam.

## Director

```json
"director": { "start": "explore", "intensityRise": 0.5, "intensityFall": 0.08, "hysteresis": 0.05, "stingerCooldown": 25 }
```

`start` is the first state; `intensityRise`/`intensityFall` smooth the game's
intensity (units per second; the defaults are 2 s up and 12.5 s down);
`hysteresis` keeps a layer on until intensity is that far outside its range;
`stingerCooldown` is the default cooldown of a stinger in seconds.

The full semantics, per-state settings and starting values are in
`docs/director.md` (the MCP `docs` tool serves it as `director`). A theme can add `scenarios` (timed game events) that the audit
plays through the director on top of the built-in ones; the format is there
too.

## Parts

A part places musical content in a state or cue.

```json
{ "at": 4, "repeat": 4, "seq": {...} }
```

- `at` — bars from the start of the state or cue (default 0).
- `repeat` — play the content back to back N times; `fill: true` to the end.
- `transpose`, `velocity` — part-local semitone and velocity scaling.

A part needs exactly one of `notes`, `seq`, or `arp`.

### `notes` — explicit

Beats are counted from the start of the part. `d` is duration in beats, `v` is
velocity 0…1.

```json
"notes": [
  { "t": 0, "d": 2, "p": "A3", "v": 0.6 },
  { "t": 2, "d": 2, "p": "D4", "v": 0.7 }
]
```

Use this for melodies and for held pad chords (write each chord tone as its own note).

A note can carry a `bend`, on synth tracks. A number is semitones: the note
starts as written and has moved that far by its end. The object form places
the move inside the note, and `scoop` runs it backwards, so the note starts
away and arrives on pitch:

```json
{ "t": 0, "d": 4, "p": "D1", "bend": -12 }
{ "t": 6, "d": 2, "p": "Ab1", "bend": { "semis": -6, "start": 0.35, "end": 0.95 } }
{ "t": 0, "d": 1.5, "p": "D1", "bend": { "semis": -2, "end": 0.12, "scoop": true } }
```

`start` and `end` are fractions of the note's length. The pitch holds where
the bend left it through the release. It works on chords (every note bends
its own amount) and on layered patches; soundfont, sfz and kit notes
ignore it. For bending a whole track use a `pitch` automation lane.

On a kit, `p` can be a lane name, exactly as in a step string. That is how a one-off hit leaves the grid: a
bell at beat 3 and again at 3.6, a crow's cry in an uneven stutter, a
creak held for 2.5 beats on a lane with `oneShot: false`.

### Pitch and temperament

A note name takes a cents suffix: `"E2+50"` is a quarter-tone above E2,
`"Bb2-25"` a quarter of a semitone flat, `"A4+12.5c"` with an optional `c`. It
works anywhere a note goes: `notes`, `seq` steps, arp chord arrays, resonator
`notes`. Synth, sfz and soundfont tracks all play it exactly (a soundfont
track spreads microtonal notes over MIDI channels with their own pitch bend,
so keep a soundfont part to a dozen distinct microtones sounding at once).

`tuning` on the theme, or on one track to override it, retunes every pitched
note by its pitch class:

```json
"key": "E", "tuning": "pythagorean"
"tuning": { "table": "meantone", "root": "D" }
"tuning": [0, -50, 0, 0, 0, 0, -50, 0, 0, 0, 0, 0]
```

| tuning | character |
|---|---|
| `equal` | the default, every interval equally out |
| `pythagorean` | pure fifths, major thirds 8 cents wide; the fifth from the tritone up to the ♭2 is a 21-cent-narrow wolf |
| `meantone` | quarter-comma: pure thirds, narrow fifths, and a wolf between G# and Eb (relative to the root) |
| `just` | 5-limit just intonation: pure against the root, sour between the other degrees |
| twelve numbers | cents away from equal temperament for each degree from the root up |

The root is the theme `key`, or `root`. Kit lanes are
addresses, not pitches, and are not retuned. Cents written on a note add to the
temperament. Unison detune and soundfont tuning still apply on top, so a
temperament is heard most clearly on sines, organs and plain saws.

### `seq` — step strings

Compact, and the right tool for repeated figuration and sequencer lines.

```json
"seq": { "steps": "D4 F4 A4 F4 . ~ [D3 F3 A3] Bb3:0.4", "step": 0.5, "gate": 0.55, "v": 0.5 }
```

| token | meaning |
|---|---|
| `D4` | note |
| `k` | a kit lane, when the instrument is a kit |
| `.` | rest |
| `~` | extend the previous note by one step |
| `D4:0.4` | note with velocity |
| `k*3` | ratchet — three evenly spaced hits inside the step |
| `k?0.6` | plays with probability 0.6 (seeded, so still deterministic). The roll is made once per step and repeats with the part; add `"reroll": true` to the seq to roll again on every repeat |
| `D4!` | accent |
| `D4-` | slide into the next note |
| `[D3 F3 A3]` | chord, or several lanes, on one step |
| `[D3 F3 A3]:0.5` | modifiers after the bracket apply to every note in it; `?` rolls once for the whole stack |

Modifiers combine in any order: `k*4?0.5`, `D2!-`. A note inside a stack
keeps its own modifiers over the stack's: `[E2 B2:0.4 E3]:0.8`.

`step` is the step length in beats (0.25 = sixteenths), `gate` the fraction of the
step the note is held. `shuffle` (0…1) delays every other step by that fraction
of a step — 0.15 is a light swing. `swing` and `jitter` shift timing in beats,
and `humanize` varies velocity.

An accent (`!`) does whatever the patch's `accent` block says: more velocity, an
open filter, a shorter decay. A slide (`-`) needs a monophonic patch (one with
`glide` or `mono`), and holds the running voice through the next note instead of
retriggering it — the two together are what makes an acid line an acid line.
A slid note stays open until the track's next note starts, so never end a part
or a loop on one: it drones until the track plays again, and the render warns.
In a looping state a slide across the loop point is what the loop really
plays, so it is fine there as long as the first step is the slide's target.

Instead of writing `steps` out you can generate them:

```json
"seq": { "euclid": { "pulses": 5, "steps": 16, "rotate": 2, "note": "h" }, "step": 0.25 }
```

Euclidean rhythms spread the pulses as evenly as the grid allows. `euclid(3, 8)`
is the tresillo; `euclid(5, 16)` is most of a techno hat pattern.

### `arp` — generated arpeggio

```json
"arp": { "chord": "Dm", "mode": "updown", "octaves": 2, "step": 0.25, "length": 16 }
```

`chord` is a chord name (`Dm`, `F#maj7`, `Bb/2` for octave 2) or an explicit
array of note names. `mode` is `up` | `down` | `updown` | `random`.

### Strumming: `strum`

A chord struck by a hand is rolled, not stacked. `strum` on a part spreads
every chord in it — every set of notes sharing an onset — across its notes:

```json
{ "fill": true, "strum": { "ms": 14, "dir": "alternate" },
  "seq": { "step": 0.5, "steps": "[E2 B2 E3 G3 B3 E4] . [E2 B2 E3 G3 B3 E4] [G3 B3 E4]:0.6 . [G3 B3 E4]:0.6 [E2 B2 E3 G3 B3 E4] [G3 B3 E4]:0.6" } }
```

- `ms` is the gap between successive notes (default 16). 10–20 is a
  guitar, 25–35 a snare flam, 40–60 a spread piano chord. A bare number,
  `"strum": 18`, is a down-strum.
- `dir`: `down` plays low to high, `up` high to low, and `alternate` plays
  down on even `grid` positions and up on odd ones, as a strumming hand
  moves. `grid` defaults to the seq `step`.
- `upVelocity` scales up-strokes (default 0.85). `humanize` (default 0.25)
  varies each gap by a seeded amount, differently on every repeat.
- The notes still end where written. Only their starts move.
- On a kit the written order is the strum order, so `[g s]` with
  `strum: 30` is a flam: the grace lane, then the stroke. Every stack in the
  part is rolled, so keep unison hits (`[b s]`) in an unstrummed part.

### Repeating a part

`repeat` plays the part content back to back that many times. `fill: true`
repeats it to the end of the state or cue instead, which is what a drum or
sequencer part almost always means — and it does not go stale when you change
the state's length.

The loop length is the content's own length: the step count for `seq`, the end
of the last note for `notes`. A melody that finishes on a rest is shorter than
its phrase, so give it `"length"` in beats — `"length": 32` for an eight-bar
tune — or every repeat lands early.

### Singing: `syllables`

A voice patch has a `formant` insert, and a chant is that formant changing
vowel on every note. `syllables` on a part writes the text: one vowel per note
onset, in time order, cycled.

```json
{ "syllables": "a o o a  u - o  e a o  u",
  "notes": [{ "t": 0, "d": 1.35, "p": "D3" }, { "t": 1.5, "d": 0.42, "p": "D3" }, { "t": 2, "d": 0.88, "p": "D3" }, { "t": 3, "d": 0.9, "p": "Eb3" }] }
```

- Vowels are `u o a e i`, the formant's own axis. `-` keeps the previous
  vowel: several notes on one syllable, a melisma. Spaces are only for reading.
- A chord is one onset and takes one vowel, so a choir part with `"u o e a"`
  changes vowel with each chord.
- The text runs on across repeats. A text as long as the phrase is a refrain.
  A text of a different length never says the same bar twice, which is what an
  incantation wants: a seven-syllable text over a four-note cell.
- The track needs a `formant` insert, its own or its instrument's
  (run `oubliette presets voice` for the ones that have
  one). The formant's `glide` is how fast the mouth
  moves: 0.03 barks, 0.07 speaks, 0.25 is a choir changing vowel.
- Leave a gap between repeated notes (`d` a little under the spacing) so each
  syllable has its own attack. A `vowel` automation lane on the track
  overrides the text, and a backmasked part mouths where its notes are heard.

Use it instead of a formant `pattern` whenever the rhythm is not a grid, and
instead of a stepped `vowel` lane whenever the notes might move.

### Backmasking: `reverse`

`"reverse": true` plays each repeat of a part backwards inside its own window:
the repeat's loop length, so set `length` to the phrase. Every attack becomes
a swell that ends where the note began, read from the end of the window
backwards. The ring-out past the window's end (`"reverse": { "tail": 5 }`,
default 3 seconds) becomes a swell **before** the window opens, so a
backmasked chord inhales into its own bar. In a looping state the swell
before the first window comes from the previous pass, so it is heard every
time round.

```json
{ "length": 16, "repeat": 2, "reverse": { "tail": 4 },
  "notes": [{ "t": 0, "d": 4, "p": "E3" }, { "t": 4, "d": 4, "p": "G3" }] }
```

Only the dry instrument is reversed. Its own `fx`, the track `fx` and the
reverb sends run forwards over the reversed audio, like a tape played backwards
through a live desk. For a backwards *reverb* as well, add a `reverseReverb`
insert. Ducking against a reversed track follows where its notes are heard,
not where they are written.

## Patches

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
| `osc[].wave: "string"` | a plucked string (Karplus-Strong) instead of a waveform: picked at note-on, ringing down on its own. `osc[].string`: `{ decay, damp, pick }`: seconds to −60 dB (default 5), loop brightness 0…1 (0.25 palm-muted, 0.6 steel), picking position 0.02…0.5 (0.12 near the bridge, 0.5 hollow). Follows glide, `bend` and pitch lanes; every track is a different take. Through an `amp` it is a guitar (`doom-guitar`). Ignores `fm`, `ring`, `sync`. |
| `osc[].supersaw` (0…1) | JP-8000 supersaw: seven saws at the measured detune offsets. 0.2–0.45 stab/lead, 0.7+ hoover. Overrides `unison`. |
| `osc[].phase` (0…1) | pins the start phase at note-on. Without it every voice starts at its own seeded phase, so attacks differ from note to note. `0` on a saw or a sine sub makes every note identical: the retriggered oscillator of a rolling trance bass (`trance-bass-roll`). All unison and supersaw copies start together. |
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

SoundFont patches shell out to `fluidsynth` (optional; if it is missing the track
renders silent and you get a warning from both `validate` and the render):

```json
{ "kind": "soundfont", "sf2": "sf2/MuseScore_General.sf3", "program": 52, "bank": 0, "gain": -6 }
```

`program` is a General MIDI program number, 0-indexed. The `filter`, `ampEnv`,
`filterEnv`, `pitchEnv` and `lfo` fields do not apply — shape these with track
`fx` instead.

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

### Presets and controls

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


### `kit` — named drum lanes

A kit is a set of lanes addressed by name from a step string, so a pattern reads
`"k . h k s . h ."` instead of a column of note numbers. Lanes render
independently and sum into one stem: a drum kit goes through one channel with
one compressor on it.

```json
{
  "kind": "kit",
  "voices": {
    "b": { "instrument": "preset:drum-war-mallet", "note": "C2", "controls": { "ring": 0.6 } },
    "s": { "instrument": "preset:snare-field", "note": "D3", "gain": -2 },
    "r": { "instrument": "preset:snare-roll", "note": "D3", "oneShot": false }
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

## Effects

Available in `patch.fx` and `track.fx`. A theme has no master chain: the
game sums the stems, so each stem must already be finished.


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

`reverb` as an insert is for sound design, not space: the techno **rumble** is a
kick through `{ "type": "reverb", "algo": "fdn", "decay": 3, "mix": 1, "dry": 0 }`,
then `distort` and `eq` `lp: 150`, on its own track ducked against the kick
`widen`'s `haas` delays the right
channel's content above `monoBelow` by a few milliseconds, which widens a mono
source (a clap, an open hat) that M/S scaling cannot. `distort`'s `oversample`
runs the shaper at 2x or 4x so a hard-driven kick does not alias.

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

`subharmonic` follows a source's pitch by its zero crossings and adds a tone
`divide` times lower, phase-locked and at the source's level: the
period-doubling of kargyraa and of a death growl. Put it before a `formant`
on a mono voice (`preset:abyss-moan`, a saw lead) with `rough` 0.3–0.6 for a
rasp. Set `track` just above the source's highest fundamental. On a chord it
follows whatever is loudest and stutters, so use it on a single line. After
50 ms without a crossing it fades out rather than drone on.

`gatedReverb` is the one reverb that belongs on a track or a kit lane rather
than a bus: a dense room keyed open by the dry hit and shut `hold` seconds later.
Put it in a snare or clap lane's patch `fx` for the 1980s gated snare.

A delay's `damp` low-passes the feedback loop and `lowcut` high-passes it, so
each repeat loses top and bottom — the dub echo that thins out as it recedes.
`widen`'s `monoBelow` removes the side channel under that frequency: a wide pad
keeps its width above 200 Hz and sums to mono below it.

`compressor`'s `sidechainHp` high-passes the *detector* only, so a drum bus keeps
its glue without the kick modulating the hats. For ducking one track against
another, use `track.duck` — a different job, described below.

**Loops close by themselves.** A looping state is rendered as several
identical passes and the last one is kept, so reverb, delay and release tails
from the end of the loop are already ringing at its start. Free-running
modulation (chorus, ensemble, tremolo, phaser, flanger, rotary, tape wow and
flutter, the FDN reverb's own modulation) is rounded to a whole number of
cycles per loop, which moves a rate by at most half a cycle per loop length.
A frequency shifter on a `shift` lane is trimmed the same way, by a constant
of at most half a cycle per loop. Two things cannot be rounded: a resonator's `drift` and a `rotor` lane in a
looping state; validation warns about both, and `oubliette audit` measures
every stem's seam.

## Automation

Parameter curves over a state or a cue, per track id. This is how a track
develops without rewriting its notes.

```json
"states": { "explore": { "bars": 8, "parts": { ... },
  "automation": {
    "pad": [{ "target": "cutoff", "curve": "exp", "points": [
      { "at": 0, "v": 700 }, { "at": 16, "v": 2600 }, { "at": 32, "v": 700 }
    ]}]
  } } }
```

- `at` is beats from the start of the state or cue. Before the first point
  the lane holds its first value, after the last its last.
- **In a looping state a lane must end where it began** (validation errors
  otherwise): a sweep that does not come back jumps at the loop point. Every
  pass of the loop plays the same lane.
- `target` is `gain` (dB, added to the track gain), `pan`, `cutoff` (Hz), `q`,
  `feedback` (0–0.95), `delayMix` (0–1), `reverbSend` (dB) or `send:<bus>` (dB).
  `feedback` and `delayMix` drive the `delay` insert in `track.fx`.
  `pitch` (semitones, 0 = as written) bends every voice of a synth track — the
  pitched riser, a hoover bend, a tape-stop dive. `filter` (Hz, 0 = as written) is added to a synth
  patch's **own** filter cutoff, layers included, ahead of its drive and `fx`:
  the lane that opens a reese or an acid line, where `cutoff` only puts a
  second filter after the patch and cannot open it past the preset's setting.
  `resonance` (0…1), `envMod` (Hz) and `decay` (seconds) reach inside the
  patch the same way and **replace** its filter's `q`, its `envAmount` and its
  filter envelope's decay time. With `filter` they are the four knobs of a
  303, and turning them over a line that never changes is acid house. `decay` is read once per note, when it is
  struck; a slid note keeps the envelope it started with. All three cover
  layers too, and do nothing on a soundfont, sfz or kit track.
  `drive` sets the `amount` of
  the `distort` inserts in `track.fx`; the distort keeps the output level of a
  full-scale signal, so on a hot stem the lane changes grit, not loudness. A
  stem well under full scale also gets louder as the drive rises, so check
  `oubliette balance`. The same lane drives every `resonator`'s
  `drive`, clamped to 0…1, so do not put a distort and a driven resonator on
  one track. `vowel` (0…4: u o a e i) drives every
  `formant` insert on the track, the instrument's own included — use
  `curve: "step"` for barked syllables. `shift` (Hz) replaces the `hz` of
  every `freqShift` insert and `rotor` (0 slow … 1 fast) is the speed switch
  of every `rotary` insert, on the track or in its instrument; step `rotor`
  and let the rotors' own inertia make the ramp.
- `curve` is `lin`, `exp` or `step`; `exp` is the default for `cutoff` and is
  almost always what you want for it. A point can carry its own `curve`, which
  shapes the segment from it to the next point: a stepped lane that glides
  once, or a sweep that jumps at the drop.

`cutoff` and `q` drive a filter insert on the track. If the track already has a
`filter` effect the lane takes it over; otherwise one is added. That means a
sweep works on a kit or an sfz track just as well as on a synth.

## Ducking

Sidechain compression, the pump, in one field:

```json
"duck": { "from": "drums:k", "depth": 0.75, "attack": 0.004, "hold": 0.03, "release": 0.16, "curve": 2.2 }
```

`from` is a track id, one lane of a kit (`"drums:k"`), a list, or a bare sync
value like `"1/4"` for a track that should breathe without anything hitting.

Name the **lane**, not the track, when ducking against a kit — otherwise the
hats trigger it too, which is a tremolo rather than a pump.

Add `"wet": true` to duck the track's reverb returns with the same envelope.
Without it the dry signal pumps but the hall tail it already sent sits on every
kick — the wash that muddies a busy drop. Use it on anything with a long send.

Triggers come from the source track's *note schedule* in the same state or
cue rather than its audio, so a track can duck against a drum in another layer
and the two stems still agree when the game fades one of them out.

## Reverb busses

The theme declares its halls once; every state and cue uses the same ones.

```json
"reverb":  { "algo": "fdn", "decay": 3.2, "size": 0.8, "predelay": 24, "lowcut": 200 },
"reverbs": { "crypt": { "algo": "fdn", "decay": 7, "shift": -12, "shiftMix": 0.5, "lowcut": 140 } }
```

`reverb` is the default bus that `track.reverbSend` (dB) feeds; `reverbs` are
named busses addressed by `track.sends` (`"sends": { "crypt": -10 }`). There is
no shared return: each track's share of each bus is rendered into that
track's own stem, so when the game fades a layer out its reverb goes with it,
and the stems still sum to the mix.

A reverb bus (or `reverb` insert) with `"algo": "fdn"` uses an eight-line
feedback delay network instead of freeverb: denser, smoother, no metallic ring
on sustained tails, and `decay` sets a real RT60 in seconds.

`shift` (semitones, −12…12) puts a pitch shifter in the FDN's loop, so every
pass through the network lands another interval away. It implies `fdn`. With
`shift: -12` a chord's tail falls octave by octave into the floor, the inverse
of a shimmer reverb. `-1` or `-2` is a slow chromatic sag, and `-5` or `-7`
drops through fourths and fifths. `shiftMix` (0…0.9, default 0.6) is how much
of each pass is shifted: 0.3 leaves the hall mostly intact with a shadow
underneath, 0.8 turns the tail into pure descent. The bottom of the spiral is
high-passed at 45 Hz so it drains away instead of piling up as rumble.

```json
"reverbs": { "abyss": { "algo": "fdn", "decay": 9, "shift": -12, "shiftMix": 0.6, "lowcut": 120 } }
```

The fantasy themes use one shared hall by convention.

## Pack

```json
{
  "name": "crypt-and-camp",
  "title": "Crypt & Camp",
  "author": "...",
  "version": "1.0.0",
  "license": "...",
  "themes": ["../themes/crypt.theme.json", "../themes/camp.theme.json"],
  "sampleRate": 48000,
  "loudness": { "target": -16, "ceiling": -1 }
}
```

`loudness.target` is the integrated loudness (LUFS) of every state at full
intensity; `ceiling` is the highest sample peak (dBFS) allowed. A state that
would peak over the ceiling at the target is turned down and export says so.

## Workflow

1. `docs adaptive-music` and `docs fantasy`; `presets` for the band.
2. `new theme <name>`, then edit the file.
3. `validate` — cheap: bad pitches, unknown tracks, lanes that do not close
   a loop, states that are not whole phrases, unknown controls.
4. `density` — busy and crowded registers per state, without rendering.
5. `render --only <state>` — a loop is written twice and then out through its
   tail, so the seam is heard. Stems are cached, so only edited tracks render.
6. `balance` — loudness per state and per layer against the full mix.
7. `audit` — every transition the game can make, as WAVs, with the level
   step, brightness jump, seam clicks and cut cue tails. Listen to the ones it
   flags. It renders the ring-outs too (on every core; they are cached).
8. `new pack`, `validate` the pack, `export`.
