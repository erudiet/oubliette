# Fantasy

How to score a fantasy game theme with the `fantasy/` presets. Read `adaptive-music` first: it decides the
structure (states, layers, transitions); this decides what the states sound like.

The reference points are orchestral RPG scores and their folk and medieval sources: a small orchestra, a few
folk soloists, a choir, hand and war drums. Everything is acoustic or sounds as if it could be. Synth presets here
imitate instruments or air; a sound that reads as "synthesizer" breaks the world.

## One theme, one identity

A theme is one place or faction heard in several moods. Fix these once for the whole theme and every state
inherits them:

- **A tonic.** All states share it. Mood changes come from the mode over that tonic, never from moving the tonic.
- **A motif.** Three to six notes with a recognisable rhythm. Every state states it at least once: whole in
  explore, fragmented in tension, in the bass or brass in combat, augmented (twice as slow) in boss, in major in
  victory.
- **A signature colour.** One solo instrument that belongs to this theme and no other in the pack (`flute-wood`
  for a forest, `fiddle-solo` for a village, `shawm-market` for a city, `choir-monks` for a crypt).

## Mode by mood

Over a tonic of D, as an example. Changing mode over a fixed tonic is what lets two states overlap during a
transition without a wrong-sounding bar.

| mood | mode | the note that carries it |
|---|---|---|
| wonder, open country, magic | lydian (D E F# G# A B C#) | the raised fourth, G# |
| home, village, safety | ionian or mixolydian | mixolydian's flat seventh, C, for folk tunes |
| adventure, travel, bittersweet | dorian (D E F G A B C) | the raised sixth, B, over a minor chord |
| sorrow, ruins, night | aeolian (D E F G A Bb C) | the flat sixth, Bb |
| threat, the alien, the ancient | phrygian (D Eb F G A Bb C) | the flat second, Eb, falling to D |
| boss, sorcery, the desert | phrygian dominant (D Eb F# G A Bb C) | Eb against F# |

Dorian is the default for a theme that must serve both calm and combat: it shares six notes with aeolian and
with mixolydian, so its neighbours are one accidental away in either direction.

Chords that sound like fantasy rather than pop: i–VII–VI–VII (aeolian), i–IV–i–VII (dorian, the major IV is the
colour), I–II–I (lydian), i–bII–i (phrygian), and any progression that moves the bass by step under a held
upper voice. Open fifths and suspended fourths over the tonic read as old; thirds read as warm.

## Scoring each state

Tempo is shared by the whole theme (see `adaptive-music`), so energy comes from subdivision and orchestration,
never from bpm. Pick a theme tempo where both extremes work: 80–100 bpm lets explore breathe in half notes and
combat drive in sixteenths.

| state | mode | foreground | bed | rhythm | avoid |
|---|---|---|---|---|---|
| **explore** | dorian, lydian, ionian | signature solo, `flute-concert`, `oboe-pastoral`, `clarinet-dusk`; long phrases with rests | `violins-hush`, `violas-hush`, `celli-hush`, `pad-moonlit`; `harp-concert` or `harp-hearth` broken chords | none, or `basses-pizzicato` on beat 1; `kit-tavern` only for towns | brass above mezzo-piano; any constant percussion |
| **town** | ionian, mixolydian | `fiddle-solo`, `whistle-tin`, `lute-minstrel`; dance rhythms, 8-bar tunes with a repeat | `pad-ember`, `drone-wheel` on root and fifth, `celli-pizzicato` bass | `kit-tavern`: `d` on strong beats, `t` on offbeats | reverb long enough to blur the dance |
| **dungeon** | aeolian, phrygian | almost nothing: single `chime-fae` or `music-box` notes, a `voice-wisp` phrase every eight bars | `pad-crypt`, `drone-deep`, `celli-hush` open fifth, `wind-moor` | one `drum-gran-cassa` at velocity 0.3 every two or four bars | melody that resolves; anything bright |
| **tension** | the theme's mode with the second flattened | motif fragments on `horns-muted`, `clarinet-dusk`, `violas-pizzicato` | `violins-tremolo` and `celli-tremolo` held, `basses-tremolo`, `drone-deep` | `timpani-royal` soft on the tonic, `kit-grove` `c` ticks, a `basses-spiccato` pulse on one note | full chords; a beat the listener could tap. Tension is a pulse, not a groove |
| **combat** | dorian or aeolian | motif on `horns-noble`, `trumpet-herald`, `trombones-solemn` in octaves; answered by `violins-sustain` | `celli-spiccato` and `violas-spiccato` ostinato in eighths or sixteenths, `basses-spiccato` on the beat | `kit-war`: `d` `l` `r` pattern, `K` on bar lines; `timpani-royal` on tonic and fifth | long rests; solo woodwinds; a melody so complete it tires on the tenth loop |
| **boss** | phrygian or phrygian dominant | `choir-cathedral` or `choir-monks` chanting the augmented motif; `trombones-solemn` and `tuba-deep` | combat's ostinato a third lower or doubled by `basses-spiccato`; `organ-cathedral` pedal | `kit-war` plus `kit-orchestra` `G` and `c` at phrase starts; `anvil-forge` offbeats | reusing combat unchanged: boss must add a colour combat never has (choir, organ or anvil) |
| **victory** | parallel major | motif in major on `trumpet-herald` and `horns-noble`, `violins-sustain` above | `harp-concert` rising arpeggios, `timpani-roll` into the final chord | `kit-orchestra` `c` on the arrival, `s` march figure | more than 4–8 bars: it is a one-shot, and it ends on the tonic chord with a clean ring |
| **defeat** | aeolian | `celli-sustain` or `oboe-pastoral` alone, descending | `violas-hush`, `pad-crypt` | one `G` (gong) or `drum-gran-cassa` at the start | resolution to major; rhythm |

## An older world: the river cities

For Mesopotamian, Bronze Age and desert-temple settings there is a second, smaller band. Run
`oubliette presets mesopotamian` for it:

- `lyre-hand` (the solo), `lyre-bull` (bass and drone, with a `buzz` control), `lute-longneck` (one sliding
  line), `pipes-twin` (twin reeds that beat against each other; give the drone pipe its own track),
  `voice-gala` (a lament singer; write the text with `syllables`), `drum-lilissu` (a tuned bronze
  kettledrum for the tonic and fifth), `kit-temple` (frame drum, sistrum, clappers, small cymbals) and
  `drip-cistern`.
- Write for it without chords: a drone, one tune played by two instruments that do not quite agree (the
  second an octave away and plainer), and two-note intervals. `"tuning": "pythagorean"` on the theme gives
  the pure fifths a lyre is tuned by.
- Mood still comes from mode over a fixed tonic. Each mode in the table above is one string lower than the
  one before it (lydian, ionian, mixolydian, dorian, aeolian, phrygian, locrian), so neighbouring states
  differ by one note.
- The orchestra can join it for weight (low strings and brass under a boss), but a violin tune or a
  trumpet melody over it breaks the world.

## Dungeon synth

The presets under `presets/dungeon/` (tag `dungeon`) are synths that sound like synths: the cheap
keyboard voices of lo-fi fantasy ambient. Use them when the brief wants that, and do not mix them with
the sampled orchestra in one state. Slickness is the failure mode.

| role | preset |
|---|---|
| pad, harmony | `hollow-pad`, `steady-choir`; `poly-juno-pad` for a warm room; `solina-strings`, the string machine, for the sad chords above them; `shimmer-pad` for the one unearthly thing |
| low sustain | `steady-strings-low`, `rite-floor` under it; `tagelharpa-syn`, a bowed drone on root and fifth |
| tune | `steady-bass-flute`; `steady-oboe` when it should be sour; `epic-horn-swell` for the same tune far off and twice as slow |
| figuration | `harp-pluck`; `lute-soft` under it; `harpsichord` for a brittle edge |
| organ | `steady-rot-organ` |
| voices | `sorcerer-incantor` (mono, sung in `syllables`), `sorcerer-cult-choir`; `host-cantor`, a mournful mono line; `vox-synth-choir`, big chords for the epic moment |
| brass | `epic-synth-brass`: low root-and-fifth blasts, two or three a phrase, for a boss and nothing else |
| bells | `tubular-bell`, `host-knell`, `archmage-bell`, `ritual-burial-gong`; `vigil-bell`, a low chapel bell |
| drums | `timpani`, `kit-rite` (lanes named as `kit-temple`'s are), `tabor` for a village dance; `kit-march`, a drum corps (bass drum, field snare, war drums, a floor drum, clash cymbals) for the fights that deserve one |

- 60–90 bpm, five to eight voices, fewer and longer notes. A flat second over a held tonic is the
  genre's sour interval.
- Each has one control, `brightness`; 0.5 is the patch as it was written. `harp-pluck` grows much louder
  as it brightens, so set its gain after its brightness.
- One hall for everything (`fdn`, decay 2.5–4.5 s), and the same tape insert on every track, since a
  theme has no master chain. Leave `wow` and `flutter` at 0.
- Chill and epic are the same band. A calm state is the harp, a pad and one tune; the epic one keeps them
  and adds the string machine, the horn, then brass, a choir and `kit-march`, in that order up the intensity
  ladder. Keep brass and the corps out of everything but the top states, so they still mean something.
- The presets come from dsgen, an earlier dungeon synth generator (`"source": "dsgen"`).
- For a pack of several themes, keep one set of seven notes and move the home note by a fifth from theme
  to theme.

## Orchestration rules that survive layering

Each layer of an adaptive state is heard alone at low intensity and summed at high intensity, so:

- **Give every instrument a register and keep it there.** Basses and tuba below C2–C3, celli and bassoon and
  horns C2–C4, violas and clarinet C3–C5, violins and flute and oboe above C4, sparkle (`glockenspiel-frost`,
  `chime-fae`, `pad-aether`) above C5. Two layers written in the same octave turn to mud when both are up.
- **One line per function.** At full intensity there is one melody, one countermelody at most, one bass line,
  one ostinato, one drum pattern. A layer adds a function; it does not double one that is already there, except
  at the octave.
- **Double for weight, not volume.** Horns with celli in unison is the heroic tenor line. Flute an octave above
  violins brightens a tune. Trombones and tuba in octaves is doom. Glockenspiel two octaves above a melody is
  magic.
- **Ranges are real.** Each sampled preset lists its `range`; a note outside it is silent. Check before
  transposing a part.
- **Short articulations need short notes.** Spiccato, staccato and pizzicato presets ignore the written
  duration; sustained presets hold for it. Leave a breath (a sixteenth) between repeated sustained notes so the
  second one re-attacks.
- **Velocity is the dynamic.** Sampled presets switch to a different recording as velocity rises: horns at 0.35
  are distant and mellow, at 0.95 they are a blare. Write phrases with a shape (0.5 rising to 0.8 and back)
  rather than a constant value, and write beds at 0.3–0.5.

## Controls

Every preset exposes named controls from 0 to 1 (`oubliette presets <name>` lists them). Set them on the track
that uses the preset. The ones worth reaching for:

- `brightness` on everything: lower it (0.25–0.4) for distance, night, dungeons and beds; raise it (0.6–0.75)
  for a soloist who must cut through combat. Darkening the bed is the cheapest way to make room for a melody.
- `softness` on sustained instruments: 0.5 and up turns a string section into a pad; 0 gives the bite a combat
  line needs.
- `ring` on plucked and struck instruments and kits: long for sparse music, short when the notes come fast.
- Character controls (`vowel`, `buzz`, `breath`, `motion`, `wear`) set an instrument's personality for the
  whole theme; choose once and leave them.

## Space and level

One hall for the whole theme, so every state sounds like the same place: an `fdn` reverb with a decay of
2.2–2.8 s for outdoor and town themes, 3–4 s for halls, crypts and temples. Send beds and choir generously,
soloists moderately, low drums and basses lightly, and keep the lowest octave out of the reverb with its low cut
at 150–200 Hz.

Export brings every state's full-intensity sum to the pack's loudness target, so track gains only set the
balance inside a state. Give explore, town and dungeon a `loudness` of -3 to -5 and leave combat, boss and
victory at 0: enough of a step for the fight to feel bigger, small enough that the transition does not read as
a jump in volume.
