---
name: research-genre
description: Find, research or expand local genre and subgenre guides. Use automatically before composing or revising Oubliette music.
---

# Find or research a genre

One skill handles every genre. The library consists of ordinary Markdown. Never generate a skill,
agent registration or Claude link for a genre.

## Search the music project first

1. Locate the project that owns the requested themes or pack. Use the user's project path and its
   instructions, or the current project for a new piece. Resolve the paths below from that root.
   If `oubliette.json` sets `genres`, use that folder everywhere `skills/genres/` appears below.
   The location of this skill, the engine and `OUBLIETTE_ROOT` can all differ from the music project.
2. Read the project's instructions and `skills/genres/index.md` if present. Follow the relevant family
   links. Check genre names, alternate spellings, subgenres, musical traits and scenes in the brief.
   Resolve a hybrid one style at a time.
3. Before declaring a gap, search the files too. The index may be missing or incomplete. Include
   ignored Markdown, filenames, headings and links, including earlier guides outside `skills/`.
   For example, from the music project, substitute the terms from the brief here.

   ```sh
   rg --files --hidden --no-ignore -g '*.md' -g '!**/{.git,node_modules,out,dist,.cache}/**' | rg -i 'dungeon|medieval|court'
   rg -in --hidden --no-ignore -g '*.md' -g '!**/{.git,node_modules,out,dist,.cache}/**' 'dungeon[ -]synth|medieval synth|court dance|plucked strings' .
   ```

   Open promising matches. Verify that a page actually explains the music. A mention, preset tag or
   link alone gives a lead. Prefer the user's guidance when a bundled reference also covers the style.

## Decide what is missing

- **Lookup or review only.** Return the matching paths and relevant choices, or say what is missing.
  Leave files untouched and stop here.
- **Covered.** Use the existing overview and closest branch directly. Skip new research and edits
  unless the user requested research or a refresh. A different location or mood can use the same style.
- **Partial.** Identify the missing musical decision. Research that gap and expand the existing local
  page. Add a linked branch only if the distinction changes the writing. For instance, a request for
  winter synth can extend a dungeon synth overview without replacing its medieval synth guide.
- **New.** Research the family and write a compact overview. Add branches as the evidence and brief
  warrant. A single focused page can be enough.

For a gap, explicit research request or refresh, follow [WRITING.md](WRITING.md) to check sources,
protect local files, write only the needed material and verify the result. Use existing research
directly when it covers the brief.

## Use the result

For a track, carry the selected guides and musical decisions back to [compose-theme](../compose-theme/SKILL.md)
and continue the original request in the same session. If already composing, resume the current step.
For a guide request, report the paths, what was reused or changed, sources and any remaining gaps.
