# Adaptive music

How to compose a theme that changes with the game and still sounds like one piece of music. Read this before
writing any notes; `theme-format` is the reference for the file itself and `fantasy` for what the states sound
like.

The game can ask for a change at any moment, and it will ask at the worst one. Adaptive writing is the craft of
making every moment a good one to leave from and every state a good one to arrive in. Two things go wrong when
that craft is missing, and this document exists to prevent both:

- **Bad seams**: a transition that sounds like two recordings spliced together.
- **Flip-flopping**: the music lurching between calm and combat every few seconds because the game state
  flickers.

## The model

- A **theme** is one place or faction in several moods. It has one tempo, one tonic, one time signature, one
  phrase length and one set of instruments. These never change inside a theme.
- A **state** is one mood: a loop (explore, tension, combat, boss) or a one-shot that hands over when it ends
  (victory, defeat).
- A **layer** is a stem inside a state. Each has an **intensity** range where it is heard. The game moves
  intensity continuously from 0 to 1 and layers fade in and out with it. This is the vertical axis: fast,
  seamless, reversible.
- A **transition** moves between states. This is the horizontal axis: it waits for a musical boundary, then
  swaps. It may carry a **bridge** (a one-shot that connects the two states) and a **stinger** (a one-shot that
  marks the landing).
- The **director** is the logic in the game that decides when to act on what the game asks for. Its timing
  rules ship with the theme, so they are part of the composition.

Prefer the vertical axis. A change of intensity cannot produce a bad seam; a change of state can. Use a state
change only when the music must become something a layer cannot make it: a different mode, a different
ostinato, a different pulse.

## Design the theme before writing notes

Do these in order. Each ends when its last sentence is true.

1. **List the states and what the game does in each.** For a first theme: explore, tension, combat, victory.
   Add boss, town, dungeon or defeat only when the game has them. Done when every state has one line saying
   what the player is doing while it plays.
2. **Fix the grid.** Tonic, tempo, time signature, phrase length (4 bars unless the material demands 8). Choose
   the tempo for the fastest state and write the slow states in long note values; see `fantasy`. Done when the
   four values are written at the top of the theme.
3. **Write the harmonic plan**: one chord (or one bass note) per bar for each looping state, phrase by phrase.
   Apply the phrase rule below. Done when every phrase of every loop starts on the tonic and ends on a chord
   that leads to it.
4. **Draw the transition map.** Every ordered pair of states the game can actually produce, with its boundary,
   bridge and stinger (see Transitions). Done when each pair has a row and no pair relies on the default by
   accident.
5. **Assign layers and their intensity ranges** for each state (see Layers). Done when each state has an
   intensity ladder you can read out loud as a sentence: "bed alone, then the harp, then the tune, then drums".
6. **Set the director values** (see Flip-flopping). Done when the fall-back path from the most intense state
   to the calmest is written and passes through every state in between.

Only then write notes.

## The phrase rule

Every phrase of every looping state begins on the tonic chord and ends on a chord that wants to go to it.

A transition leaves at a boundary (a bar or a phrase) and the destination enters at its own start. With this
rule, whatever boundary the director picks, the source is on a chord that resolves and the destination opens
with the resolution. The listener hears a cadence, which is the most ordinary event in music, instead of a
splice.

- **Phrase endings**: VII, v or V, iv or IV, bII in phrygian; or a bare fifth on the dominant. Thin the texture
  in the last bar (drop the melody to a held note, leave the last beat of the ostinato empty) so there is room
  for a bridge or a stinger to speak over it.
- **Phrase beginnings**: the tonic in the bass on beat 1, in every state. Mode can differ between states; the
  bass note cannot.
- **Bars inside a phrase**: free. But if a transition leaves on "next bar" instead of "next phrase", every bar
  must also be leavable: keep a common tone (the tonic or the fifth) sounding somewhere in every bar, so any bar
  can fall onto the destination's tonic without a clash.
- **Melodies end before the phrase does.** A tune that is still mid-gesture at the phrase boundary gets cut by
  a phrase transition. Finish the melodic idea by beat 3 of the phrase's last bar, or let it be a held note.

## Layers

Each layer is heard alone at some intensity and with everything else at another.

- **Every layer is complete music by itself.** The lowest layer alone must be a satisfying, if sparse, piece:
  a bed with harmonic motion, not a held note. Each further layer adds one function (see `fantasy`: one melody,
  one bass, one ostinato, one drum pattern).
- **Order layers by how safely they can appear mid-phrase.** Beds and drones first (they can fade in anywhere),
  then ostinati and arpeggios (any bar), then percussion (any bar), then melody last and with the slowest fade,
  because a tune that fades in halfway through is the most noticeable entry.
- **Overlap the ranges.** Three to five layers per state, thresholds spread across the range (for example 0,
  0.25, 0.5, 0.75) so that a small change in intensity changes one layer, not three.
- **A layer can also leave.** Give a calm-only layer (a solo flute, a music box) an upper limit so it bows out
  when the drums arrive. This is how one state covers two moods without a transition.
- **Write for the sum.** At full intensity every layer plays at once. Check the full mix for register
  collisions and for loudness; then check the lowest layer alone, which is what plays most of the time.
- **Fade times follow function**: beds 2–4 bars, ostinati and percussion 1–2 beats in and 1 bar out, melody 1–2
  bars in and 2 bars out. Fast in, slow out, so a brief spike of intensity adds energy immediately and removes
  it gracefully.

## Transitions

For each pair of states choose four things.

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

**How the source leaves.** Two ways, and a theme should use one throughout:

- **Ring out** (`fadeOut: 0`, `fadeIn: 0`): the source stops playing on the boundary and its releases and hall
  ring on; the destination starts on the same downbeat at full level. It sounds like an ensemble that turns the
  page together. Nothing is ever at half level, so there is no crossfade to hear. It is exact on a bar line and
  it asks the writing to be right: the phrase rule decides what chord the source stops on, and the
  destination's first bar must be a real entrance, not a pad fading up.
- **Fade** (`fadeOut` of 1–8 beats): the source keeps playing its next bars while it fades. Use it only where
  the source has no bar line worth stopping on.

With ring-outs, write for the stop: a bed's last chord of any bar may be the last thing heard, so keep every bar
ending on a sonority that can ring over the destination's tonic (see the phrase rule), and give the destination
something on its first downbeat.

**What covers the seam.** A ring-out needs no cover, but a rise in urgency still wants an announcement, and a
faded exit needs one unless the source is quiet:

- **Bridge over the source's last bar** (`bridgeMode: "overlay"`): a riser, a `timpani-roll`, a `swell-cymbal`, a drum fill or a rising
  string run that starts one bar (or one beat, for a next-beat exit) before the boundary and peaks exactly on
  it. Use for every rise in urgency. It tells the listener the change is intended before it happens. The
  bridge's length is added to the wait: the director starts the bridge at once and leaves at the first
  boundary after it has played. Keep an overlay bridge to one bar, and to one or two beats when the game needs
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
whole theme under `director`. `theme-format` lists the fields.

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

- **Write a tension state and make it the way down.** Tension is combat's aftermath as well as its approach:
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

## Loops

- **Length**: explore 16–32 bars (it plays for minutes; short loops grate), tension 8–16, combat 8–16, boss 16.
  All whole numbers of phrases.
- **Close the loop in the writing.** The last bar must lead to the first as naturally as any bar leads to the
  next: by the phrase rule it ends on a chord that resolves to the first bar's tonic.
- **Notes may ring across the loop point.** A loop is rendered as several passes and the last one is kept, so
  whatever still sounds at the loop's end (a release, a reverb tail, a note written longer than the bars that
  remain) is already there under the first bar. A pad or drone that should never break is written as
  overlapping notes, the last of which runs past the end.
- **Anything that moves must return.** An automation lane ends on the value it started with. A crescendo across
  the whole loop makes a cliff at the seam; build to the middle and come back, or build to the last phrase and
  let the first bar be the release.
- **Avoid a signature event on bar 1**, such as a cymbal crash or a gong. It marks every repetition and makes
  the loop length audible. Entrances are a stinger's job.
- **Vary the second half.** In a 16-bar loop, bars 9–16 restate bars 1–8 with one thing changed (a
  countermelody, an octave, a different bass note under the same tune), so the ear gets a larger form.

## Check before export

Run the audit and read every row. A theme is finished when all of these hold:

- Every loop stem passes the seam check, alone and in the full mix.
- Every layer's ring-outs continue its loop (the audit's `ring-outs` rows say `ok`), and none still rings where
  it ends.
- Every transition in the map has been rendered, and for each: no click at the seam, the level step across it
  is under 6 LU unless a stinger is covering it on purpose, and no bridge or stinger tail is cut short.
- The lowest layer of each state, alone, has harmonic motion and sits no more than 10 dB below that state's
  full mix (`balance` prints this).
- Calm states sit 3–5 LU under combat. Export brings every state to the pack's loudness target, so this is set
  with the state's `loudness` offset; without it explore is as loud as battle.
- The `flicker` scenario contains one combat entrance, not three, and no stay shorter than a phrase that ended
  in a fall.
- Each stinger and over-bridge has been auditioned over at least two different bars of each source state it
  can fire in.
