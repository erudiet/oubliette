---
name: review-mix
description: Diagnose or fix masking, weak layers, peaks, stereo problems or level jumps in an Oubliette theme or rendered WAV.
---

# Review a mix

**No wind.**

Identify what the player should hear and where it gets lost. Use [Mixing](../../../skills/mixing.md)
for commands and measurement criteria. Prefer the `oubliette` MCP tools for analysis,
balance, rendering and audits when available. Otherwise use the CLI. Keep source files
unchanged for a review.

- **WAV only.** Run `analyze <file.wav>`. Give timestamps and describe what the recording supports.
  Avoid attributing a problem to a specific stem without isolated audio.
- **Theme.** Read the brief. If the intended texture is unclear, use the lookup step of
  [research-genre](../research-genre/SKILL.md). Compare the schedule, affected stems and mix at
  the relevant intensities. Audit transitions for problems at state changes.
- **Requested fix.** Save a baseline render. Make the smallest useful change, then render to a
  separate directory with the same seed and target. Compare the same bars and recheck other states
  sharing the track.

Lead with the most audible issue. Give the state or timestamp, evidence and recommended change.
Separate listening observations from measurements, and report any side effects of a fix.
