# Choosing instruments

Start with the jobs the music needs at its quietest. A low pulse, changing harmony and a tune can be
two hands on one instrument. Split them into tracks when they need different sounds or mix settings,
and into layers when the game should be able to fade them independently.

## Cast a part

Use `oubliette presets <family-or-tag>`, then `presets <name>` for range,
controls, availability and kit lanes. Add `--json` for the patch, including any effects already in it.
Run `oubliette check-samples` for a sampled band. A present map can still point to missing recordings.

| What matters in the part | Try | Check before writing the rest |
|---|---|---|
| A long evolving sound, a deliberately synthetic solo, a tuned drum | Synth, e.g. `preset:hollow-pad`, `preset:steady-oboe`, `preset:timpani` | Let the longest chord cross a loop. Check the modulation returns and the release clears on exit. |
| A bow changing direction, a reed attack, a different take on each hit | SFZ, e.g. `preset:violins-sustain` or `preset:violins-spiccato` | Compare short and sustained articulations at the intended velocity. Check the range after transposing. |
| A sampled choir | SoundFont, e.g. `preset:choir-cathedral` | Check the bank and FluidSynth, then listen to sustained vowels against the hall. |
| Many hits that enter and leave together | Kit, e.g. `preset:kit-march` | Read the lane names for this kit. `s` is a field snare here and a rattle on `preset:kit-rite`. Hits normally play out regardless of written duration. |

If a sample is silent, check render warnings before changing gain. If the gesture matters more than the
recording, try a synth in the same register. For example, give `preset:steady-choir` the chord and let
`preset:host-cantor` sing the moving line. If the sound itself is essential, identify the missing
library. The `find-sounds` skill can scout alternatives when requested.

## Give a keyboard chord weight

Try one change at a time against the same phrase and seed.

- **Warmth.** Start with `preset:poly-juno-pad`. Its pulse and chorus already move. Try a bare fifth
  behind the tune and add the third only when it has room. Check the octave below for clashes with bass.
- **Breadth.** Let `preset:solina-strings` hold a common upper note while the bass changes. For an
  inline synth, small amounts of `analog.slop` vary the voice cards and `voicePan` spreads the chord.
  Keep a clear centre by leaving the bass narrow.
- **Height.** `preset:shimmer-pad` already has an octave-shifting reverb. Test the outgoing tail before
  increasing its send. For a more abrupt accent use a short low fifth on `preset:epic-synth-brass`.
- **Clarity.** Lower the bed's `brightness` if it offers that control. If the lead still disappears,
  change the voicing or the timing. A second unison synth can make the collision louder.

Set only controls shown for that preset. Patch fields such as `analog` belong inside an inline synth
when designing a new sound. See [Patches and preset controls](theme-patches.md) for the distinction.
Render the state with both the shortest and the longest notes, then check [Mixing](mixing.md).
