# Theme format

A theme (`themes/<name>.theme.json`) defines the band, layers, states, cues and transitions for
one place or faction. A [pack](#pack) lists themes to export together.

Use this page for the file structure. Open only the references needed for the edit.
With CLI or MCP `docs`, pass the linked filename without `.md`.

- [Parts](theme-parts.md) covers notes, tuning, step strings, arpeggios, strums, syllables and reverse playback.
- [Patches](theme-patches.md) covers preset controls, synth voices, SFZ, SoundFonts and drum kits.
- [Effects](theme-effects.md) lists insert parameters and loop behaviour.
- [Automation](theme-automation.md) covers parameter lanes, ducking, sends and reverb busses.
- [Adaptive music](adaptive-music.md) covers state and layer design. [Transitions](transitions.md)
  covers musical exits, bridges and rapid changes in game state. See [Genres](genres.md) for style.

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
- `controls` — the preset's knobs, 0…1 by name (see [controls](theme-patches.md#presets-and-controls)).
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
  beat. Each [part](theme-parts.md) starts at `at` in bars and uses exactly one of `notes`, `seq` or `arp`.
- `automation` — parameter lanes by track id in [beats](theme-automation.md#automation).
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

1. For new music, choose the style and design the states. Use `presets` for the band.
2. `new theme <name>`, then edit the file.
3. `validate` — cheap: bad pitches, unknown tracks, lanes that do not close
   a loop, states that are not whole phrases, unknown controls.
4. `density` — busy and crowded registers per state, without rendering.
5. `render <theme> --only <state>` — a loop is written twice and then out through its
   tail, so the seam is heard. Stems are cached, so only edited tracks render.
6. `balance` — loudness per state and per layer against the full mix.
7. `audit` — every transition the game can make, as WAVs, with the level
   step, brightness jump, seam clicks and cut cue tails. Listen to the ones it
   flags. It renders the ring-outs too (on every core; they are cached).
8. For delivery, create a pack with `new pack <name> <theme.json>...` if needed, then `validate` and `export` the pack.
