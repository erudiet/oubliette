# Automation, ducking and reverb busses

Use a lane for a change at a known beat, ducking for a change triggered by another part,
and a reverb bus for space shared by several tracks.

## Automation

Put parameter curves under the track id in a state or cue.

```json
"states": { "explore": { "bars": 8, "parts": { ... },
  "automation": {
    "pad": [{ "target": "cutoff", "curve": "exp", "points": [
      { "at": 0, "v": 700 }, { "at": 16, "v": 2600 }, { "at": 32, "v": 700 }
    ]}]
  } } }
```

- `at` is beats from the start of the state or cue. Before the first point
  the lane holds its first value, after the last its last.
- **In a looping state a lane must end where it began** (validation errors
  otherwise): a sweep that does not come back jumps at the loop point. Every
  pass of the loop plays the same lane.
- `curve` is `lin`, `exp` or `step`; `exp` is the default for `cutoff` and is
  almost always what you want for it. A point can carry its own `curve`, which
  shapes the segment from it to the next point: a stepped lane that glides
  once, or a sweep that jumps at the drop.

### Targets

| `target` | What changes |
|---|---|
| `gain`, `pan` | Gain adds dB to the track level. Pan runs from −1 to 1. |
| `reverbSend`, `send:<bus>` | Send level in dB to the default or named reverb. |
| `cutoff`, `q` | Track filter frequency in Hz and resonance. Takes over an existing filter or adds one. Works on kits and samples too. |
| `pitch` | Bend all synth voices in semitones from the written pitch. |
| `filter` | Add Hz to the synth's own cutoff before drive and effects. A track `cutoff` lane cannot reopen a closed synth filter. |
| `resonance`, `envMod`, `decay` | Replace synth filter `q` (0…1), `envAmount` (Hz) and filter envelope decay (seconds), including synth layers. Decay is read at the attack, so a slide keeps its original envelope. |
| `feedback`, `delayMix` | Feedback (0…0.95) and wet mix (0…1) of the delay in `track.fx`. |
| `drive` | Amount on track distortion and drive on every resonator (clamped to 0…1). Separate them onto different tracks for independent control. Recheck `balance` because a quiet stem may get louder. |
| `vowel` | Formant vowel (0…4 for u, o, a, e, i). Use `step` for distinct syllables. |
| `shift` | Frequency shift in Hz on every `freqShift` insert. |
| `rotor` | Rotary speaker speed (0 slow, 1 fast). Step it and let the rotors accelerate. |

`vowel`, `shift` and `rotor` reach [inserts](theme-effects.md) in both the instrument and the track.
Check [loop closure](theme-effects.md#loop-closure) before using `rotor` in a loop.

## Ducking

Sidechain compression, the pump, in one field:

```json
"duck": { "from": "drums:k", "depth": 0.75, "attack": 0.004, "hold": 0.03, "release": 0.16, "curve": 2.2 }
```

`from` is a track id, one lane of a kit (`"drums:k"`), a list, or a bare sync
value like `"1/4"` for a track that should breathe without anything hitting.

Name the **lane**, not the track, when ducking against a kit — otherwise the
hats trigger it too, which is a tremolo rather than a pump.

Add `"wet": true` to duck the track's reverb returns with the same envelope.
Without it the dry signal pumps but the hall tail it already sent sits on every
kick — the wash that muddies a busy drop. Use it on anything with a long send.

Triggers come from the source track's *note schedule* in the same state or
cue rather than its audio, so a track can duck against a drum in another layer
and the two stems still agree when the game fades one of them out.

## Reverb busses

The theme declares its halls once; every state and cue uses the same ones.

```json
"reverb":  { "algo": "fdn", "decay": 3.2, "size": 0.8, "predelay": 24, "lowcut": 200 },
"reverbs": { "crypt": { "algo": "fdn", "decay": 7, "shift": -12, "shiftMix": 0.5, "lowcut": 140 } }
```

`reverb` is the default bus that `track.reverbSend` (dB) feeds; `reverbs` are
named busses addressed by `track.sends` (`"sends": { "crypt": -10 }`). There is
no shared return: each track's share of each bus is rendered into that
track's own stem, so when the game fades a layer out its reverb goes with it,
and the stems still sum to the mix.

A reverb bus (or `reverb` insert) with `"algo": "fdn"` uses an eight-line
feedback delay network instead of freeverb: denser, smoother, no metallic ring
on sustained tails, and `decay` sets a real RT60 in seconds.

`shift` (semitones, −12…12) puts a pitch shifter in the FDN's loop, so every
pass through the network lands another interval away. It implies `fdn`. With
`shift: -12` a chord's tail falls octave by octave into the floor, the inverse
of a shimmer reverb. `-1` or `-2` is a slow chromatic sag, and `-5` or `-7`
drops through fourths and fifths. `shiftMix` (0…0.9, default 0.6) is how much
of each pass is shifted: 0.3 leaves the hall mostly intact with a shadow
underneath, 0.8 turns the tail into pure descent. The bottom of the spiral is
high-passed at 45 Hz so it drains away instead of piling up as rumble.

```json
"reverbs": { "abyss": { "algo": "fdn", "decay": 9, "shift": -12, "shiftMix": 0.6, "lowcut": 120 } }
```

The fantasy themes use one shared hall by convention.
