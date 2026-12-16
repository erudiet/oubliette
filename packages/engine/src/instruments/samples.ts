/**
 * Sample files, read once per process. Nothing here is random, so the same
 * file always decodes to the same buffer.
 */

import { existsSync, readFileSync } from "node:fs";
import { resolve as resolvePath } from "node:path";
import type { StereoBuffer } from "../dsp.js";
import { decodeWav } from "../util/wav.js";

const cache = new Map<string, StereoBuffer>();

/** Loads and caches a WAV. Cleared between processes, not between renders. */
export function loadSample(file: string, projectRoot: string): StereoBuffer {
  const path = resolvePath(projectRoot, file);
  const hit = cache.get(path);
  if (hit) return hit;
  if (!existsSync(path)) throw new Error(`sample not found: ${file} (looked in ${path})`);
  if (/\.flac$/i.test(path)) throw new Error(`FLAC samples are not supported yet: ${file}`);
  const buf = decodeWav(readFileSync(path));
  cache.set(path, buf);
  return buf;
}

export function clearSampleCache(): void { cache.clear(); }
