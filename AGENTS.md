# Oubliette

Generates adaptive music packs for games from theme files. A **theme** (one
JSON file) is a band of instruments playing in several **states**, grouped into
**layers**, with **cues** and **transitions**. `oubliette export` turns a pack
of themes into stems and a manifest that a game-side conductor plays.

This repository is the engine and its runtimes. Musical taste belongs to the
project that holds the themes: keep house rules (banned timbres, pacing, naming)
in that project's own `AGENTS.md`, not in `skills/` or here.
The one rule that applies everywhere is **no wind**: `compose-theme` and
`review-mix` open with that line on purpose. Keep it.
Describe musical styles through audible features. Keep artist names and
recording titles out of public examples, skill instructions and preset
metadata. Preserve source credits and licence notices.

## Layout

- `packages/engine`: everything that makes sound or reads files.
  - `types/`: the theme, pack, patch, effect, part and automation types.
  - `instruments/`: the synth, sfz, soundfont and kit voices.
  - `fx/`: effects, grouped by job: time, tone, saturation, dynamics, space,
    voice.
  - `presets/`: the preset library and control resolution.
  - `render/`: scheduling, automation, the stem cache, rendering one state
    or cue (`segment.ts`), and filling the cache on several cores
    (`prewarm.ts`).
  - `adaptive/`:
    - the theme model: `theme.ts`, `render-theme.ts`, `validate.ts`
    - the shared mixing rules: `conductor.ts`
    - the transition audit: `audit.ts`
    - the pack exporter: `export.ts`
  - `ops.ts`: the operations the front ends expose.
- `packages/cli` (`oubliette`) and `packages/mcp`: thin front ends over
  `ops.ts`.
- `presets/<collection>/<family>/<name>.json`: instrument presets. They are
  referenced as `preset:<name>`, and names are unique across folders.
- `sfz/oubliette/*.sfz`: sample maps. `sfz/VSCO-2-CE` and `sf2/` are
  gitignored links to sample libraries.
- `skills/*.md`: documentation for agents writing themes, served by the MCP
  `docs` tool. Start with `genres.md` for sound and `theme-format.md` for the file.
  Keep genre descriptions under `skills/genres/` in the user's music project.
  Index local guides in `skills/genres/index.md`. Only the bundled fantasy
  reference ships from this folder. This checkout also ignores compositions
  in `themes/` and `packs/`.
- `.agents/skills/` (linked from `.claude/skills/`) holds agent skills.
  When writing tracks, `compose-theme` uses `research-genre` for every style.
  Search existing project guides first, then research gaps and add or expand
  local pages as needed. Never create per-genre skills or Claude links.
  Use `review-mix` for mix checks and
  `find-sounds` (user-invoked) to scout libraries.
- `docs/`: specs for people building players:
  - `conductor.md`: the mixing rules
  - `director.md`: when the music acts on the game's requests. It is the
    single source for the director, and the MCP `docs` tool serves it too.
  - `pack-format.md`: the export layout and manifest
  - `flac.md`: the plan for FLAC samples
- `oubliette init` sets up a game project. Its `oubliette.json` paths are relative
  to the game root. Use `util/music-project.ts` for discovery. The engine's
  installation supplies presets and guides. Keep local research, cache and
  output in the game. Only add public references to the npm `files` list.
- `examples/the-hollow-pass/`: the README's example score and the two
  recordings it links to. The `.gitignore` lets only these files through.
- `desktop/`: Electron app for auditioning themes and packs. Run `npm run preview`.
- `web/`: the embeddable player and AudioWorklet mixer shared with the desktop app.
- `test/`: `node --test` suites, fixtures and director vectors.

## Working on this repo

- `npm run build`, then `npm test`. Tests run against `dist/`. Run `npm run test:preview`
  for the mixer and desktop tests.
- The engine must stay **deterministic**: no `Math.random` and no `Date.now`
  in the render path. Use the seeded `Rng`. A render is a pure function of
  the theme, its presets and its seed, and an export is byte-reproducible.
  `test/render.test.mjs` and `test/pack.test.mjs` check both.
- Every track of a state or cue is **scheduled before any track is
  rendered**. Ducking reads another track's note schedule, and that must not
  depend on file order or `--only`.
- Ducking is driven from **notes, never audio**. That keeps it
  order-independent, and keeps two stems that duck against each other in
  agreement when the game fades one out.
- **Loops are rendered as repeated passes** and the last one is kept, so
  whatever rings across the loop point is in the loop. Anything stateful that
  can drift between passes must repeat per pass:
  - automation lanes tile per pass
  - free-running modulators use `loopRate()` to make whole cycles per loop
  - round robins and voice cards are dealt per pass (`ScheduledNote.deal`)

  The audit's loop check (`closureDb`) catches regressions. When adding an
  effect with an LFO, give it a `period` and use `loopRate`.
- **The first pass is kept too**, because the kept pass starts mid-waveform.
  Stems are exported as [pre-roll][first pass][loop][tail]. A voice at the
  top of its state plays the first pass; every other start lands in the loop
  and ramps in (`stemFrame` and `entryRampStart` in `conductor.ts`). The
  audit's entry check catches a stem that starts with a step.
- **A move with no fade rings out.** `fadeOut: 0` on a beat, bar or phrase
  means the source stops on the boundary and rings on, and the destination
  starts on the same downbeat: no crossfade. Export renders a ring-out for
  every such boundary of a loop (`exitBeats` in `theme.ts`, `stopAt` in
  `segment.ts`): the same render with the track stopped there, so it is the
  loop itself up to the boundary. The audit's ring-out check catches one
  that is not. They are rendered on several cores into the stem cache
  (`render/prewarm.ts`); the result must not depend on which process
  rendered a stem.
- **The director is a pure function** of a manifest theme entry and timed
  game events (`adaptive/director.ts`, specified in `docs/director.md`).
  A behaviour change updates the spec and `test/director/vectors/*.json`.
  Regenerate them with `node test/director/make-vectors.mjs`, which checks each rule first.
- **The manifest is the contract.** The mixing rules live once, in
  `adaptive/conductor.ts`. The audit uses them, and `docs/conductor.md`
  describes them. If you change what export writes, update
  `docs/pack-format.md`. Bump `MANIFEST_VERSION` when a version-1 player
  would misread the new output.
- Stems carry their own reverb share. There is no master chain, because the
  game sums the stems. Loudness is set by export, per state.
- Keep the MCP surface thin. Themes are files and agents edit files.
- **Presets are tuned by their controls** (0..1). Every control is applied,
  with its default when it is unset. An unknown control name or an
  unresolvable target path is an error.
- A missing sample or sfz file degrades to silence and a warning, never a
  failed render. `fluidsynth` and `ffmpeg` are optional in the same way.
  Sample libraries are not in the repo: `npm run check-samples` lists what is
  missing; `.agents/skills/find-sounds/SOURCES.md` says where each comes from.
- Kit lanes are one-shot. A hit rings for its own envelope or sample.
  `oneShot: false` holds it for the written note instead.
