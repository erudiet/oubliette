# The Hollow Pass

An Oubliette score for exploration and combat, written for strings, harp and war drums
in 6/8.

[▶ Full track (3:46)](the-hollow-pass.mp3?raw=true) ·
[▶ The transition into combat (0:42)](the-hollow-pass-transition.mp3?raw=true) ·
[Read the score](the-hollow-pass.theme.json)

Listen for the cello's first five notes. At **2:00** the violins take up the same tune
over war drums and short, fast bow strokes. The pulse stays in 6/8 throughout.

| Time | What you hear | What the game did |
| --- | --- | --- |
| 0:00 | Cello and harp introduce the tune over low strings. | Starts in `explore` at low intensity. |
| 1:00 | A violin line enters. | Intensity rises past 0.33, so the `song` layer fades in. |
| 1:24 | The cellos start marking out the combat rhythm. | Intensity passes 0.68, so the `pace` layer joins. |
| 1:58 | A drum pickup and rising strings play over the last bar of exploration. | The game requests `combat`. The `pursuit` bridge plays on top. |
| 2:00 | The drums land on the downbeat as the exploration instruments ring out. | `combat` starts on the bar line, with the `impact` stinger. |
| 2:48 | Higher violins, a cello countermelody and field snare join the fight. | Intensity reaches 1, bringing in `crest` and `charge`. |
| 3:36 | The ensemble plays the opening figure together and lets the last chord decay. | The game requests `resolve` at the next phrase. |

## How it is written

The whole score is one JSON file. These are the parts that make the recording above.

**Layers** group tracks, and each state says at which intensity a layer plays:

```json
"layers": {
  "ground": { "tracks": ["bass", "harp", "cello", "steel", "skins", "weight"] },
  "song":   { "tracks": ["song"] },
  "pace":   { "tracks": ["drive", "tremor"] }
},
"states": {
  "explore": {
    "bars": 40,
    "layers": {
      "song": { "intensity": [0.33, 1], "at": "bar", "fadeIn": 5, "fadeOut": 6 },
      "pace": { "intensity": [0.68, 1], "at": "bar", "fadeIn": 4, "fadeOut": 4 }
    }
  }
}
```

**Transitions** say when and how one state hands over to the next. Here combat waits for
the next bar, plays a one-bar drum pickup over the end of exploration, and lets the old
state ring out instead of fading it:

```json
{ "from": "explore", "to": "combat", "leave": "bar", "enter": "start",
  "fadeOut": 0, "fadeIn": 0,
  "bridge": "pursuit", "bridgeMode": "overlay", "stinger": "impact" }
```

**Scenarios** script a play-through for auditioning. The recording follows `the-pass`:

```json
{ "name": "the-pass", "duration": 221.8, "intensity": 0.15, "events": [
  { "at": 0,      "request": "explore" },
  { "at": 59,     "intensity": 0.51 },
  { "at": 83,     "intensity": 0.74 },
  { "at": 118,    "request": "combat" },
  { "at": 167.36, "intensity": 1 },
  { "at": 215,    "request": "resolve" }
]}
```

## Try a different encounter

Change the time of the `combat` request, or open the score in the player and trigger
it yourself. Oubliette waits for the first downbeat with room for the one-bar pickup.
If combat subsides, the music returns to exploration at the end of a four-bar phrase.

The MP3s need no setup. Playing the score yourself needs the free
[VSCO 2 Community Edition](https://github.com/sgossner/VSCO-2-CE) orchestral samples
(CC0, about 3 GB) in a clone of this repository:

```sh
git clone https://github.com/erudiet/oubliette.git
cd oubliette
git clone --depth 1 --branch SFZ https://github.com/sgossner/VSCO-2-CE.git sfz/VSCO-2-CE
export OUBLIETTE_ROOT="$PWD"

oubliette check-samples
oubliette preview examples/the-hollow-pass/the-hollow-pass.theme.json
```

To render the scripted encounter and check every transition, run the audit and listen
to `.oubliette/pass-audit/scenario-the-pass.wav`:

```sh
oubliette audit examples/the-hollow-pass/the-hollow-pass.theme.json --out .oubliette/pass-audit
```
