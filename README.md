# Oubliette

Adaptive game music from text. A **theme** is one JSON file: a band of instruments playing in several
**states** (explore, tension, combat…), each split into **layers** that come in with intensity, plus **cues**
(bridges and stingers) and **transition** rules that say when and how one state hands over to another.
Oubliette renders a pack of themes to stems and a manifest, and a small runtime in your game plays them:
it waits for the beat, bar or phrase, plays the pickups, rings out the old state and fades layers as the
game's intensity moves.

It is built for coding agents. Themes are plain files an agent can write and revise, every render is a pure
function of the theme and its seed, and `oubliette audit` measures every transition (level steps, clicks,
cut tails, loop closure) so problems show up as numbers instead of only by ear.

- **Engine** (`packages/engine`): synth, sfz and SoundFont voices, about 30 effects, 170 tuned presets,
  scheduling, loudness, export and the transition audit.
- **CLI** (`oubliette`) and **MCP server** (`oubliette-mcp`): the same operations for people and agents.
- **Runtimes**: a Godot 4.4+ addon (`godot/addons/oubliette`) and a web player built on an AudioWorklet
  (`web/`). Both run the same director and mixing rules, checked against shared test vectors.

## Quick start

Requires Node 26 or newer. `ffmpeg` and `fluidsynth` are optional.

```sh
npm ci
npm run build
npm run oubliette -- new theme crypt-walk          # scaffold themes/crypt-walk.theme.json
npm run oubliette -- render test/fixtures/crypt.theme.json --only explore
npm run oubliette -- audit test/fixtures/crypt.theme.json
npm run oubliette -- export test/fixtures/pack.json
```

`test/fixtures/crypt.theme.json` is a small complete theme (three states, three cues, transitions and a
scenario) that plays synth presets only, so it renders with no downloads. Output goes to `out/`. Full renders
take minutes; use `--only` to render one state while you work. This repository ships no music: your themes
and packs live in `themes/` and `packs/` of your checkout, or in your own project.

### Sample libraries

The orchestral presets in `presets/fantasy/` play sample libraries that are not in this repository:
[VSCO 2 Community Edition](https://github.com/sgossner/VSCO-2-CE) (CC0, about 3 GB) at `sfz/VSCO-2-CE/`,
and MuseScore General (MIT) at `sf2/MuseScore_General.sf3` for `choir-cathedral`. Without them those presets
render silence and a warning. `npm run check-samples` reports what is missing. For more sounds, run the
`find-sounds` skill with a genre (`/find-sounds jungle` in Claude Code): it casts the bundled presets first,
then scouts free libraries, synths and breaks with their links and licences.

## Writing music with an agent

Point your agent at `AGENTS.md` and the guides in `skills/`:

- `skills/adaptive-music.md`: how to design a theme that changes with the game and still sounds like one piece
- `skills/theme-format.md`: the file format reference
- `skills/fantasy.md`: what each state sounds like with the bundled presets

Agent skills live in `.agents/skills/` (linked from `.claude/skills/`): `compose-theme` is the step-by-step
workflow (design, write one state at a time, audit, export), and `find-sounds` scouts sounds for a genre.
Over MCP, run `node packages/mcp/dist/index.js` from the repository root (or set `OUBLIETTE_ROOT`); its `docs`
tool serves the same guides.

Keep your own musical rules (sounds you never want, pacing, naming) in the `AGENTS.md` of the project that holds
your themes.

## Playing a pack in a game

- **Godot**: see `godot/addons/oubliette/README.md`. `godot/demo` previews any exported pack.
- **Web**: see `web/README.md`. `node web/build-pack.mjs` builds a pack for the player.
- **Anything else**: `docs/pack-format.md` (the export and manifest), `docs/conductor.md` (the mixing rules)
  and `docs/director.md` (when the music acts on the game's requests) specify what a player must do.
  `test/director/vectors/` are the shared test vectors.

## Development

`npm run build`, then `npm test`. Where Godot is installed (`$GODOT`), the tests also run the GDScript
director against the vectors; `godot/tests/run.sh` runs the real-time checks. `AGENTS.md` lists the rules the
engine keeps: deterministic renders, loops rendered as repeated passes, ducking driven from notes, and the
manifest as the contract.

## Licence

MIT. See `LICENSE`, and `NOTICE.md` for the sample libraries.
