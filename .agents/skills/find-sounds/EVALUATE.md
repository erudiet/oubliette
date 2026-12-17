# Check a sound source

## Verify the recommendation

Open the publisher's page and the terms for the actual samples, presets or loops. Link both.
Check the download format, size, account requirements and provenance. For community packs,
look for a statement that the contributor created or cleared the material.

Check permission for the intended use, including commercial games and separately distributed
stems where relevant. Check sample terms separately from the software licence. Record exact
attribution requirements and flag any share-alike or redistribution conditions. Leave a gap
open if the rights are unclear or the terms exclude the intended use.

## Include only the setup notes that apply

- SFZ maps go in `sfz/<library>/`. Preserve relative sample paths. An inline patch can use
  `{ "kind": "sfz", "sfz": "sfz/<library>/<map>.sfz" }`.
- For a FLAC map, work in a separate copy. Convert its samples to WAV and update map references,
  including extension variables. Keep originals intact. For loose WAVs, use the small maps in
  `sfz/oubliette/` as examples.
- SoundFonts go in `sf2/` and require `fluidsynth`. See [SoundFont patches](../../../skills/theme-patches.md#soundfont).
- A recorded break keeps its original tempo. Match the theme's `bpm` or map individual hits to
  [kit lanes](../../../skills/theme-patches.md#kit--named-drum-lanes) for tempo changes.
- After installation, check `oubliette render <theme> --only <state>` for missing
  samples and confirm that the relevant part is audible.
