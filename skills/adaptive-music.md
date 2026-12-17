# Adaptive music

Use this guide to design a theme or change its structure.
For a bad seam or repeated combat entrances, go to [Transitions](transitions.md).
For the JSON fields see [Theme format](theme-format.md). For the sound see [Genres](genres.md).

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

1. **States.** Describe what the player is doing in each state. Use layers for changes that
   keep the same harmony and pulse.
2. **Grid.** Set tonic, tempo, time signature and phrase length. Try four bars per phrase.
   Choose the tempo for the fastest state and use longer note values in calmer states.
3. **Harmony.** Plan one chord or bass note per bar of each loop. Check the phrase endings below.
4. **Moves.** Map each reachable pair of states to an exit boundary, entry and optional cues.
   Check any pair that uses the default against [Transitions](transitions.md).
5. **Layers.** List what plays at each intensity threshold in each state. Check for gaps.
6. **Director.** Trace the return from the most intense state to the calmest. Test a brief
   reversal on the way down against [Flip-flopping](transitions.md#flip-flopping).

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

Check the combinations the player can actually hear, including both sides of each threshold.

- **Give the foundation a musical idea.** The lowest layer alone must be a satisfying, if sparse, piece:
  a bed with harmonic motion. Each further layer adds one function such as a melody, bass, ostinato or drum pattern.
- **Order layers by how safely they can appear mid-phrase.** Beds and drones first (they can fade in anywhere),
  then ostinati and arpeggios (any bar), then percussion (any bar), then melody last and with the slowest fade,
  because a tune that fades in halfway through is the most noticeable entry.
- **Overlap the ranges.** Three to five layers per state, thresholds spread across the range (for example 0,
  0.25, 0.5, 0.75) so that a small change in intensity changes one layer, not three.
- **A layer can also leave.** Give a calm-only layer (a solo flute, a music box) an upper limit so it bows out
  when the drums arrive. This is how one state covers two moods without a transition.
- **Write for the sum.** Check overlapping layers for register collisions and loudness. A calm-only
  layer can clash with a neighbour even when it drops out of the full-intensity mix.
- **Fade times follow function**: beds 2–4 bars, ostinati and percussion 1–2 beats in and 1 bar out, melody 1–2
  bars in and 2 bars out. Fast in, slow out, so a brief spike of intensity adds energy immediately and removes
  it gracefully.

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
- The foundation carries the harmony at low intensity. Check its [balance](mixing.md) against the full mix.
- Calm states sit 3–5 LU under combat. Export brings every state to the pack's loudness target, so this is set
  with the state's `loudness` offset; without it explore is as loud as battle.
- For combat themes, the `flicker` scenario avoids repeated entrances and premature falls.
- Each stinger and over-bridge has been auditioned over at least two different bars of each source state it
  can fire in.
