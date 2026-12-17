# Research and update local guides

## Research and write

Search the web and open sources. Start with the user's references. Compare contrasting recordings,
interviews, liner notes and independent scene writing. Describe audible techniques in your own words.
Keep artist names and recording titles out of examples, tags and style instructions. Cite evidence
in the local guide with descriptive links. Distinguish published descriptions, what you heard and
your own writing suggestions. If research is limited, note the gap and leave unsupported claims out.

Give a composer something playable. Explain the pulse, harmony, registers, characteristic gesture,
variation and a common failure with a correction. Describe what carries the lowest layer, how intensity
changes it and what can ring across an exit. For hybrids, decide which style sets the grid and which
contributes a gesture. Check named presets, ranges, controls and kit lanes with Oubliette's `presets`
MCP tool or the CLI if unavailable. See [Choosing instruments](../../../skills/instruments.md) and
[Mixing](../../../skills/mixing.md) when needed.

## Keep the library local

- Reuse the project's existing local pages and filenames. Use the configured `genres` folder. Default to `skills/genres/<genre>.md` and
  `skills/genres/<style>.md` in the music project. Use relative links between overview and branches.
  Preserve the user's text, sources, naming and other branches. Link to shared references from a
  local supplement when the original is tracked or bundled.
- Before writing in Git, check each guide and the index with `git check-ignore -- <path>`. For a new,
  untracked file in a project without ignore rules, add just its repository-relative path, anchored with
  `/`, to the local exclude file reported by `git rev-parse --git-path info/exclude`. Preserve existing
  entries and verify the exclusion. Never hide a tracked edit or change the project's shared ignore
  rules. If local storage is unavailable, use the findings in the current request and mention the gap.
- When adding or expanding material, update one family entry in `skills/genres/index.md` with its
  aliases and relative overview link. Create that index only when needed. Leave shared Oubliette
  documentation and the skill directories unchanged.

## Verify the update

Check the links from the index through the relevant branches. Try new JSON or step strings in a
temporary theme, validate it and render the affected state. Check for warnings and silent parts.
