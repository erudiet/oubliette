# Parts in states and cues

Choose `notes` for explicit timing, `seq` for a step pattern or [kit](theme-patches.md#kit--named-drum-lanes),
and `arp` to generate an arpeggio. Use `strum`, `syllables` and `reverse` for performance details.
Put parts under the track id in a [state](theme-format.md#states) or [cue](theme-format.md#cues).

```json
{ "at": 4, "repeat": 4, "seq": { "steps": "D4 . A4 .", "step": 1 } }
```

- `at` — bars from the start of the state or cue (default 0).
- `repeat` — play the content back to back N times; `fill: true` to the end.
- `transpose`, `velocity` — part-local semitone and velocity scaling.

A part needs exactly one of `notes`, `seq`, or `arp`.

## `notes` — explicit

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

## Pitch and temperament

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

## `seq` — step strings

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

## `arp` — generated arpeggio

```json
"arp": { "chord": "Dm", "mode": "updown", "octaves": 2, "step": 0.25, "length": 16 }
```

`chord` is a chord name (`Dm`, `F#maj7`, `Bb/2` for octave 2) or an explicit
array of note names. `mode` is `up` | `down` | `updown` | `random`.

## Strumming: `strum`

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

## Repeating a part

`repeat` plays the part content back to back that many times. `fill: true`
repeats it to the end of the state or cue instead, which is what a drum or
sequencer part almost always means — and it does not go stale when you change
the state's length.

The loop length is the content's own length: the step count for `seq`, the end
of the last note for `notes`. A melody that finishes on a rest is shorter than
its phrase, so give it `"length"` in beats — `"length": 32` for an eight-bar
tune — or every repeat lands early.

## Singing: `syllables`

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

## Backmasking: `reverse`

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
