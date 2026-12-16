# Oubliette for Godot

Plays the adaptive music packs that `oubliette export` writes: looping states
built from layers, cues, and transitions that land on the beat, bar or phrase.
Everything is sample-accurate. A **director** decides when the music follows
what the game asks for, so a fight that flickers on and off doesn't make the
music thrash.

Pure GDScript, no dependencies, MIT licensed. Written for Godot 4.4 or newer;
tested on 4.7.2 only.

## Quick start (five minutes)

1. **Install.** Copy `addons/oubliette/` into your project. Enable it under
   *Project → Project Settings → Plugins*. That registers one autoload,
   `Oubliette`, which keeps playing across scene changes.
2. **Add a pack.** Export one (`oubliette export packs/dungeon.pack.json --out
   <your project>/music/dungeon`) or copy an exported folder anywhere under
   `res://`. Godot imports the WAVs; the default import settings are fine
   (see *Import settings*).
3. **Play it.**

   ```gdscript
   func _ready() -> void:
       Oubliette.load_pack("res://music/dungeon")
       Oubliette.pack.preload_theme("crypt")      # slow: do it on a loading screen
       Oubliette.play("crypt")             # the theme; starts in its start state

   func _on_enemy_spotted() -> void:
       Oubliette.request("combat")         # the director decides when
       Oubliette.intensity = 0.7           # layers follow, smoothed

   func _on_enemy_hit() -> void:
       Oubliette.fire("hit")               # a stinger on the next beat

   func _on_boss_defeated() -> void:
       Oubliette.force("victory")          # skip the waiting rules this once
   ```

   `preload_theme` reads every file of the theme into memory (a theme of 30
   stems takes about 1.4 s and as much memory as their files; QOA-imported,
   about a fifth of that). `play` does it too if you don't, and then that
   frame stalls. Nothing slow happens once a theme is playing.
4. **Export your game** as usual. The plugin ships every pack's
   `manifest.json` with the export, so there is no export filter to edit.

Try a pack before writing code: run this project (`godot --path godot`) and
open the pack folder in the previewer (see *The previewer* below).

## API

All of it is on the `Oubliette` autoload (class `OublietteMusic`).

| call | what it does |
|---|---|
| `load_pack(path) -> Error` | opens a pack folder: `res://…` (imported, works in exports), `user://…` or an absolute path (read at runtime) |
| `play(theme = "", fade = 0.0, state = "")` | starts a theme in its start state (or `state`). A theme already playing crossfades over `fade` seconds |
| `request(state)` | asks for a state; the director decides when (see *The director*) |
| `force(state)` | asks and skips the waiting rules until the next request. A transition already under way still finishes first |
| `intensity = x` / `set_intensity(x)` | 0..1; smoothed, then switches layers on and off |
| `fire(cue)` | plays a stinger on the next beat it can land on, unless it is cooling down |
| `stop(fade = 1.0)`, `pause(fade = 0.5)`, `resume(fade = 0.5)` | resume continues exactly where the music paused |
| `bus`, `volume_db` | the bus every file plays on; overall volume |
| `current_theme()`, `current_state()`, `requested_state()`, `is_playing()`, `is_paused()` | |
| `set_state_value(state, field, value)`, `set_director_value(field, value)`, `set_cue_cooldown(cue, s)`, `clear_overrides()` | change director values while the music plays; `null` restores the pack's |
| `director_settings = preload("….tres")` | an `OublietteDirectorSettings` resource, edited in the inspector |
| `set_layer_mute(layer, on)`, `set_layer_solo(layer, on)` | for auditioning; `"cues"` mutes the cues |
| `run_scenario(name)`, `scenarios()` | plays one of the scenarios the audit renders |
| `get_status() -> Dictionary`, `get_director()` | everything the previewer shows |
| `pack.preload_theme(theme)` | loads and prepares a theme's files; call it on a loading screen |
| `get_lock_stats()`, `reset_lock_stats()` | the longest time the player held the audio lock, and how often it went over 2 ms |

**Signals:** `state_entered(state)`, `transition_scheduled(from, to, why,
seconds)`, `transition_cancelled(from, to, reason)`, `beat(beat, bar)`,
`bar(bar)`, `cue_played(cue, kind)`, `layer_planned(state, layer, on,
seconds, cue)`, `layer_cancelled(state, layer, on, reason)`,
`theme_started(theme)`, `stopped()`, `scenario_finished(name)`, and
`director_action(action)` for every decision. `state_entered`, `beat`, `bar`
and `cue_played` fire when the audio is heard, using the output latency
Godot reports. The scheduling signals (`transition_*`, `layer_*`) fire when
the director decides. In `get_status()`, each of `layers` has `pending`: a
switch waiting for its boundary (`on`, `at`, `boundary_in`, `cue`, `cue_in`,
seconds from now), or null.

A request for a state the theme doesn't have is an error (`push_error`), not
silently ignored.

## The director

The director is the part that decides **when**. Each state has a priority:
- Asking for a higher one is a **rise**: it happens at the next boundary the
  transition allows, after `enterDelay`.
- Asking for a lower one is a **fall**: it waits until the game has wanted
  less for `linger` seconds and the state has played `minBars` bars, and may
  step down through `fallTo` first.

One-shot states (victory) hand over when they end. The full rules, with test
vectors that this addon and the offline audit both pass, are in
`docs/director.md` of the Oubliette repository.

Every value can be overridden. Each one falls back to what the pack's
manifest says:

- **In the inspector:** create an `OublietteDirectorSettings` resource
  (*New Resource → OublietteDirectorSettings*). Leave a field at -1 (or
  empty) to keep the pack's value. Add `OublietteStateSettings` entries for
  per-state values and `cue_cooldowns` for cues. Then assign it:
  `Oubliette.director_settings = preload("res://music/director.tres")`.
- **At runtime:**
  `Oubliette.set_state_value("combat", "linger", 4.0)` or
  `Oubliette.set_director_value("intensityFall", 0.2)`. They take effect
  within about 50 ms, and belong to the theme playing.

| per state | per theme |
|---|---|
| `priority`, `minBars`, `linger` (s), `fallTo`, `enterDelay` (s) | `start`, `intensityRise`, `intensityFall` (units/s), `hysteresis`, `stingerCooldown` (s), plus a cooldown per cue |

## Threat tracker (optional)

`OublietteThreat` is a node that turns game events into a threat value that
decays over time, and the threat into requests and intensity. The director
doesn't depend on it; it calls `request()` and sets `intensity` like any
other game code would.

```gdscript
# on an OublietteThreat node:
#   events = {"enemy_spotted": 0.4, "player_hit": 0.15}
#   levels = [{"above": 0.0, "state": "explore"},
#             {"above": 0.4, "state": "tension"},
#             {"above": 0.7, "state": "combat", "low": 0.3, "high": 1.0}]
$Threat.notify("enemy_spotted")
$Threat.minimum = 0.8   # while the boss lives
```

## How it stays in time

Each stem and cue is its own `AudioStreamPlayer`. A silent looping stream
counts output frames. Under `AudioServer.lock()` no mix step can run, so the
count read there is the frame the next step starts at, and `play(from)`
issued there starts on that frame exactly.

Every pack file starts with 195 ms of silence (the pre-roll). A start due at
frame T is issued up to 195 ms early, seeking into the silence by the lead
that remains. A state started at its top plays each stem's first pass, then
falls into the loop region. A voice that starts anywhere else (a sync entry,
a late start) seeks into the loop and is held silent until the next mix step,
then ramps in across it. Players of the same file share one stream, which
loops over the loop region; nothing is copied per voice. A loop that leaves
at its end (a move with `leave: "loop"`) hands over to a second player on a
short tail stream (the loop's last 170 ms, then the tail), in phase, with a
one-step crossfade between identical signals, so the tail rings on after the
loop end. Volume changes ramp across one mix step (512 frames).

The audio thread cannot mix while the lock is held, so the player holds it
as briefly as it can. The director and every start and volume are computed
outside it for the mix step the clock says is next; under the lock the
player only checks that no step ran meanwhile (and computes again if one
did), starts the players due and sets volumes. Loading and copying audio
happen only in `preload_theme`. Debug builds warn when the lock is held
longer than 2 ms; `godot/tests/run.sh` fails when it is. Measured on macOS
(CoreAudio, 48 kHz): at most 0.5–1.0 ms per span over a 46 s scenario with
every state change on 60 s stems, and 0.74 ms over a 130 s scenario
through a 30-stem orchestral theme (it was 114 ms before, when each voice copied its stream).

Measured through this addon with `godot/tests` (macOS, CoreAudio, 48 kHz):
- **Start accuracy:** every click of a click-track pack (134 of them, over
  two transitions, a bridge and stingers) landed on the beat grid, 0 frames
  off. Loops stayed locked over 14 passes.
- **End to end:** scenario captures match the offline render of the same
  pack files with no drift (0 frames of local lag in every 4-second window).
  Where no fade is running, the output is identical to the reference. Over
  whole scenarios the residual is -70 dB (test fixture) and -59 dB (a 30-stem
  orchestral theme, two scenarios). Windows where a fade is running sit
  at -48 to -76 dB, because Godot applies volume per 512-frame mix step at
  frame times rather than on the offline mixer's block grid.

## Import settings

The defaults work: no trim, no normalize, and QOA compression. With QOA,
starts and loop points stay sample-exact; it is lossy, as any compression
is. For bit-exact audio, set *Compress → Mode* to *Disabled* on the pack's
WAVs. Don't enable **Trim**: it would remove the pre-roll silence that
timing depends on. Don't **force a max rate** below the pack's sample rate.

The `masters/` folder of a pack carries a `.gdignore`, so Godot doesn't
import the 24-bit masters.

## Limits

- **Mix rate.** Set *Audio → Driver → Mix Rate* to the pack's rate (48000).
  Where the device forces another rate (CoreAudio follows the device),
  stems stay locked to each other and the starts are bookkept with the
  resampler's own fixed-point step. That was verified on the dummy driver
  at 44.1 kHz, not on hardware.
- **Hitches** longer than the pre-roll (195 ms) make a start late: it seeks
  in, in phase, ramps in over one mix step, and its attack is lost.
- **Web exports** are untested. Without threads the web audio path doesn't
  run the same mixer, and timing may be coarser.
- **Untested platforms:** Windows, Linux, Android, iOS, consoles.
- **Tree pause:** the music runs with `PROCESS_MODE_ALWAYS`, so pausing the
  scene tree doesn't pause it. Call `pause()`.

## The previewer

`godot --path godot -- --pack=/path/to/pack` opens a pack in the previewer
(`demo/`). It is built on this API alone. With no `--pack`, it reopens the
last pack. F1 lists the keys.
