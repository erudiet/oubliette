# Sources

A starting list, checked in December 2026. Sizes are the repository's download size. Each licence is the one
its repository or page declares; read it again on the page before recommending, since terms change. Search
past this list whenever the genre wants something it lacks.

Most libraries below are SFZ under [github.com/sfzinstruments](https://github.com/sfzinstruments), whose
[site](https://sfzinstruments.github.io/) lists more. Download one as a zip from its GitHub page (Code →
Download ZIP) or with `git clone --depth 1`.

## Already wired into the presets

| Source | Licence | Size, format | Where it goes | Played by |
|---|---|---|---|---|
| [VSCO 2 Community Edition](https://github.com/sgossner/VSCO-2-CE) 1.1.0 | CC0 | 3 GB, WAV | `sfz/VSCO-2-CE/` | 78 presets: orchestra, sampled percussion, every `sfz/oubliette` map |
| [MuseScore General](https://ftp.osuosl.org/pub/musescore/soundfont/MuseScore_General/MuseScore_General.sf3) | MIT | 38 MB, SF3 | `sf2/MuseScore_General.sf3` | `choir-cathedral`, with `fluidsynth` |

VSCO: take the [1.1.0 zip](https://github.com/sgossner/VSCO-2-CE/archive/refs/tags/1.1.0.zip) and rename its
folder `VSCO-2-CE-1.1.0` to `sfz/VSCO-2-CE`, or `git clone --depth 1 --branch SFZ
https://github.com/sgossner/VSCO-2-CE.git sfz/VSCO-2-CE`. The default `master` branch holds the WAVs without
the `.sfz` maps. `fluidsynth`: `brew install fluid-synth` or `apt install fluidsynth`.

## Orchestra, folk and world

| Source | Licence | Size, format | Sound |
|---|---|---|---|
| [VCSL](https://github.com/sgossner/VCSL) | CC0 | 3.9 GB, WAV, no maps | Versilian's catch-all: aerophones, chordophones, idiophones, membranophones, electrophones |
| [cithara-barbarica](https://github.com/sfzinstruments/cithara-barbarica) | CC0 | 168 MB, WAV | 10-string medieval lyre |
| [Karoryfer.HorsePulse](https://github.com/sfzinstruments/Karoryfer.HorsePulse) | CC0 | 137 MB, WAV | bass tagelharpa, pizzicato |
| [hungarian_zither](https://github.com/sfzinstruments/hungarian_zither) | CC0 | 660 MB, FLAC | zither |
| [aliexpress-erhu](https://github.com/sfzinstruments/aliexpress-erhu) | CC0 | 78 MB, WAV | erhu |
| [ganjo](https://github.com/sfzinstruments/ganjo) | CC0 | 22 MB, WAV | guitar banjo |
| [karoryfer.squidpipes](https://github.com/sfzinstruments/karoryfer.squidpipes) | CC0 | 42 MB, WAV | pipes (see its page) |
| [dsmolken.double-bass](https://github.com/sfzinstruments/dsmolken.double-bass) | CC0 | 252 MB, WAV | solo double bass |
| [karoryfer.war-tuba](https://github.com/sfzinstruments/karoryfer.war-tuba) | CC0 | 103 MB, WAV | tuba |
| [karoryfer.bear-sax](https://github.com/sfzinstruments/karoryfer.bear-sax), [weresax](https://github.com/sfzinstruments/karoryfer.weresax) | CC0 | 120–190 MB, WAV | saxophones |
| [MTG.SoloSax](https://github.com/sfzinstruments/MTG.SoloSax) | CC BY 4.0 | 99 MB, FLAC | soprano to baritone sax |
| [Ixox.Flute](https://github.com/sfzinstruments/Ixox.Flute) | CC BY 4.0 | 9 MB, FLAC | flute |

## Keys

| Source | Licence | Size, format | Sound |
|---|---|---|---|
| [Osiris_Piano](https://github.com/sfzinstruments/Osiris_Piano) | CC0 | 437 MB, FLAC | Versilian and Karoryfer upright |
| [BengtNilsson.HeadroomPiano](https://github.com/sfzinstruments/BengtNilsson.HeadroomPiano) | CC BY 4.0 | 134 MB, FLAC | Yamaha C3 grand |
| [SalamanderGrandPiano](https://github.com/sfzinstruments/SalamanderGrandPiano) | CC BY 3.0 | FLAC | Yamaha C5 grand, v3 |

## Drums and percussion

| Source | Licence | Size, format | Sound |
|---|---|---|---|
| [virtuosity_drums](https://github.com/sfzinstruments/virtuosity_drums) | CC0 | 1.2 GB, FLAC and WAV | full acoustic kit, Versilian and Karoryfer |
| [karoryfer.big-rusty-drums](https://github.com/sfzinstruments/karoryfer.big-rusty-drums) | CC0 | 590 MB, FLAC | big, trashy kit |
| [karoryfer.swirly-drums](https://github.com/sfzinstruments/karoryfer.swirly-drums) | CC0 | 820 MB, WAV | kit |
| [karoryfer.unruly-drums](https://github.com/sfzinstruments/karoryfer.unruly-drums) | CC0 | 643 MB, FLAC | every drum with snare wires, kick included |
| [karoryfer.frankensnare](https://github.com/sfzinstruments/karoryfer.frankensnare) | CC0 | 329 MB, FLAC | many snares |
| [Karoryfer.TheHatWithThePhat](https://github.com/sfzinstruments/Karoryfer.TheHatWithThePhat) | CC0 | 634 MB, WAV | a giant hi-hat of two rides |
| [body_percussion](https://github.com/sfzinstruments/body_percussion) | CC0 | 37 MB, WAV | claps, stomps, body hits |
| [DrumGizmo.DRSKit](https://github.com/sfzinstruments/DrumGizmo.DRSKit) | CC BY 4.0 | 718 MB, FLAC | multi-mic rock kit |
| [WilkinsonAudio.NakedDrums](https://github.com/sfzinstruments/WilkinsonAudio.NakedDrums) | CC BY 4.0 | 1.2 GB, FLAC | multi-mic kit, 10 round robins |

## Bass and guitar

| Source | Licence | Size, format | Sound |
|---|---|---|---|
| [karoryfer.black-and-blue-basses](https://github.com/sfzinstruments/karoryfer.black-and-blue-basses) | CC0 | 960 MB, WAV | bass guitars |
| [karoryfer.meatbass](https://github.com/sfzinstruments/karoryfer.meatbass) | CC0 | 243 MB, WAV | bass guitar; Karoryfer also has pastabass, growlybass, swagbass, fashionbass, sneakybass |
| [karoryfer.black-and-green-guitars](https://github.com/sfzinstruments/karoryfer.black-and-green-guitars) | CC0 | 443 MB, WAV | electric guitars |

## Sampled synths and General MIDI

| Source | Licence | Size, format | Sound |
|---|---|---|---|
| [karoryfer.cowsynth](https://github.com/sfzinstruments/karoryfer.cowsynth) | CC0 | 13 MB, WAV | pads, plucks and organs from a sampled synth |
| [karoryfer.caveman-cosmonaut](https://github.com/sfzinstruments/karoryfer.caveman-cosmonaut) | CC0 | 92 MB, WAV | sample-based synth |
| [GeneralUser GS](https://github.com/mrbumpy409/GeneralUser-GS) | own licence: free for music, commercial included | SF2 | a whole General MIDI bank; its author notes some sample origins are unknown |

## Free synths

The engine hosts no plugins; its own synth (subtractive, FM, Karplus-Strong, supersaw) covers most synth
roles through a patch. When a genre wants one particular synth's voice, render it to a multisample and map it:
[pedalboard](https://pypi.org/project/pedalboard/) (`pip install pedalboard`, 0.7.4 or later) loads a VST3 or
AU instrument and renders MIDI notes to audio, one WAV per note and velocity, and an `.sfz` maps them.

| Synth | Licence | Sound |
|---|---|---|
| [Surge XT](https://surge-synthesizer.github.io/) | GPL-3.0 | hybrid synth, huge preset library |
| [Dexed](https://asb2m10.github.io/dexed/) | GPL-3.0 | DX7 FM, reads DX7 cartridges |
| [Odin 2](https://thewavewarden.com/odin2) | open source | analog-style polysynth |

## Breaks and loops

| Source | Licence | Notes |
|---|---|---|
| a CC0 kit above, programmed in kit lanes | CC0 | follows any tempo and stays deterministic; the first choice when a groove will do |
| [Freesound](https://freesound.org/search/) | per sound: filter License to Creative Commons 0 | originals need a free account; credit CC BY sounds |
| [MusicRadar SampleRadar](https://www.musicradar.com/news/tech/sampleradar-222731) | free; read the terms on each pack's page | magazine giveaway packs of breaks and loops |
| Reddit: r/Drumkits, r/WeAreTheMusicMakers free-pack threads | per post | manual download; take only packs whose author states original, royalty-free sounds |

## Ambience and effects

Oubliette renders music; these suit cues, risers and the game's own sound.

| Source | Licence | Notes |
|---|---|---|
| [Freesound](https://freesound.org/search/) | per sound | field recordings, textures, impacts |
| [Sonniss GDC Game Audio Bundle](https://sonniss.com/gameaudiogdc) | royalty-free, commercial use, read the bundled licence | tens of GB of game sound effects released each year |
