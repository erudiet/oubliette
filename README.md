<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/art/oubliette-night.png">
  <img src="docs/art/oubliette-day.png" width="100%" alt="Oubliette — adaptive game music">
</picture>

**Oubliette** makes music that follows your game. Violins join as the player climbs the
mountain pass. When a fight starts, the drums land on the next bar. When it ends, the
last chord rings on into exploration.

You don't need to read music or write code. Tell your coding agent what your game needs.
It writes the score, checks every loop and transition for clicks and jumps, and exports
audio your game can play.

[Hear it](#hear-it) · [Get started](#get-started) · [What to ask for](#what-to-ask-for) · [Listen](#listen-in-the-player) · [Use it in your game](#use-it-in-your-game) · [Without an agent](#without-an-agent)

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
| 0:00 | Cello and harp introduce the tune over low strings. | The game starts exploring. |
| 1:00 | A violin line enters. | Tension rises, so another layer fades in. |
| 1:24 | The cellos start marking out the combat rhythm. | Tension rises again. |
| 1:58 | A drum pickup and rising strings. | The game asks for combat. The music waits for the bar line. |
| 2:00 | The drums land on the downbeat as exploration rings out. | Combat starts. |
| 2:48 | Higher violins, a cello countermelody and a field snare. | The fight peaks. |
| 3:36 | The ensemble plays the opening figure and lets the last chord decay. | The fight is over. |

Your game never decides *when* the music changes. It only says what is happening
("combat", "tension is high") and the music moves on the next beat, bar or phrase.

## Get started

Open Claude Code, Codex or another coding agent in your game's folder and paste this:

```text
Set up Oubliette for this game: https://github.com/erudiet/oubliette
```

The agent installs Oubliette and sets up your project. Then ask for music in your own
words. You need [Node.js](https://nodejs.org/) 26 or newer.

## What to ask for

Talk to the agent the way you'd brief a composer. Describe the place, the mood and what
happens in the game.

**New music**

```text
Write a slow, cold theme for the abandoned mine. It needs exploring and combat.
Write a tavern theme in 6/8 with a lute and hand drums. When a brawl breaks out, it should get rowdier.
Write a boss theme in three phases that gets heavier as the boss loses health.
Add a short sting for finding treasure that works over the forest music.
```

**Changes**

```text
When combat starts, bring the drums in on the next bar with a short pickup instead of a fade.
The forest music gets repetitive after a minute. Vary the second half.
After a won fight, play a short victory piece and go back to exploring.
There's a click when combat ends in the ruins. Find it and fix it.
```

**Mix**

```text
The melody disappears when the drums come in.
Combat is much louder than exploring. Even them out.
```

**Style**

```text
Look into dungeon synth and rewrite the forest music in that style.
```

**Ship it**

```text
Export the soundtrack so I can put it in the game.
```

The agent listens back to its own work. It renders the music, measures every loop and
transition for clicks, level jumps and cut-off endings, and tells you what it changed.

Rules you always want followed, like instruments you never want to hear, go in your
game's `AGENTS.md`. The agent reads it before it writes anything.

## Listen in the player

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/preview-night.png">
  <img src="docs/screenshots/preview-day.png" width="100%" alt="The Oubliette player during The Hollow Pass. Explore is playing on bar 39 of 40 with combat queued as the next state. The ground, song and pace layers are lit, and charge and crest are silent.">
</picture>

Ask the agent to open the player, or run `npx oubliette preview` yourself. Switch between
states like **Explore** and **Combat**, drag **Intensity** to bring layers in and out, or
choose a scripted encounter from the menu at the top right. Each meter under **Layers**
shows how loud that part of the band is right now.

The player reloads when the agent saves a change, so you can keep listening while you ask
for edits.

## Use it in your game

An export is a folder with a `manifest.json` and audio stems. Your game plays them with a
small runtime: it listens for "go to combat" and "intensity is 0.7", and mixes the stems
on the beat. Oubliette itself is a development tool and doesn't ship with your game.

- **Web games**: use the [web player](web/README.md), an AudioWorklet mixer.
- **Any other engine**: implement the [pack format](docs/pack-format.md), the
  [mixing rules](docs/conductor.md) and the [director](docs/director.md). The
  [director test vectors](test/director/vectors/) let you check your port.

## Orchestral instruments

Built-in synths work right away. Real strings, harp and orchestral percussion, including
everything in The Hollow Pass, use the free [VSCO 2 Community Edition](https://github.com/sgossner/VSCO-2-CE)
samples (CC0, about 3 GB). Ask the agent to "set up the orchestral samples for Oubliette",
or follow the steps under [Without an agent](#without-an-agent).

## How a theme works

You never have to touch these files, but knowing the words helps you ask for what you want.
Each piece of music is a **theme**: one JSON file for one place or situation in your game.

| Part | What it is | In The Hollow Pass |
| --- | --- | --- |
| **Tracks** | The band: one instrument each. | cello, harp, violins, war drums… |
| **States** | Sections the game can switch between. | `explore`, `combat`, `resolve` |
| **Layers** | Groups of tracks that come and go with intensity. | the violin tune enters as tension rises |
| **Cues** | Short pieces: bridges between states, stings on top. | a one-bar drum pickup into combat |
| **Transitions** | When and how one state hands over to another. | combat waits for the next bar |
| **Scenarios** | Scripted play-throughs for listening. | the encounter in the recording above |

A **pack** is a set of themes exported together. The same score always produces the same
audio. The full format is in [skills/theme-format.md](skills/theme-format.md).

## Without an agent

Install the command globally:

```sh
npm install --global @erudiet/oubliette
```

Then, in your game's folder:

```sh
oubliette init                  # set up folders and agent skills (once per game)
oubliette new theme forest      # write a starter score to music/themes/forest.theme.json
oubliette preview               # open the player
oubliette new pack soundtrack   # collect every theme into a pack
oubliette export                # write the stems and manifest to assets/music/soundtrack/
```

Edit `forest.theme.json` while the player is open and it reloads. To hear a complete score
straight away, run `oubliette preview` and pick **The Crypt** from the library.

For the orchestral samples, clone this repository, put VSCO inside it and point Oubliette at it:

```sh
git clone https://github.com/erudiet/oubliette.git
git clone --depth 1 --branch SFZ https://github.com/sgossner/VSCO-2-CE.git oubliette/sfz/VSCO-2-CE
export OUBLIETTE_ROOT="$PWD/oubliette"     # add this to your shell profile
oubliette check-samples                    # lists anything still missing
```

A missing sample never breaks a render: that instrument stays silent and you get a warning.
The choir preset also needs [MuseScore General](https://ftp.osuosl.org/pub/musescore/soundfont/MuseScore_General/MuseScore_General.sf3)
at `sf2/MuseScore_General.sf3` and `fluidsynth`.

<details>
<summary>All commands</summary>

| Command | What it does |
| --- | --- |
| `oubliette` | Open the player |
| `oubliette init` | Set up a game project |
| `oubliette new theme <name>` | Write a starter theme |
| `oubliette new pack <name>` | Bundle themes into a pack |
| `oubliette preview [file]` | Listen to a theme, pack or export |
| `oubliette validate <file>` | Check a theme or pack |
| `oubliette render <theme>` | Render states and cues to WAV (`--only explore` for one) |
| `oubliette audit <theme>` | Measure every transition and loop |
| `oubliette balance <theme>` | Measure each state's loudness and each layer's share of the mix |
| `oubliette presets [query]` | Browse instrument presets |
| `oubliette export [pack]` | Export stems and a manifest |
| `oubliette check-samples` | List missing sample libraries |
| `oubliette docs [name]` | Read the writing guides |

Add `--json` for machine-readable output, or `--help` for every option.

</details>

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

- Four agent skills in `.agents/skills/`, linked from `.claude/skills/`. Skip with `--no-skills`.
- The `oubliette` MCP server in `.mcp.json` and `.codex/config.toml`. Skip with `--no-mcp`.
- `.oubliette/` (cache and renders) and the genre folder in `.gitignore`.

Rerunning `init` keeps your existing settings, guides and server entries. Other MCP
clients can launch `oubliette-mcp` over stdio from the game directory.

</details>

## For coding agents

Follow these steps when a user asks you to set up Oubliette in their game.

1. Check `node --version` is 26 or newer.
2. In the game's root folder, run `npm install --save-dev @erudiet/oubliette`, then
   `npx oubliette init`. This writes `oubliette.json`, the music folders, the skills in
   `.agents/skills/` and the MCP server configuration.
3. The skills and MCP server may not load until the next session. Until then, read
   `.agents/skills/compose-theme/SKILL.md` and follow it for any request to write, change,
   fix or export music. Use `.agents/skills/review-mix/SKILL.md` for mix problems and
   `.agents/skills/research-genre/SKILL.md` for styles.
4. Run commands as `npx oubliette <command>`. `npx oubliette --help` lists them.
5. To let the user listen, start `npx oubliette preview <theme or pack>` in the
   background. It opens a desktop window and keeps running.
6. For the orchestral samples, follow the steps under [Without an agent](#without-an-agent)
   and set `OUBLIETTE_ROOT` for your commands. `npx oubliette check-samples` lists what is missing.

## Development

```sh
npm ci
npm run build
npm test                 # engine tests
npm run test:preview     # mixer and desktop player tests
npm run preview          # run the player from source
npm run oubliette -- <command>
```

Read [AGENTS.md](AGENTS.md) before changing the engine: renders must stay deterministic,
and it lists the rules that keep loops and transitions seamless.

## Licence

MIT. See [LICENSE](LICENSE), and [NOTICE.md](NOTICE.md) for sample and font credits.
