# Exported pack format

`oubliette export <pack.json>` writes a self-contained folder. The game needs
nothing else: no theme file, no presets, no Oubliette. `manifest.json` is the
contract between the generator and every player. The mixing rules that go
with it are in `conductor.md`.

## Layout

```
<pack>/
  manifest.json
  <theme>/
    states/<state>/<layer>.wav   16-bit conductor stems: pre-roll, first pass, loop or body, tail, post-roll
    states/<state>/<layer>.exits.wav   16-bit ring-outs of a loop that a move leaves with no fade (see Ring-outs)
    cues/<cue>.wav               16-bit conductor cues: pre-roll, body, tail, post-roll
    mix/<state>.wav              16-bit full mix at intensity 1: first pass then the loop (smpl chunk), or a one-shot; no padding
  masters/
    .gdignore                    keeps Godot from importing the masters when the pack sits in a project
    <theme>/states/<state>/<layer>.wav   24-bit lossless masters of the same audio, no pre- or post-roll
    <theme>/cues/<cue>.wav
```

A looping stem, in file frames:

```
[0, preRoll)                              silence
[preRoll, loopStart)                      the first pass: introFrames, 0 or one loop long
[loopStart, loopEnd)                      the loop: frames long, the smpl loop region
[loopEnd, loopEnd + tailFrames)           the tail: what rings on after the last pass
[.., frames)                              postRoll frames of silence
```

- Every file is stereo WAV at the pack's `sampleRate`. The 16-bit files are
  dithered with seeded TPDF, so export is deterministic down to the byte.
- Looping files carry a `smpl` chunk with the loop region, end exclusive:
  - a conductor stem loops `[loopStart, loopEnd)` =
    `[preRoll + introFrames, preRoll + introFrames + frames)`
  - a master loops `[introFrames, introFrames + frames)`
  - a mix file loops `[mix.loopStart, mix.loopEnd)`
- **The first pass.** The loop is the render's steady pass: everything that
  rings over the loop point from the pass before it (reverb, delays, held
  notes) is in its head, so its first sample is mid-waveform. Started from
  silence it would click. The first pass is the render's opening pass,
  rendered from silence, so it starts cleanly; over its second half it is
  crossfaded into the pass before the steady one (they carry the same notes
  and differ only in what rings from earlier passes), so its last sample runs
  on into the loop's first exactly as the render did.
  - A player that starts a stem at its top and honours the `smpl` loop plays
    the first pass and falls into the loop with no scheduling.
  - The tail follows the loop in the file. A voice that exits at the end of
    its first pass must still play the tail next (the conductor's rule); the
    loop's last stretch matches the first pass's to within the loop's own
    seam error, so a player may switch to it before the end (see
    `conductor.md`, *Positions*).
  - `introFrames` is 0, and the loop starts at `preRoll`, when the first pass
    would equal the loop to the last bit of the 16-bit file (nothing rings
    over the loop point).
- **Ring-outs.** A move with `fadeOut` 0 on a beat, bar or phrase does not
  fade its source: the source stops playing on the boundary and rings out
  (`conductor.md`, *Ring-outs*). The stem's tail is its ring-out for the
  loop's end. For every other boundary of the state's `exitGrid` inside the
  loop, `<layer>.exits.wav` holds a region, back to back:

  ```
  [start - lead, start)          the loop's own samples before the boundary
  [start, start + frames)        the ring-out: the layer stopped on the boundary
  [.., + gap)                    silence
  ```

  The ring-out is rendered, not cut from the loop: notes still held at the
  boundary are released there, later ones never start, and the hall rings
  on. Each is trimmed to where it ends. The lead lets a second player take
  over from the looping one in phase before the boundary. The file has no
  pre-roll (it is never started from its top) and no master.
- The `mix/` files are for engines without the addon: the first pass, then a
  loop any player that honours the `smpl` chunk repeats. A player that loops
  the whole file instead hears the first pass at each repeat.
- The state gain is baked into every file. A player mixes everything at unity.

## Loudness

- Every state's full mix at intensity 1 (all layers whose range reaches 1)
  is measured over its loop region. It is then brought to
  `loudness.target` LUFS, plus the state's own `loudness` offset.
- If that would put the sample peak above `loudness.ceiling` dBFS, the state
  is turned down until it fits. Export reports that.
- Cues get the mean state gain plus their own trim, and are turned down if
  they would exceed the ceiling.
- The target and ceiling come from the pack file (defaults −16 LUFS and
  −1 dBFS) and are written to the manifest. Every file's own measured
  loudness and peak are in the manifest too.

## manifest.json

```jsonc
{
  "format": "oubliette-pack",          // always this string
  "version": 3,                        // the manifest format version; bumped on incompatible change
  "generator": "oubliette 0.1.0",
  "pack": { "name", "title", "author", "description", "version", "license" },
  "sampleRate": 48000,
  "preRoll": 9375,                     // frames, = round(sampleRate * 25 / 128)
  "postRoll": 256,
  "mixBlock": 512,
  "fades": "equal-power",
  "loudness": { "target": -16, "ceiling": -1, "unit": "LUFS" },
  "themes": [{
    "name", "title", "bpm", "timeSignature", "beatsPerBar",
    "samplesPerBeat": 30000,           // may be fractional; beat k = frame round(k * samplesPerBeat)
    "phraseBars", "key", "mode",
    "layers": ["bed", "melody", "drums"],
    "states": [{
      "name": "explore", "loop": true, "next": null,
      "bars": 4, "beats": 16,
      "frames": 480000,                // loop or body length
      "tailFrames": 144000,
      "exitGrid": "bar",               // only when a move leaves this state with no fade: the grid its layers have ring-outs on
      "gainDb": 7.75,                  // already applied to the files
      "loudness": { "lufs": -16, "peakDb": -3.2 },
      "layers": [{
        "name": "bed", "intensity": [0, 1], "fadeIn": 2, "fadeOut": 2,   // fades in beats
        "at": "now",                                   // or beat, bar, phrase: the boundary a switch waits for
        "enterCue": "fill", "exitCue": "fall-off",     // stingers landing on the switch; only when set
        "file": {
          "path": "crypt/states/explore/bed.wav", "frames": 1113631,
          "loudness": { "lufs", "peakDb" },        // of the loop region
          "preRoll": 9375, "introFrames": 480000,  // first pass: 0 or `frames`
          "loopStart": 489375, "loopEnd": 969375, "tailFrames": 144000,
          "master": "masters/crypt/states/explore/bed.wav"
        },
        "exits": {                                 // only with exitGrid: one region per boundary inside the loop
          "path": "crypt/states/explore/bed.exits.wav", "frames": 913664, "loudness": { "lufs", "peakDb" },
          "lead": 8192, "gap": 8192,
          "regions": [{ "beat": 4, "frame": 120000, "start": 8192, "frames": 96210 }]   // frame: the boundary in the loop; start: where its ring-out begins in the file
        }
      }],
      "mix": { "path": "crypt/mix/explore.wav", "frames": 960000, "loopStart": 480000, "loopEnd": 960000, "loudness": {...} },
      "director": { "priority": 0, "minBars": 0, "linger": 0, "enterDelay": 0, "fallTo": "tension" }   // fallTo only when set
    }],
    "cues": [{
      "name": "rise", "kind": "bridge", "bars": 1, "beats": 4, "frames": 120000,
      "landingFrame": 120000, "landingBeat": 4, "tailFrames": 96000, "cooldown": 0,   // seconds
      "file": { "path": "crypt/cues/rise.wav", "preRoll": 9375, "introFrames": 0, ... }
    }],
    "transitions": {
      "rules": [{ "from": ["explore"], "to": ["*"], "leave", "enter", "fadeOut", "fadeIn", "bridge", "bridgeMode", "stinger" }],
      "default": { "leave": "bar", "enter": "start", "fadeOut": 1, "fadeIn": 0, "bridgeMode": "between" },
      "moves": { "explore": { "combat": { ...the rule that applies... } } }
    },
    "director": { "start": "explore", "intensityRise": 0.5, "intensityFall": 0.08, "hysteresis": 0.05, "stingerCooldown": 25 },
    "scenarios": [{ "name": "flicker", "builtIn": true, "description", "duration": 88, "intensity"?, "start"?, "events": [{ "at": 4, "request": "combat", "intensity": 0.8 }] }]
  }]
}
```

- Timing is given in **frames** (`frames`, `tailFrames`, `landingFrame`,
  file offsets) and in **beats** (`beats`, `landingBeat`, fades). A player
  should use frames for scheduling and beats only for display.
- `transitions.moves` is every state-to-state pair, already resolved with
  the most-specific-wins rule. A player only needs a lookup. `rules` and
  `default` are kept for tools that want to show where a move came from.
- A theme entry is exactly the input the director takes (`docs/director.md`):
  a player runs the director on it directly. Director fields the generator
  does not know are passed through.
- A layer's `at`, `enterCue` and `exitCue` say when its switches happen
  (`docs/director.md`, rule 9). The director turns them into `layer-plan`,
  `layer` and `layer-cancel` actions and into `cue` actions with
  `via: "layer"`; the conductor fades the layer from the `layer` action's
  frame and plays the cue like any other (`conductor.md`).
- `scenarios` are the scenarios `oubliette audit` plays (`docs/director.md`,
  *Scenarios*): the built-ins, then the theme's own, which replace a built-in
  of the same name. `start` names the state a scenario begins in (the
  built-in `ladder-<state>` scenarios use it); without it the director's
  `start` applies. A player can run them to compare itself with the audit's
  renders. Players that don't need them ignore them.
- The manifest says nothing else about the source theme: no file paths,
  presets, seeds or notes.

## Versioning

- A player must check that `format` is `"oubliette-pack"`, and must refuse
  any `version` newer than it knows.
- New optional fields may be added within a version. Removing a field or
  changing its meaning bumps the version.
- Version 2: looping stems carry a first pass between the pre-roll and the
  loop (`file.introFrames`, with `loopStart` after it), and the conductor
  maps positions into the file by it (`conductor.md`, *Positions*). A
  version-1 player would seek into the first pass where it means the loop and
  play the first pass's head where a sync entry needs the loop. Mix files
  gained `loopStart`/`loopEnd`. A version-1 manifest reads as version 2 with
  every `introFrames` 0.
- Version 2 also gives layers `at`, `enterCue` and `exitCue`, and scenarios
  `start`. A player that ignored `at` would switch layers off the grid and
  drop their cues, so a version-2 player must honour them. A version-1
  manifest reads as version 2 with every `at` `"now"` and no layer cues.
- Version 3: a move with `fadeOut` 0 and `leave` `beat`, `bar` or `phrase`
  lets its source ring out, from the regions in `layers[].exits` (states with
  an `exitGrid`). A version-2 player would cut the source across one mix
  block there. A version-2 manifest reads as version 3 with no `exits`: its
  only moves without a fade leave on `loop`.
- Added within version 1: `themes[].scenarios`, `masters/.gdignore`.
- Planned additive fields:
  - `layers[].variants`: alternate stems per layer
