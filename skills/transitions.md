# Transitions and director timing

For each reachable move, choose the exit boundary, entry position, source tail and any cue.
Use [transition fields](theme-format.md#transitions) to encode the move.
If the music keeps restarting, go to [Flip-flopping](#flip-flopping).
For the exact scheduling rules and custom audit scenarios, read `docs director`.

**When to leave.** Rising in urgency, leave sooner; falling, leave later.

| change | `leave` | why |
|---|---|---|
| calm to tension | `bar` | tension should arrive almost unnoticed |
| anything to combat or boss | `beat` or `bar` | the player was just attacked; a four-bar wait reads as lag |
| combat to tension or calm | `phrase` | nobody is in a hurry; a phrase ending gives a real cadence |
| anything to victory or defeat | `beat` | the fight is over now |
| between sibling states (two combat intensities, day and night) | `bar`, with `enter: "sync"` | they share a harmonic plan, so swap in place |
| one-shot to the state after it | its end | automatic, through the state's `next` |

**Where to enter.** At the destination's start (`enter: "start"`), always, unless the two states were written
as siblings with the same length and the same chord in every bar (`enter: "sync"`). Entering mid-loop into an
unrelated state lands on an arbitrary chord.

## Ring out or fade

- **Ring out** (`fadeOut: 0`, `fadeIn: 0`): the source stops playing on the boundary and its releases and hall
  ring on; the destination starts on the same downbeat at full level. It sounds like an ensemble that turns the
  page together. Nothing is ever at half level, so there is no crossfade to hear. It is exact on a bar line and
  it asks the writing to be right: the phrase rule decides what chord the source stops on, and the
  destination's first bar must be a real entrance, not a pad fading up.
- **Fade** (`fadeOut` of 1–8 beats): the source keeps playing its next bars while it fades. Use it only where
  the source has no bar line worth stopping on.

With ring-outs, write for the stop: a bed's last chord of any bar may be the last thing heard, so keep every bar
ending on a sonority that can ring over the destination's tonic (see [the phrase rule](adaptive-music.md#the-phrase-rule)), and give the destination
something on its first downbeat.

## Bridges and stingers

Use a cue to announce a change or cover an audible seam. Leave space for the cue on both sides.

- **Bridge over the source's last bar** (`bridgeMode: "overlay"`): a riser, a `timpani-roll`, a `swell-cymbal`, a drum fill or a rising
  string run that starts one bar (or one beat, for a next-beat exit) before the boundary and peaks exactly on
  it. Allow time for the whole bridge before the exit boundary. Keep an overlay bridge to one bar, and to one or two beats when the game needs
  the change to feel instant.
- **Bridge between the states** (`bridgeMode: "between"`): one or two bars of connective music that belongs to neither. Use when mode or
  texture changes so much that even a cadence feels abrupt, typically combat down to explore: a held chord
  thinning out, a falling horn phrase, a harp glissando. The destination starts when the bridge's bars end.
- **Stinger on the landing**: a single hit on the destination's first downbeat (`hit-doom`, `drum-gran-cassa`
  with `cymbal-crash`, a `gong-temple`, a brass stab). It masks whatever discontinuity is left and its tail
  glues the two states together. Use with an over-bridge for the big entries (combat, boss).
- **Fades**, when a move does not ring out: the source fades out over 1–2 beats after the boundary for rhythmic
  material and 1–2 bars for beds. The destination enters at full level on its downbeat when a stinger or bridge
  covers it, and fades in over a beat or a bar when nothing does.

**Bridges and stingers must work over any chord of the source.** A bridge laid over the source's last bar does
not know which bar that is unless the exit is on a phrase boundary. So write over-bridges and stingers from
material that cannot clash: unpitched percussion and noise, the tonic alone, the tonic and fifth, or a
chromatic run that ends on the tonic. Keep thirds, and anything that spells a chord, for bridges that play
between states.

**Tails.** Every bridge and stinger ends with a tail (its reverb and release) that rings over the destination.
Write the last note so its ring is part of the effect, and end it on the tonic or on unpitched sound.

## Flip-flopping

The game's notion of "in combat" flickers: an enemy loses sight of the player, the last wolf dies while two
more are on their way, the player steps out of a room and back in. If the music follows every flicker it
restarts the combat intro four times in a minute. The cure has two halves and a theme needs both.

**In the director values.** These ship with the theme: per state under `states.<name>.director`, and for the
whole theme under `director`. See [director settings](theme-format.md#director).

| rule | field | starting value | what it prevents |
|---|---|---|---|
| a state outranks the calmer ones | `priority` | explore 0, tension 1, combat 2, boss 3, victory 4, defeat 5 | (it defines "rise" and "fall" for the rules below) |
| rise immediately, at the next boundary | the transition's `leave` | `beat` or `bar` | lag on attack |
| minimum stay before falling | `minBars` | 2 phrases for combat and boss, 1 for tension | a fight that ends in three seconds dragging the music in and out |
| how long the reason for a state must be absent before falling | `linger` (seconds) | 8–12 for combat, 6 for tension | the lull between two waves reading as "combat over" |
| fall one step at a time | `fallTo` | combat falls to tension, tension to explore | the lurch from full battle to birdsong |
| stinger cooldown | `director.stingerCooldown` (seconds) | 20–30 | the same hit announcing every skirmish |
| intensity rises fast and falls slowly | `director.intensityRise`, `intensityFall` (per second) | 0.5 up, 0.08 down | layers pumping with every hit |

The director applies two more rules by itself: a request for the current state during the linger cancels the
fall, and a one-shot plays out unless a state of strictly higher priority interrupts it (an equal one waits for
it to end). `director` is the full specification.

**In the composition**:

- **For staged falls, use tension on the way down.** Tension is combat's aftermath as well as its approach:
  the same pulse without the drums, the same mode. Falling from combat to tension is a small change; if the
  enemies return, rising from tension to combat is a small change too. The expensive transition (explore to
  combat, with riser and stinger) then happens once per encounter, not once per flicker.
- **Put the skirmish in the layers.** Inside combat, let intensity carry the ebb and flow: low intensity is
  ostinato and bass, high adds brass and war drums. A lull lowers intensity without leaving the state.
- **Make re-entry cheap.** Tension to combat needs no stinger and at most a one-beat fill; only explore to
  combat gets the full entrance.
- **Give endings an ending.** When combat is truly over (the game says so, not a timer), go to victory or to a
  between-bridge that cadences, so the music closes the fight instead of evaporating.

A theme is flip-flop-proof when this scenario sounds like one continuous piece: threat appears, vanishes after
3 s, reappears after 5 s, a 20 s fight, 6 s of quiet, a second 10 s fight, then nothing. `audit` plays it
through the theme's own director values as the `flicker` scenario and writes the result as a WAV.
