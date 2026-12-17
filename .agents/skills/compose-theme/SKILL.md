---
name: compose-theme
description: Compose or revise Oubliette tracks, states and cues, fix loop seams or repeated transitions, or export a music pack.
---

# Compose an adaptive theme

**No wind.**

Read the music project's instructions. Edit its JSON files directly. Read `oubliette.json` for project paths.
Prefer the `oubliette` MCP tools for the operations below when connected. Use `new_theme`
and `new_pack` for scaffolding. For CLI-only commands such as `preview`, or when MCP is
unavailable, run `npx --offline @erudiet/oubliette <command>` from a game with a local
dependency or `oubliette <command>` for a global install. In the engine checkout use
`npm run oubliette -- <command>` after `npm run build`. A [complete example](../../../test/fixtures/crypt.theme.json)
shows states, layers, cues and a scenario.

## Choose the starting point

- **Write or change music.** Automatically use [research-genre](../research-genre/SKILL.md) first.
  If it already selected guides for this brief, use those. Apply their musical choices to original phrases.
- **Fix a seam or repeated entrance.** Reproduce the problem with `audit <theme>`. For a loop check
  [loop closure](../../../skills/theme-effects.md#loop-closure). For a handoff check
  [Transitions](../../../skills/transitions.md). Consult the [director rules](../../../docs/director.md)
  for exact timing or custom scenarios. Use genre lookup if the fix needs new music.
- **Export only.** Go directly to delivery. Preserve the existing music.

## Write and check the requested change

1. **New theme or structural change.** Follow the [design steps](../../../skills/adaptive-music.md#design-the-theme-before-writing-notes).
   Show the states, grid, harmony, moves, layers and director settings. For a new file run
   `new theme <name>` (add `--dir` for a custom location). See [Theme format](../../../skills/theme-format.md) for the JSON.
   For a revision, keep unaffected choices intact.
2. **Band.** Check [instrument choice](../../../skills/instruments.md) and `presets <name>` for range,
   controls and availability. Open [Patches](../../../skills/theme-patches.md) for custom voices or kits.
3. **Parts.** Write one state at a time, calmest first. Use [Parts](../../../skills/theme-parts.md)
   for notes and patterns, [Effects](../../../skills/theme-effects.md) for inserts and
   [Automation](../../../skills/theme-automation.md) for lanes, sends and ducking.
   Run `validate <theme>`, `density <theme>`, `render <theme> --only <state>` and `balance <theme>`.
   Check [layer balance](../../../skills/mixing.md#locate-the-change) and resolve unexpected silence.
4. **Cues and moves.** Check [cue and transition fields](../../../skills/theme-format.md#cues).
   Run `audit <theme>` after changes. Fix flagged rows and repeat until each passes or has an
   intentional musical reason. Check the [listening examples](../../../skills/mixing.md#listen-and-report).

## Delivery

For a requested export, use the existing pack or run `new pack <name> <theme.json>...`.
Run `validate <pack>` and `export <pack>`. Use `--out` only for a dedicated export folder that can be replaced.
For interactive listening, open the export with `oubliette preview <dir>`.
Report the changed files, checks run, unresolved warnings and any playback checks still needed.
