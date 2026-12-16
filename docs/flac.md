# FLAC samples: plan

Status: not implemented. An sfz map that points at `.flac` samples fails
with a clear error naming the file. The VSCO-2-CE maps in use are all WAV.

The goal is to read FLAC sample libraries (the Sonatina Symphonic
Orchestra and the larger VSCO and Versilian sets ship FLAC) without giving
up determinism or adding native dependencies.

## Plan: a small pure-TypeScript decoder

FLAC is lossless and fully specified, so any correct decoder returns
exactly the samples that were encoded. Determinism therefore depends only
on correctness, and that can be checked: every FLAC file stores the MD5 of
its decoded PCM in STREAMINFO.

1. Write `util/flac.ts`, a decoder for what sample libraries use:
   - STREAMINFO
   - frames with fixed and LPC subframes
   - Rice partitions (both parameter widths)
   - stereo decorrelation (left/side, right/side, mid/side)
   - 16- and 24-bit depths

   Skip every other metadata block. This is about 500 lines with no
   dependencies.
2. After decoding, compute the MD5 of the PCM and compare it with
   STREAMINFO. On a mismatch, refuse to render and name the file. An encoder
   that wrote no MD5 (all zeros) gets a warning. Node's `crypto` supplies the
   MD5, so no package is needed.
3. Hook it into `loadSample`, which picks the decoder by magic bytes
   (`fLaC`). The sample cache and the sfz digest (which hashes the map text)
   stay as they are. Add the decoded PCM's MD5 to the renderer fingerprint
   inputs, so a changed library invalidates cached stems.
4. Test it against a handful of files encoded at different settings
   (`flac -0` to `-8`, mono and stereo, 16 and 24 bit). Compare against the
   STREAMINFO MD5s and against the WAV the files were made from.

## Fallback: decode once with an optional tool

If the decoder is not ready when a library is needed, the same hook can
shell out to `flac -d` (or `ffmpeg`) once per file. The result goes into a
content-addressed cache, `.cache/samples/<sha256 of the flac>.wav`, and is
verified against the STREAMINFO MD5. Renders then read only the cached WAV,
so they stay deterministic whichever tool made it. If the tool is missing,
the sample is silent and a warning is given, the same way `fluidsynth`
degrades for soundfonts.
