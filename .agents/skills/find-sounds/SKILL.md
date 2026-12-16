---
name: find-sounds
description: Find the instruments, sample libraries, free synths and breaks a genre calls for, with download links and licences.
disable-model-invocation: true
argument-hint: "<genre or style, e.g. dungeon synth, jungle, chamber folk>"
---

Genre: **$ARGUMENTS** (where that placeholder shows unfilled, the genre is the text the user wrote after the
skill's name).

Run straight through to the report. When the genre is blank, read it off the project's themes and
`AGENTS.md`; failing both, take a fantasy game score, and name your choice in the report.

You are a **scout**: you find, judge and hand over links. The user downloads and installs, since many sources
need a sign-in, a browser or a multi-gigabyte zip. The bundled presets come first; recommend a download only
for a gap they leave, and an empty shopping list is a good result.

1. **Sketch the band.** Split the genre into roles: bed or drone, bass, harmony, lead, figuration, drums and
   percussion, accents and transitions, plus whatever the genre owns (the break in jungle, the choir in a
   liturgical piece, the detuned tape keys in lo-fi). Done when each role has one line on the sound it wants.
2. **Cast the bundled presets.** `npm run oubliette -- presets <tag or family>` for the genre's tags
   (`presets` alone lists every family and tag); `npm run check-samples` shows which sampled presets are silent
   on this machine. The synth can also be patched for a role (`skills/theme-format.md`, Patches). Done when every
   role holds a preset or a synth patch, or is marked a gap with its reason: absent, wrong character, or silent
   here.
3. **Scout the gaps.** Start from the vetted list in [SOURCES.md](SOURCES.md), then search the web for sources
   made for this genre. Open each candidate's own page and read its licence there. Done when every gap has its
   best one or two sources, each with link, licence, size and sample format, or is marked unfilled with what
   you searched.
4. **Report.** Lead with what the bundled presets already cover. Then one table for the gaps: role | source
   (link) | licence | size, format | where it goes. Under it, the install notes that apply to the picks, and
   the credit lines any CC BY source needs. Close with the next step the user can ask you for. Done when the
   user can fetch and install everything from the report alone.

## Licences

Packs ship inside games, so every source must allow commercial use within a music recording.

| Terms | Verdict |
|---|---|
| CC0, public domain, MIT; "royalty-free in your productions" in the author's own words | use |
| CC BY | use, and list the credit line for the pack's credits |
| CC BY-SA, GPL-licensed samples | flag: the user decides whether share-alike reaches the stems |
| NC, personal or educational use only, or no stated terms | unusable in a shipped game; say so |

A synth's software licence (GPL or otherwise) leaves the audio rendered with it free. Community packs (Reddit,
forums, Bandcamp freebies) often carry samples lifted from records: recommend one only when its author states
the sounds are original and royalty-free, and give the post link as the licence record.

## Install notes

Quote the ones that apply in the report.

- SFZ libraries go in `sfz/<library>/`, SoundFonts in `sf2/`; both are gitignored. A preset points at a map
  with `{ "kind": "sfz", "sfz": "sfz/<library>/<map>.sfz" }`; any preset under `presets/fantasy/` is a
  template.
- The engine reads WAV samples only. A FLAC library is converted in place, then its maps repointed:

  ```sh
  find sfz/<library> -name '*.flac' -exec sh -c 'ffmpeg -loglevel error -y -i "$1" "${1%.flac}.wav" && rm "$1"' _ {} \;
  find sfz/<library> -name '*.sfz' -exec sed -i.bak 's/\.flac/.wav/g; s/\$EXT flac/$EXT wav/g' {} +
  find sfz/<library> -name '*.sfz.bak' -delete
  ```

- A folder of WAVs with no map (VCSL, breaks, one-shot packs) needs an `.sfz` written for it;
  `sfz/oubliette/*.sfz` are small maps over VSCO samples to copy from.
- A recorded break plays at the tempo it was recorded: set the theme's `bpm` to it, or slice its hits into a
  kit map. A break programmed in kit lanes on a multisampled kit follows any tempo.
- Check an install with `npm run oubliette -- render <theme> --only <state>`: every missing sample prints a
  warning.
