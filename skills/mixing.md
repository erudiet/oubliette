# Mixing an adaptive theme

Start with a question such as “Does the flute disappear when the drums enter?” Keep the seed, passage
and listening level fixed. Run the CLI from your music project, or use the matching MCP operations.

```sh
oubliette validate music/themes/forest.theme.json
oubliette density music/themes/forest.theme.json
oubliette render music/themes/forest.theme.json --only explore --spectrogram --out out/mix-check
oubliette balance music/themes/forest.theme.json --json
oubliette analyze out/mix-check/explore.wav
```

Substitute the theme, state and output directory. For a supplied WAV start with `analyze`. Add
`--spectrogram <file.png>` to that command for a picture. A WAV alone cannot identify the offending track.

## Locate the change

1. **Schedule.** Check `density` for notes per bar, range, polyphony and crowded octaves. Inspect the
   actual notes where two lines compete. Let the accompaniment answer in the gaps or change its octave
   before reaching for EQ. A density warning alone says nothing about relative volume.
2. **Recorded layers.** Check render warnings first. Compare `stems/<state>/<layer>.wav` under the
   render directory with `<state>.wav` over the same bars. One layer can contain several tracks and
   their reverb. The preview sums layers active at intensity 1. A calm-only solo can be missing there
   by design. Check what actually plays at 0 and in the middle as well.
3. **Balance.** `balance` covers the whole theme. Its `shareDb` compares a layer's energy across the
   entire loop with the full mix. Gated `lufs` can look high for a loud bell that sounds once and has
   a tiny share. Compare sustained layers by share and short events where they actually play.
   Investigate a foundation more than 10 dB down or a supporting layer more than 12 dB down. Check a
   sparse accent by ear before boosting it. Read `intensity` alongside the numbers.
4. **Tone and space.** Check `stereoCorrelation` and `lowStereoCorrelation` on the same passage.
   Negative correlation warrants a mono listen. If the bass thins out, isolate the wide pad or hall,
   then try less width, a higher hall low cut or less send. A bright horizontal band on the spectrogram
   can be a sustained part. Vertical lines can reveal attacks. Compare before and after the layer
   enters. A visible melody can still be masked.
5. **Level.** Track gain changes the internal balance everywhere that track plays. For a problem in one
   state, try a velocity change or local gain automation. Use state `loudness` for the intended step
   relative to the pack target. Match `--target` to the pack when comparing renders. If the peak
   ceiling forces a state below target, find the transient or stacked attacks first. Raising every
   track equally leaves the peak-to-loudness ratio unchanged. There is no master chain.

## Check the game path

Run `audit <theme> --intensity 0 --out out/audit-low` and repeat at 1 in a different directory when
a handoff changes character with intensity. Check the transition WAVs and the ladder scenarios for
looping states with multiple layers. For a level jump, compare the sounding layers on each side and
listen for the old room ringing over the new entrance. For a repeated attack check the cue, its cooldown
and the first bar of the loop. [Transitions](transitions.md) covers the exit and director choices.

After a fix, compare the same bars and recheck other states using the changed track.

## Listen and report

For a new theme, listen to one loop per state, the foundation alone, flagged transitions and the
`flicker` scenario where applicable. For a revision, focus on the affected bars. To isolate a seam,
start a few seconds before the boundary and include the tail.

```sh
ffmpeg -ss <start> -t <seconds> -i <in.wav> <excerpt.wav>
```

Give a verdict per excerpt. Distinguish what you heard from what the measurements suggest.
If playback is unavailable, give the filenames and times that would settle the remaining question.
