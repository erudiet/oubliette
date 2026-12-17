<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/art/oubliette-night.png">
  <img src="docs/art/oubliette-day.png" width="100%" alt="Oubliette — adaptive game music">
</picture>

**Oubliette** turns a JSON file into music that follows your game. Violins join as the
player climbs the mountain pass. When a fight starts, the drums land on the next bar.
When it ends, the last chord rings on into exploration.

You write the score, or ask a coding agent to. Oubliette plays it in a desktop player,
checks every transition for clicks and jumps, and exports audio stems plus a manifest
that your game plays back.

[Hear an example](#hear-it) · [Install](#install) · [Quick start](#quick-start) · [How a theme works](#how-a-theme-works) · [Agents](#write-music-with-an-agent) · [Use it in your game](#use-it-in-your-game)

## Hear it

**[The Hollow Pass](examples/the-hollow-pass/)** is a complete score for exploration and
combat. The recording follows a scripted encounter: the player wanders, tension builds,
a fight breaks out and ends.

https://github.com/user-attachments/assets/b27c21e5-aab2-4e2c-9016-00a959d2a439

[▶ Full track (3:46)](examples/the-hollow-pass/the-hollow-pass.mp3?raw=true) ·
[▶ The transition into combat (0:42)](examples/the-hollow-pass/the-hollow-pass-transition.mp3?raw=true) ·
[Read the score](examples/the-hollow-pass/the-hollow-pass.theme.json)

| Time | What you hear | Why |
| --- | --- | --- |
| 0:00 | Cello and harp introduce the tune over low strings. | The game starts in `explore`. |
| 1:00 | A violin line enters. | Intensity rises, so the `song` layer fades in. |
| 1:24 | The cellos start marking out the combat rhythm. | Intensity rises again and the `pace` layer joins. |
| 1:58 | A drum pickup and rising strings. | The game asks for `combat`. A one-bar bridge plays over exploration. |
| 2:00 | The drums land on the downbeat as exploration rings out. | `combat` starts on the bar line. |
| 2:48 | Higher violins, a cello countermelody and a field snare. | Intensity peaks and two more layers join. |
| 3:36 | The ensemble plays the opening figure and lets the last chord decay. | The game asks for `resolve`. |

Your game never decides *when* the music changes. It only says what is happening
(`combat`, intensity `0.74`) and Oubliette moves on the next musical boundary.
The [example's page](examples/the-hollow-pass/) shows the JSON behind each moment.

## Install

You need **[Node.js](https://nodejs.org/) 26 or newer**.

```sh
npm install --global @erudiet/oubliette
```

That gives you the `oubliette` command, the desktop player, an MCP server for agents,
over 150 instrument presets and the writing guides.

<details>
<summary>Prefer a per-project install?</summary>

Add it to your game as a development dependency, so teammates and CI get the same version:

```sh
npm install --save-dev @erudiet/oubliette
npx oubliette init
```

Then write `npx oubliette` wherever this README says `oubliette`. To try it once
without installing anything, run `npx @erudiet/oubliette`.

</details>

## Quick start

Run these in your **game's directory**:

```sh
oubliette init                  # set up folders and agent skills (once per game)
oubliette new theme forest      # write a starter score to music/themes/forest.theme.json
oubliette preview               # open the desktop player
```

Press **Play**, then drag intensity below 30%: the harp drops out. Bring it back up and
it returns. Edit `forest.theme.json` and save; the player reloads it.

When it sounds right, bundle your themes into a pack and export it:

```sh
oubliette new pack soundtrack   # collects every theme in music/themes
oubliette export                # writes assets/music/soundtrack/
```

You now have `assets/music/soundtrack/manifest.json` and the audio it points to.
Ship those with your game.

> **Just want to listen first?** Run `oubliette preview` anywhere and pick
> **The Crypt** from the library. It is a complete score made of built-in synths.

## How a theme works

A **theme** is one JSON file for one place or situation in your game. It contains:

| Part | What it is | In The Hollow Pass |
| --- | --- | --- |
| **Tracks** | The band: one instrument each, from a preset. | cello, harp, violins, war drums… |
| **States** | Looping sections the game can ask for. | `explore`, `combat`, `resolve` |
| **Layers** | Groups of tracks that come and go with intensity. | `song` enters above 0.33 intensity |
| **Cues** | Short pieces: bridges between states, stingers on top. | `pursuit`, a drum pickup into combat |
| **Transitions** | When and how one state hands over to another. | combat waits for the next bar |
| **Scenarios** | Scripted play-throughs for auditioning. | `the-pass`, the recording above |

A transition is a single line. This is how The Hollow Pass enters combat: wait for the
bar line, play the `pursuit` pickup on top of the old music, hit the `impact` stinger,
and let the old state ring out instead of fading it.

```json
{ "from": "explore", "to": "combat", "leave": "bar", "fadeOut": 0, "fadeIn": 0,
  "bridge": "pursuit", "bridgeMode": "overlay", "stinger": "impact" }
```

A **pack** is a list of themes that export together, usually one per game or level.
The same score and seed always produce the same audio, byte for byte.

The full format is in [skills/theme-format.md](skills/theme-format.md), or run
`oubliette docs theme-format`.

## The desktop player

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/preview-night.png">
  <img src="docs/screenshots/preview-day.png" width="100%" alt="The Oubliette player during The Hollow Pass. Explore is playing on bar 39 of 40 with combat queued as the next state. The ground, song and pace layers are lit, and charge and crest are silent.">
</picture>

Here the game has just asked for combat. Explore finishes its bar first, and the
outlined **Combat** button shows where the music is heading. Each gauge under **Layers**
shows how loud that layer is at this moment.

```sh
oubliette preview                                    # your project's library
oubliette preview music/themes/forest.theme.json     # one theme
oubliette preview music/packs/soundtrack.pack.json   # a pack
oubliette preview assets/music/soundtrack            # an exported pack
```

Pick a state, move the intensity slider, fire cues, or choose a scenario to hear a
scripted encounter. The player rebuilds only what changed when you save.

| Control | What it does |
| --- | --- |
| Interactive | Switch states on the next musical boundary, ignoring the game's waiting rules |
| Game mode | Also apply the game's rules: minimum stays, cooldowns, calming down |
| M / S | Mute or solo a layer |
| Playback details | Loudness, peaks, layer thresholds and render warnings |
| ? | Keyboard shortcuts |

## Write music with an agent

`oubliette init` installs skills and an MCP server for Claude Code and Codex. Open your
agent in the game directory and ask:

```text
/compose-theme write a slow, cold theme for an abandoned mine, with a combat state
/review-mix check the layers in music/themes/forest.theme.json
/research-genre add winter synth to my dungeon synth guide
/find-sounds scout instruments for a jungle theme
```

In Codex, start these with `$` instead of `/`. Keep your own musical rules (banned
instruments, pacing, naming) in your game's `AGENTS.md`; the skills read it.

The agent can check its own work:

```sh
oubliette validate music/themes/forest.theme.json   # is the file correct?
oubliette render   music/themes/forest.theme.json   # render to WAV
oubliette audit    music/themes/forest.theme.json   # clicks, level jumps, cut tails, loop seams
```

<details>
<summary>What <code>init</code> sets up</summary>

- `oubliette.json` with the folders below. Change them to fit your game and rerun `init`.

  ```json
  {
    "themes": "music/themes",
    "packs": "music/packs",
    "output": "assets/music",
    "genres": "skills/genres"
  }
  ```

- Four skills in `.agents/skills/`, linked from `.claude/skills/`. Skip with `--no-skills`.
- The `oubliette` MCP server in `.mcp.json` and `.codex/config.toml`. Skip with `--no-mcp`.
- `.oubliette/` (cache and renders) and the genre folder in `.gitignore`.

Rerunning `init` keeps your existing settings, guides and server entries. Other MCP
clients can launch `oubliette-mcp` over stdio from the game directory.

</details>

## Sampled instruments

Built-in synths work out of the box. The orchestral presets, including everything in
The Hollow Pass, use the free [VSCO 2 Community Edition](https://github.com/sgossner/VSCO-2-CE)
samples (CC0, about 3 GB). Put them in a clone of this repository and point Oubliette at it:

```sh
git clone https://github.com/erudiet/oubliette.git
git clone --depth 1 --branch SFZ https://github.com/sgossner/VSCO-2-CE.git oubliette/sfz/VSCO-2-CE
export OUBLIETTE_ROOT="$PWD/oubliette"     # add this to your shell profile
oubliette check-samples                    # lists anything still missing
```

A missing sample never breaks a render. That instrument stays silent and you get a
warning. The choir preset also needs [MuseScore General](https://ftp.osuosl.org/pub/musescore/soundfont/MuseScore_General/MuseScore_General.sf3)
at `sf2/MuseScore_General.sf3` and `fluidsynth`.

## Use it in your game

An export is a folder with a `manifest.json` and audio stems. Your game plays them with a
small runtime: it listens for "go to combat" and "intensity is 0.7", and mixes the stems
on the beat. The CLI and desktop player are development tools and never ship.

- **Web games**: use the [web player](web/README.md), an AudioWorklet mixer.
- **Any other engine**: implement the [pack format](docs/pack-format.md), the
  [mixing rules](docs/conductor.md) and the [director](docs/director.md). The
  [director test vectors](test/director/vectors/) let you check your port.

## Commands

| Command | What it does |
| --- | --- |
| `oubliette` | Open the desktop player |
| `oubliette init` | Set up a game project |
| `oubliette new theme <name>` | Write a starter theme |
| `oubliette new pack <name>` | Bundle themes into a pack |
| `oubliette preview [file]` | Audition a theme, pack or export |
| `oubliette validate <file>` | Check a theme or pack |
| `oubliette render <theme>` | Render states and cues to WAV (`--only explore` for one) |
| `oubliette audit <theme>` | Measure every transition and loop |
| `oubliette balance <theme>` | Measure each state's loudness and each layer's share of the mix |
| `oubliette presets [query]` | Browse instrument presets |
| `oubliette export [pack]` | Export stems and a manifest |
| `oubliette check-samples` | List missing sample libraries |
| `oubliette docs [name]` | Read the writing guides |

Add `--json` for machine-readable output, or `--help` for every option.

## Development

```sh
npm ci
npm run build
npm test                 # engine tests
npm run test:preview     # mixer and desktop player tests
npm run preview          # run the desktop player from source
npm run oubliette -- <command>
```

Read [AGENTS.md](AGENTS.md) before changing the engine: renders must stay deterministic,
and it lists the rules that keep loops and transitions seamless.

## Licence

MIT. See [LICENSE](LICENSE), and [NOTICE.md](NOTICE.md) for sample and font credits.
