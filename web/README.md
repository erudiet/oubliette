# Oubliette web player

From the repository root, run `npm ci`, `npm run build`, `npm --prefix web test` and `node web/build-pack.mjs packs/<name>.pack.json`. It exports the pack and writes the playable FLAC stems and manifest of its first theme under `web/pack/` (ffmpeg required). The player reads the pack manifest, prefers lossless FLAC siblings of the named WAV files and falls back to WAV. It does not need the masters or mixes.

Run `python3 -m http.server 8080 --bind 127.0.0.1 --directory web` and visit [the player](http://127.0.0.1:8080/). Pick one of the theme's scenarios to hear a guided performance. In **Interactive**, choose a state, adjust intensity to bring in layers, or press a cue to request a musical accent. Manual state selections bypass the game’s minimum stay and retreat rules. The player still waits for the score’s beat and plays its pickups and fades. The meters show each layer’s gain during the transition.

## Embedding

Deploy `index.html`, `style.css`, `dist/` and `pack/` together on HTTPS. Keep the directory structure and serve JS as JavaScript. No server runtime is needed. A simple embed looks like this.

```html
<iframe title="Adaptive score" src="/music/" loading="lazy"
        style="display:block;width:100%;height:850px;border:0"></iframe>
```

The audio thread runs the engine's director and mixes stereo PCM. Interactive playback starts once the first looping state and cues have decoded. Switching states becomes available when the rest have loaded. Guided playback preloads the entire theme. The browser holds the active theme's stems in memory at four bytes per stereo frame plus decoding overhead. A theme of about 43 MiB of FLAC stems uses roughly 220 MiB of decoded PCM.

All audio delivered by a public player is downloadable. Keep commercial masters and private pack files off the public site. For a restricted preview, build a shorter or reduced score before exporting.
