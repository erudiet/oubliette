# Oubliette

Generates adaptive music packs for games from theme files. A **theme** (one
JSON file) is a band of instruments playing in several **states**, grouped into
**layers**, with **cues** and **transitions**. `oubliette export` turns a pack
of themes into stems and a manifest that a game-side conductor plays.

This repository is the engine and its runtimes. Musical taste belongs to the
project that holds the themes: keep house rules (banned timbres, pacing, naming)
in that project's own `AGENTS.md`, not in `skills/` or here.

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
- `presets/fantasy/<family>/<name>.json`: instrument presets. They are
  referenced as `preset:<name>`, and names are unique across folders.
- `sfz/oubliette/*.sfz`: sample maps. `sfz/VSCO-2-CE` and `sf2/` are
  gitignored links to sample libraries.
- `skills/*.md`: documentation for agents writing themes, served by the MCP
  `docs` tool. `theme-format.md` is the reference for the file.
- `.agents/skills/` (linked from `.claude/skills/`): agent skills,
  `compose-theme` and `find-sounds` (user-invoked, takes a genre).
- `docs/`: specs for people building players:
  - `conductor.md`: the mixing rules
  - `director.md`: when the music acts on the game's requests. It is the
    single source for the director, and the MCP `docs` tool serves it too.
  - `pack-format.md`: the export layout and manifest
  - `flac.md`: the plan for FLAC samples
- `godot/`: the Godot project. `addons/oubliette/` is the addon (player and
  director in GDScript), `demo/` is the pack previewer, and `tests/` holds
  the headless checks.
- `test/`: `node --test` suites and `test/fixtures/` (a small theme and pack).
  `test/director/vectors/` are shared by the TS and GDScript directors.

## Working on this repo

- `npm run build`, then `npm test`. Tests run against `dist/`. Where Godot
  is installed, `npm test` also runs the GDScript director on the vectors.
  `godot/tests/run.sh` runs the real-time checks: the click-track timing
  ruler and the end-to-end scenario capture against the offline render.
- The GDScript director (`godot/addons/oubliette/director.gd`) and conductor
  maths (`conductor.gd`) are ports of `director.ts` and `conductor.ts`. Change
  them together. A change to the director's behaviour regenerates the
  vectors (`node test/director/make-vectors.mjs`), and both must pass them.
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
  The Godot addon mirrors it; `test/director/vectors/*.json` are the shared
  test vectors. A change in behaviour changes the spec, the vectors (regenerate
  with `node test/director/make-vectors.mjs`, which checks each rule first)
  and the addon together.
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
