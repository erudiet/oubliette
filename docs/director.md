# Director

The director decides **when** the music acts on what the game asks for. The
transition rules (`theme-format`, *Transitions*) decide **how**. This page is
the specification. The TypeScript implementation
(`packages/engine/src/adaptive/director.ts`) and the Godot addon
(`godot/addons/oubliette/director.gd`) both follow it, and both must reproduce the test vectors in `test/director/vectors/`.

The director is a pure, deterministic function:

> (theme, timed game events) → timeline of actions

It reads only what a pack's `manifest.json` carries, so a game and the
offline audit make the same decisions from the same input.

## Settings

Per state, under `states.<name>.director`:

| field | default | meaning |
|---|---|---|
| `priority` | 0 | whole number; higher is more urgent. A request for a higher-priority state is a **rise**, for a lower one a **fall**, for an equal one a **lateral** move |
| `minBars` | 0 | bars this state must have played (counted from its arrival) before a fall may leave it |
| `linger` | 0 | seconds the game must have wanted something lower before a fall starts |
| `fallTo` | none | an intermediate state to fall to first, used when it sits above the requested state |
| `enterDelay` | 0 | seconds a rise toward this state must persist before it is acted on |

On a one-shot state, `next` is the state it hands over to when it ends and
the game has asked for nothing else. `"*"` means "whatever the game wants
then", or the start state if the game still wants the one-shot.

Per layer of a state, under `states.<name>.layers.<layer>`:

| field | default | meaning |
|---|---|---|
| `intensity` | `[0, 1]` | the range of smoothed intensity in which the layer is on |
| `fadeIn`, `fadeOut` | 2, 2 | beats its switch on or off fades over, from the switch's boundary. 0 is a hard cut |
| `at` | `"now"` | the boundary of the playing state's grid a switch waits for: `now`, `beat`, `bar` or `phrase` |
| `enterCue`, `exitCue` | none | a stinger played with the switch on (off), its landing on the switch's boundary |

Per cue, `cooldown` is the number of seconds after a cue starts before it
may play again. It defaults to the director's `stingerCooldown` for a
stinger and to 0 for a bridge.

Theme-wide, under `director`:

| field | default | meaning |
|---|---|---|
| `start` | first state | where the theme begins |
| `intensityRise` | 0.5 | units per second the smoothed intensity may rise (0 to 1 in 2 s) |
| `intensityFall` | 0.08 | units per second it may fall (1 to 0 in 12.5 s) |
| `hysteresis` | 0.05 | how far intensity must leave a layer's range before the layer switches off |
| `stingerCooldown` | 25 | default cooldown of every stinger, in seconds |

Starting values for a fantasy theme:
- combat: `linger` 8–12, `minBars` 2 phrases, `fallTo` tension.
- tension: `linger` 6, `minBars` 1 phrase.
- victory and defeat: a one-shot priority above combat, so they interrupt
  it.

`adaptive-music` explains why.

## Game inputs

Each input carries a time.

- `request(state, force?)`: the state the game wants. It is a level, not an
  edge: it stays the target until the next request.
  - Repeating the current target changes nothing, except that it sets or
    clears `force`.
  - `force` skips the director's rules (see *Force*). The transition rule
    still decides the boundary.
- `intensity(x)`: the target intensity, from 0 to 1.
- `fire(cue)`: play a stinger on the next beat, subject to its cooldown.

## Rules

`current` is the playing state. Once a transition is committed, `current` is
its destination.

1. **Target is current.** Cancel any fall clock and any pending transition.
2. **Rise** (the target has higher priority). Once the request has persisted
   for the target's `enterDelay`, schedule current → target at the boundary
   its transition rule names. No minimum time applies to rises.
3. **Fall** (the target has lower priority).
   - The fall clock starts when the target last dropped below current. It
     resets when the target is current or higher again.
   - The fall happens once the clock has reached `current.linger` **and**
     current has played `minBars`. It goes to `current.fallTo` if that is set
     and sits above the target in priority, otherwise to the target.
   - On arrival the rules run again from scratch for the new state, and its
     own linger counts from its arrival. A staged fall therefore takes the
     sum of the lingers.
4. **Lateral** (same priority, different state). Schedule at once, under the
   transition rule.
5. **Pending and committed.**
   - A scheduled transition whose audio has not started can be cancelled or
     replaced when the target changes so that it no longer applies. "Not
     started" means before the boundary, the over-bridge's start or the
     stinger's start, whichever is first (`audioStart`).
   - From `audioStart` on, the transition is committed and runs to
     completion. The rules then apply from the destination.
6. **One-shots.**
   - A higher-priority request interrupts a one-shot, under rule 2.
   - Any other request is remembered. It is resolved at the one-shot's end,
     with no linger: the one-shot hands over to the target if the game wants
     another state, otherwise to `next`.
   - The handover leaves at the end of the body (`leave` is forced to
     `loop`), with the other settings of that move's transition rule.
7. **Cooldown.**
   - A bridge or stinger still cooling down at the moment it would start is
     skipped, and the transition goes ahead without it.
   - `fire` on a cooling stinger is dropped.
8. **Intensity.**
   - The smoothed intensity moves toward the target, by at most
     `intensityRise` per second upward and `intensityFall` per second
     downward.
   - A layer switches on when the smoothed value enters its range.
   - It switches off only when the value leaves the range by more than
     `hysteresis`.
   - Switching drives the layer's `fadeIn` or `fadeOut`. Layers are on or
     off with fades, never mixed in proportion.
9. **Layer switches on a boundary.**
   - A layer with `at` other than `now`, or with a cue for the switch, does
     not switch when intensity crosses its threshold. The director **plans**
     the switch for the next `at` boundary of the playing state's grid, and
     the fade starts on that boundary.
   - With a cue, the boundary is the first one the cue can still reach: the
     cue starts `landing` before it, never in the past. The cue plays
     exactly like a transition's stinger.
   - A cue that is cooling down is skipped, and the switch is planned again
     without it. A skipped cue never blocks or delays the switch.
   - A planned switch can be cancelled until its cue starts (or, without a
     cue, until its boundary). If smoothed intensity crosses back before
     then, with the same hysteresis as rule 8, the switch is dropped and the
     layer stays as it was. Once committed, it completes; the opposite
     switch is then planned by the same rules.
   - A state transition that commits drops the source's planned switches.
     The destination's layers are decided at arrival, as in rule 8, with no
     enter cues.

## Decisions the rules leave open

These are fixed here, and both implementations follow them.

- **Ticks.**
  - The director decides once per mix block: at frames 0, 512, 1024 and so
    on, at the pack's sample rate.
  - An event at `t` seconds has frame `round(t × sampleRate)`. It is applied
    at the first tick at or after that frame.
  - Clocks (`linger`, `enterDelay`) count from the event's own frame, not
    from its tick.
  - Within a tick the order is fixed:
    1. commit a pending transition whose `audioStart` has come
    2. start the cues of planned layer switches whose cue start has come,
       and complete those whose boundary has come
    3. arrive at a destination whose start has come
    4. apply the tick's events in time order (ties in file order)
    5. smooth intensity by one block
    6. switch or plan layers (in the state's layer order)
    7. apply the rules
  - If the rules schedule a transition whose audio starts on this tick, it
    commits on this tick.
- **During a committed transition** (from `audioStart` until the destination
  starts), the rules and layer switching pause. Events still update the
  target and the fall clock, which is measured against the destination. The
  rules run again at arrival.
- **On arrival** the fall clock restarts at the arrival frame if the target
  is below the new state. Layers start on if the smoothed intensity is inside
  their range (no hysteresis), at full level. The transition's own fade-in
  covers them.
- **The fall clock keeps running** while the target moves between two
  states that are both below current. Only reaching current's priority or
  higher resets it.
- **A pending rise is cancelled** when the target changes to a different
  state, including a higher one whose `enterDelay` has not passed yet. The
  new rise waits for its own delay.
- **Lateral moves ignore `enterDelay`.**
- **`minBars` counts from arrival**, in the state's own bars, even when it
  was entered in sync.
- **A one-shot consumes its request.** When a one-shot hands over while the
  game still wants it, the target becomes the handover's destination. The
  game must request the one-shot again to hear it again.
- **`next: "*"`** goes to the start state when the game still wants the
  one-shot. If the start state is that one-shot, validation rejects it.
- **Cues that do not fit.** A cue whose start would be in the past (an
  over-bridge longer than what is left of a one-shot) is skipped with the
  reason `no room`.
- **Re-planning after a skip.**
  - Cooldown is checked at the frame the cue would start.
  - After a cue is skipped, the move is planned again without it. A dropped
    over-bridge can bring the boundary closer; a dropped between-bridge
    starts the destination at the boundary.
- **`fire`** lands the stinger's landing on the first beat of the playing
  state's grid where the stinger can still start on time. During a committed
  transition, the playing state is the source until the destination starts.
- **Force.**
  - A forced request goes straight to the target. It bypasses priority,
    `enterDelay`, `linger`, `minBars` and one-shot protection.
  - It cannot cut a committed transition short.
  - It lasts until the next request, forced or not.
- **Unknown states** in a request are an error, not a no-op.

### Planned layer switches

- **What is planned.** A layer whose `at` is `now` and that has no cue for
  the switch switches on the tick that decides it, with a single `layer`
  action, as rule 8 always did. Every other switch is planned: a
  `layer-plan` action, then a `layer` action on its boundary (or a
  `layer-cancel`). A planned switch whose boundary is the deciding tick
  itself completes on that tick.
- **The boundary** is found exactly as a transition's `leave` finds its
  own, on the playing state's grid, counted from where the state started
  (including a sync entry's offset). A position exactly on a boundary is
  that boundary. `at: "now"` with a cue makes the boundary the cue's landing:
  the cue starts at once.
- **Reaching a boundary with a cue.** The director asks for the first
  boundary at or after `now + landing`, so the cue starts at or after the
  deciding tick. One-shots have no boundary after their end: a cue that
  cannot land before it is skipped with `no room`, and a switch without a
  cue that has no boundary left switches at once.
- **Cooldown** is checked twice: when the switch is planned (at the frame
  the cue would start), and again when that frame comes, since a `fire` or
  another switch may have played the cue meanwhile. Skipped at planning, the
  switch is planned again without the cue and can take an earlier boundary.
  Skipped at its start, the switch keeps its boundary, goes on without the
  cue, and is cancellable again until the boundary. Either way a `skip`
  action with `via: "layer"` and the switch's `id` records it.
- **Judged against where it is heading.** While a switch is planned, rule 8
  is applied as if the layer were already in its planned state: a planned
  switch on is cancelled when intensity leaves the range by more than
  `hysteresis`, a planned switch off when intensity is back inside the
  range. Each layer has at most one planned switch.
- **Committed.** A switch commits when its cue starts. A switch with no cue
  commits on its boundary, so "until the boundary" means up to the last tick
  before it. When intensity crosses back after commit, nothing happens until
  the switch is done; on the next tick the opposite switch is planned.
- **Two switches, one cue.** Layers crossing on the same tick each plan
  their own switch. Two cues starting on the same frame both play, unless
  they are the same cue: it plays once, and the second switch shares it
  (committed, with no second `cue` action). This also holds when a
  transition or a `fire` starts the same cue on the same frame. The same cue
  wanted for different frames inside its cooldown plays for the first; the
  second switch goes ahead without it.
- **Transitions.** A transition that is scheduled but not committed leaves
  planned switches alone. When it commits (`audioStart`):
  - switches not yet committed are dropped, with `layer-cancel` at the
    commit frame and the reason `the state is changing to <dest>`
  - a committed switch whose boundary comes before the destination starts
    completes, under the source's fade-out
  - a committed switch whose boundary does not is dropped too; its cue has
    already started and plays out
  - while the transition is committed no new switches are planned (as
    layers already pause, rule 8). The destination's layers are decided at
    arrival, with no enter cues.
- **The id** of a planned switch comes from the same counter as the
  transitions' ids.

## Actions

The director returns its actions in the order it decides them, tick by
tick. An action's `frame` is when it acts: mostly the deciding tick, but a
transition's stinger can start after its commit, and a planned layer switch
is reported on the first tick at or after its boundary with the boundary's
own frame, so it can be up to one tick (511 frames) earlier than the
actions decided before it on that tick. A player that runs the director
ahead of its mixer (see *Running it live*) by more than a tick never misses
one.

| `type` | fields | when |
|---|---|---|
| `enter` | `state`, `offset`, `layers` (names on at entry) | the state's clock starts: frame 0, then every arrival |
| `schedule` | `id`, `from`, `to`, `why` (`rise` `fall` `lateral` `handover` `force`), `plan`, `skipped` | a transition is decided |
| `cancel` | `id`, `from`, `to`, `reason` | a pending transition no longer applies |
| `commit` | `id`, `from`, `to` | its audio starts (`plan.audioStart`) |
| `cue` | `cue`, `kind`, `via` (`transition`, `fire` or `layer`) | a bridge or stinger starts |
| `skip` | `cue`, `reason` (`cooldown`, `no room`, `not a stinger`, `no such cue`), `via`; `id` of the layer switch when `via` is `layer` | a cue that will not play |
| `layer` | `state`, `layer`, `on`; `id` when the switch was planned | a layer switches; its fade starts at `frame` |
| `layer-plan` | `id`, `state`, `layer`, `on`, `at`, `boundary`, `cue` (`{cue, start}`, when one plays), `skipped` (`[{cue, reason}]`) | a layer switch is planned for `boundary` |
| `layer-cancel` | `id`, `state`, `layer`, `on`, `reason` | a planned switch is dropped: `intensity crossed back`, or `the state is changing to <dest>` |

`plan` gives absolute frames: `boundary`, `destStart`, `destOffset`,
`audioStart`, `sourceExits`, `sourceFadeFrames`, `destFadeFrames`, and
`bridge`/`stinger` as `{cue, start}`. It also gives `leave`. The mixing
rules for a plan are in `docs/conductor.md`.

## Scenarios: proving a theme does not thrash

`oubliette audit` plays scenarios through the director, renders each one to
`scenario-<name>.wav` with the conductor's mixing rules, and reports:
- its timeline (`--timeline` prints it)
- the number of state changes and the entrances of each state
- the stingers and bridges played and the cues skipped
- the transitions cancelled
- the shortest completed stay in any state

The audit flags a render that clips, and a looping state that **fell** less
than a phrase after it was entered. A stay ended by a rise, a lateral move, a
force or a one-shot's handover is never flagged: the game asked for more, and
the music must follow. The opening state left by the first threat is the
common case.

Every theme runs the built-in scenarios between its lowest- and
highest-priority looping states. Ties go to the start state, then to file
order.

- **flicker**:
  - the threat appears at 4 s and vanishes at 7 s
  - it reappears at 12 s for a 20 s fight
  - 6 s of quiet
  - a second fight from 38 s to 48 s
  - nothing for 40 s
- **short-fight**: one 4 s fight.
- **swell**: intensity moves while transitions are under way. The calm
  state swells from 0.1 to full at 4 s, the fight is asked for at 5 s (mid
  swell), intensity drops to 0.2 at 22 s during the fight, calm is asked for
  at 30 s, and intensity rises to 0.9 at 40 s (while the fall is pending)
  and drops to 0.1 at 56 s. Layers switch on the same ticks they would in
  the game, including during the transitions' fades.
- **fight-then-<one-shot>**, if the theme has a one-shot (for example
  `fight-then-victory`): a 30 s fight ending in it, after which the game
  wants the calm state.
- **ladder-<state>**, for every looping state with more than one layer
  whose ranges have a threshold inside 0..1: the state alone (`start` is the
  state), intensity stepped from 0 up through every threshold to 1 and back
  down to 0. Each step goes `hysteresis` + 0.02 past its threshold and is
  held long enough to ramp there, wait for the slowest `at` plus the longest
  cue landing, and finish the longest fade, plus a second. The audit lists
  each switch with the time it was decided, its boundary, its cue and how it
  ended; listen to `scenario-ladder-<state>.wav` for how each entry sounds.
  A ladder exists even for a theme with one looping state.

The audit's per-move renders (`<a>__<b>.wav`) hold intensity at 1 so seams
compare like with like. Intensity changes are covered by the scenarios,
which render every layer switch the director makes.

A scenario may name the state it `start`s in (default the theme's
`director.start`). A theme adds its own scenarios with the same shape, and
they can override a built-in by name:

```json
"scenarios": [
  { "name": "ambush", "duration": 30, "intensity": 0.2, "events": [
    { "at": 0, "request": "explore", "intensity": 0.2 },
    { "at": 5, "fire": "hit" },
    { "at": 10, "request": "combat", "intensity": 1 },
    { "at": 16, "request": "explore", "intensity": 0.3 }
  ] }
]
```

What to look for:
- In `flicker`, the fight state should be entered **twice at most**, and the
  lulls of 3 and 6 s should not bring the calm state back.
- In `short-fight`, the calm state should return once, not bounce.
- No state should fall away before a phrase is out.

If they fail, raise `linger` and `minBars`, add a `fallTo` step, or give the
fight an `enterDelay` against false alarms.

## Running it live

The function above is what both implementations compute. A player that runs
it against a live game adds three decisions of its own, which the Godot addon
makes as follows:

- **Lookahead.** The player runs the director 2048 frames (43 ms at 48 kHz)
  ahead of the mixer, so that every start the director decides is known
  before its file must be started. A game event is stamped with the mixer's
  frame when it arrives. It is applied at the first tick the director has
  not run yet, so a live request reaches the director at most 43 ms plus one
  tick late. Scenario events carry their own frames, so a scenario played
  live makes exactly the decisions the audit made.
- **Pause.** The director's clock stops with the music. Ticks, linger and
  cooldowns count music time, not wall time.
- **Bypass** (for auditioning). Every request acts as a force that never
  expires: the rules are skipped, and the move happens at the next boundary
  its transition allows. One-shots still hand over when they end. Bypass is
  not part of the function above, and no vector covers it.

## Test vectors

`test/director/vectors/*.json` holds one file per rule (some rules have
several). Rule 9's are named `layers-*`:
a quantised entry and exit (`layers-at-bar`), an entry under a landing cue
(`layers-enter-cue`), a switch cancelled before commit (`layers-cancel`), a
cue skipped for cooldown (`layers-cue-cooldown`), and a transition that
drops a planned switch (`layers-transition`). Each file is self-contained:

```jsonc
{
  "name": "rule3-staged-fall", "rule": 3, "description": "...",
  "theme": { /* a manifest theme entry: samplesPerBeat, beatsPerBar, phraseBars, states, cues, transitions.moves, director */ },
  "input": { "sampleRate": 48000, "duration": 16, "intensity": 0, "start": "calm", "events": [{ "at": 2, "request": "calm" }] },
  "expected": [ /* the actions, in order */ ]
}
```

An implementation passes when its actions equal `expected` exactly. Key
order within an object does not matter, and absent optional fields are
absent.

`test/director/make-vectors.mjs` regenerates the files. It first checks
each vector against the behaviour its rule describes, so a change in the
director can't quietly rewrite the expectations.
