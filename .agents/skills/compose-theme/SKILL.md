---
name: compose-theme
description: Compose or revise an Oubliette theme or pack. Use when asked to write music, a theme, a state, a cue or a transition, to fix a seam or flip-flopping, or to export a pack.
---

A theme is one JSON file under `themes/`; you compose by editing it and running the CLI
(`node packages/cli/dist/index.js <command>`, after `npm run build`). `test/fixtures/crypt.theme.json` is a
small complete theme: three states, three cues, transitions and a scenario.

Do the steps in order. Each ends when its last sentence is true.

1. **Read the three documents**, whole: `skills/adaptive-music.md` (structure), `skills/fantasy.md` (sound),
   `skills/theme-format.md` (the file); `docs/director.md` when a timing rule is in question. Done when you can say which states the theme needs and what the game is
   doing in each.
2. **Design before notes.** Follow "Design the theme before writing notes" in `adaptive-music`, and show the
   user the result: grid, harmonic plan per state, transition map, intensity ladder per state, director values.
   Done when all six of its steps meet their own criteria.
3. **Choose the band** with `presets` (`presets <name>` prints a preset's controls and range). Done when every
   track has a preset, a register of its own, and its controls set for this theme.
4. **Write one state at a time**, calmest first. After each: `validate`, `density`, `render --only <state>`,
   `balance`. Done when the state validates without warnings, `balance` shows its lowest layer within 10 dB of
   the full mix and no layer more than 12 dB under it, and no register is crowded by two tracks doing the same
   job.
5. **Write the cues and the transition list**, then `audit`. Read every row and fix the theme, then audit again.
   Done when the audit reports 0 problems, or each remaining one is a choice you can defend to the user in one
   sentence.
6. **Export**: `new pack` (once), `validate` the pack, `export`. Done when export finishes without warnings and
   the pack loads in the Godot demo (`godot/demo`).

**Listen when you can.** The audit catches level, seam and timing faults; whether the tune is any good is a
listening question. The WAVs worth a listen are the flagged transitions, the `flicker` scenario, each state's
lowest layer alone, and one full loop of each state.

- If you take audio input, listen to them. Cut 10–30 s excerpts around each seam
  (`ffmpeg -ss <start> -t <seconds> -i <in.wav> <out.wav>`) rather than whole stems, and give a verdict per
  excerpt.
- If you don't, say so and hand the user that list.

Either way, report which judgements come from listening and which from the audit's numbers, and when the
user's ear disagrees with yours, theirs wins.
