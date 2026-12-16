# Conductor mixing rules

The rules every player of an Oubliette pack follows: the Godot addon
(`godot/addons/oubliette/`), the transition audit (`packages/engine/src/adaptive/audit.ts`) and anything
written later. They are defined once in code, in
`packages/engine/src/adaptive/conductor.ts`. This page describes them in
prose, and `manifest.json` (see `pack-format.md`) carries every number they
need. Where this page and the code disagree, the code is right and this page
has a bug.

## Clock

- Time is counted in **frames** at the pack's `sampleRate` (48000 by default).
- A state's clock starts at the frame its first musical sample plays. Pass
  `n` of a loop starts at `n * frames`.
- Beat `k` of a pass is frame `round(k * samplesPerBeat)` of the pass. Bars
  are `beatsPerBar` beats and phrases are `phraseBars` bars. When
  `samplesPerBeat` is a whole number the rounding does nothing. Validation
  warns when it is not.

## Files

Every conductor file (a layer stem or a cue) is laid out like this:

```
| preRoll of silence | first pass (introFrames) | loop or body | tailFrames of ring | postRoll of silence |
                                                ^ loopStart    ^ loopEnd (exclusive)
```

Cues and one-shot states have no first pass (`introFrames` 0, no loop region).

- `preRoll` is `round(sampleRate * 25 / 128)`, which is 9375 frames at 48 kHz.
  The player starts the file `preRoll` frames before the musical start, so
  the start is sample-accurate even though the audio thread only reacts once
  per mix block. 25/128 s is exact in binary, so seeking by seconds is exact.
- `postRoll` is 256 frames of silence. Godot fades out the last 64 frames of
  a stream, and this keeps that fade off the audio.
- A looping stem's loop region is `[loopStart, loopEnd)`, with loopEnd
  exclusive. It is also written to a WAV `smpl` chunk, and Godot reads that
  end as exclusive too. While the state plays, the player loops this region.
  When the state is left with `leave: "loop"`, the last pass plays on into
  the tail instead of wrapping.
- The loop's first samples already contain the ring from the end of the
  previous pass, because the loop was rendered as repeated passes. So the
  file holds the **first pass** ahead of it: rendered from silence, ending
  exactly where the loop begins. A state started at its top plays the first
  pass, then the loop.
- The audio after `loopEnd` is the ring-out: reverb and releases. It is heard
  only on exit, whichever pass the state exits from.

## Positions

A voice is one file playing for one visit to a state (or one cue). It has a
`start` (the frame the state's frame `offset` plays) and an `offset` (0, or
the sync position). At frame `t`, with `rel = t - start + offset`, it plays
the file frame `preRoll + f`, where `f` is (`stemFrame` in the code):

- a cue or one-shot state: `rel`
- a loop voice with `offset` 0 (it started the state at its top), while
  `rel < introFrames`: `rel`, the first pass
- any other loop voice, or the same voice after its first pass:
  `introFrames + (rel mod frames)`, the loop. A sync entry, a seek, or a
  restart after a hitch all land in the loop, never in the first pass,
  unless they are the state's own top.
- once a loop that rings out exits at a boundary inside the loop: the
  boundary's ring-out, from its frame 0 (see *Ring-outs*)
- once a loop exits at its end, at `exitAt`: `introFrames + frames + (t - exitAt)`, the
  tail. This holds when it exits at the end of its first pass too. A player
  that cannot jump from the first pass's end to the tail may instead switch
  to the loop, at the same `rel`, a few mix blocks before the exit (a
  one-block crossfade) and let the loop play into the tail: the first pass's
  end and the loop's end agree to within the loop's own seam error, which
  the audit holds under -40 dB. The Godot addon does this.

`rel` is negative before the voice's start. A voice with `offset` 0 is
started up to `preRoll` frames early, inside the pre-roll's silence.

## Ring-outs

A source that is left without a fade **rings out**: it plays up to the
boundary, stops playing there, and what it had already sounded rings on at
full level under the destination, as a band that stops on a bar line does in
a hall. Nothing is faded and nothing is crossfaded.

- A move rings out when its `fadeOut` is 0, its `leave` is `beat`, `bar`,
  `phrase` or `loop`, and its source is a loop (`ringsOut` in the code). A
  one-shot rings out only when it is left at its end (`loop`): its tail
  follows its body in the file. A one-shot interrupted before its end by
  such a move fades out over one beat instead.
- What rings is not the loop's next samples, which hold notes that are never
  played. Export renders it: the layer with its held notes released on the
  boundary and nothing after it.
  - For the loop's end it is the stem's tail.
  - For a boundary inside the loop it is that boundary's region of the
    layer's `exits` file (`pack-format.md`). The boundary's position in the
    loop is `(boundary - start + offset) mod frames`; position 0 is the
    loop's end (`exitRegion`).
- From the boundary on the voice plays the region's ring-out, frame 0 on the
  boundary, at the gain it had. A layer that was switched off stays silent.
- The join is exact: the ring-out is the same render as the loop up to the
  boundary. A player that cannot switch files on a sample starts a second
  voice on the region's lead, in phase, and crossfades to it across one mix
  block before the boundary, where the two carry the same samples. The Godot
  addon does this, as it does for the tail.
- A voice still in its first pass rings out from the same regions. They were
  rendered from the loop, so in the first bar or two they also hold what
  rings over the loop point from a pass that never played. That is under
  the audit's seam threshold after a bar.
- A source with no region for the boundary (a version-2 pack) is cut across
  one mix block.
- The destination starts at its top on the same boundary, from silence, at
  full level. The mix across the boundary is the sum of the two.

## Entry ramp

A voice that starts at the top of its file starts from silence. Any other
start would begin mid-waveform:

- A voice with `offset` > 0 (a sync entry) is silent until the first mix
  block boundary at or after its `start`, and ramps in linearly across that
  block (`entryRampStart`, `entryRampGain`). That is at most 1023 frames
  (21 ms at 48 kHz) from its start to full level. Players change a voice's
  volume only at mix block edges, so the ramp is one block rather than a
  shorter one placed at the start frame. The ramp multiplies the voice's
  other gains, and the audit plays it.
- A player that starts a voice late (after a hitch, past the pre-roll) seeks
  in by *Positions* and ramps it in the same way from the next block.
- A paused player resumes with a one-block ramp up from silence. Godot does
  this itself: a stream that was faded out to pause resumes from volume 0.
- A forced move with no fade is a sync entry or a start at the top: covered
  above.

## Volume

- Every volume change is ramped **linearly across one 512-frame mix block**
  (`mixBlock`). A gain computed for frame `t` is applied at the block
  boundary `floor(t / 512) * 512`, and the ramp runs from there to the next
  block. The audit simulates exactly this.
- Fades are **equal-power**. Fading out over `F` frames, the gain at
  progress `x = (t - start) / F` is `cos(x * pi/2)`. Fading in, it is
  `sin(x * pi/2)`.
- Every file is played at its state's `gainDb` (cues at their own), which is
  already baked into the files. Players add no further gain.

## Intensity (layers)

- The game sets an intensity between 0 and 1. The director smooths it and
  switches each layer on or off (with hysteresis); see `docs/director.md`.
- A switch fades the layer in over `fadeIn` beats or out over `fadeOut`
  beats, equal-power, from the `layer` action's `frame` and from the level
  the layer had reached, so a switch during a fade does not jump. For a
  layer with `at: "now"` and no cue that frame is the tick that decided it;
  otherwise it is the planned boundary on the state's grid (`docs/director.md`,
  rule 9). A fade of 0 is a cut on that frame.
- A planned switch's frame can be up to one tick (511 frames) before the
  tick that reports it, so a player must run the director at least that far
  ahead of its mixer. The Godot addon runs 2048 frames ahead.
- A layer's enter or exit cue is an ordinary `cue` action (`via: "layer"`)
  and plays like any other cue, below. `layer-plan` and `layer-cancel` change
  nothing in the mix; they are there for tools that show what is coming.
- Every layer of the current state plays for the whole time, silent or
  not, so a layer that fades in is always in sync.

## Transitions

A request to move from state `A` to state `B` arrives at frame `request` of
`A`'s clock. The rule is `transitions.moves[A][B]` in the manifest, which has
already been resolved from the rules.

1. **Lead.** A rule may need time before the boundary:
   - An `overlay` bridge needs its `landingFrame`.
   - A stinger needs its `landingFrame`, minus any `between` bridge's
     landing, because that bridge already delays the destination.

   The lead is the larger of these two, or 0 if neither applies.
2. **Boundary.** This is the first boundary of type `leave` at or after
   `request + lead`.
   - `now` is that frame itself.
   - `beat`, `bar` and `phrase` are the next grid frame of that size within
     the pass. The loop end counts as a boundary.
   - `loop` is the end of the current pass, or the end of a one-shot's body.
3. **Destination start.**
   - With a `between` bridge, `destStart = boundary + bridge.landingFrame`.
   - With anything else, `destStart = boundary`.
4. **Destination offset.**
   - `enter: "start"` begins `B` at its frame 0.
   - `enter: "sync"` begins at `(position in A's pass) mod B.frames`. Use it
     only between states written over the same bar structure.
5. **Source fade.** The source fades out over `fadeOut` beats from the
   boundary, never in less than one mix block. There is one exception: a
   source that rings out (`fadeOut` 0 on a beat, bar, phrase or loop
   boundary; see *Ring-outs*) is not faded at all.
6. **Destination fade.**
   - `fadeIn` 0 starts the destination at full level on `destStart`.
   - Otherwise it fades in over `fadeIn` beats from `destStart`.
7. **Bridge.**
   - A `between` bridge starts at the boundary.
   - An `overlay` bridge starts at `boundary - landingFrame`, so its landing
     falls on the boundary.
8. **Stinger.** The stinger starts at `destStart - landingFrame`, so its
   landing falls on the destination's first beat.
9. **One-shot states** hand over at the end of their body: the director
   picks the destination. The move uses `moves[state][dest]` with `leave`
   forced to `loop`, so the boundary is the body's end. The one-shot's own
   tail plays out unless that rule fades it.

Cues play once, from their pre-roll through their tail, at full level.

## Director

The director decides when a transition happens; this page only defines how
it sounds once decided. Its semantics, settings, decisions and test vectors
are in `docs/director.md`, and its output plans carry every frame this
page refers to (`boundary`, `destStart`, `destOffset`, `audioStart`, fades,
cue starts). A player implements the director as specified there and the
mixing as specified here.

## Known limits

- **A sync entry loses up to one block.** The entry ramp holds a voice
  silent until the next mix block boundary, so up to 511 frames of its
  start are not heard. Sync entries usually fade in, which hides this.
- **A player's volumes move with its audio clock.** A real-time player can
  only change a volume when its output buffer turns over. The hand-over from
  a loop to its tail or ring-out must be finished by the boundary, or the
  loop's next downbeat is heard under the ring-out for a buffer's length. The
  Godot player places the hand-over two clock steps before the boundary
  (measured, up to 2048 frames), inside the 8192-frame lead. With buffers
  above about 3500 frames the lead is too short to guarantee it.
- **No per-layer variants.** A layer has one stem per state. The manifest
  keeps each layer an object with a `file`, so a later version can add a
  `variants` list without breaking older players.
