---
name: find-sounds
description: Scout sample libraries, instruments, synths and breaks for a requested genre, with download links and licence information. Use only on explicit request.
disable-model-invocation: true
argument-hint: "<genre or style>"
---

# Scout sounds

Use the style in `$ARGUMENTS` or the user's request. If omitted, infer it from the music project's
themes and instructions. Otherwise assume a fantasy game score and say so. Provide a report.
Leave downloads and installation to the user.

1. **List the roles.** Use the project's existing style guides if available. Describe the sound
   needed for each role, including any distinctive gesture such as a break or choir response.
2. **Check local options.** Use the `oubliette` MCP `presets` tool or `oubliette presets <tag>`,
   then run `oubliette check-samples`.
   Consider a [custom patch](../../../skills/theme-patches.md) where appropriate. Assign each role
   a playable option or explain the gap (absent, wrong character or missing samples).
3. **Only for gaps**, consult [SOURCES.md](SOURCES.md), search for alternatives and
   [check each candidate](EVALUATE.md). Pick at most two per role. For unfilled roles say what
   you tried and what remains uncertain.
4. **Report coverage first.** If the local collection covers the brief, stop there. Otherwise
   give a table with role, source link, licence evidence, size, format and destination.
   Include applicable setup notes and required attribution.
