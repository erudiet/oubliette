import { readFileSync } from "node:fs";
import { resolve as resolvePath } from "node:path";
import type { StereoBuffer } from "../dsp.js";
import { fileRevision } from "../util/project.js";
import { decodeWav } from "../util/wav.js";

const cache = new Map<string, { revision: string; buf: StereoBuffer }>();

/** Reuse decoded samples until their files change, even in a long-lived MCP server. */
export function loadSample(file: string, projectRoot: string): StereoBuffer {
  const path = resolvePath(projectRoot, file);
  const revision = fileRevision(path);
  const hit = cache.get(path);
  if (hit?.revision === revision) return hit.buf;
  if (revision === "missing") throw new Error(`sample not found: ${file} (looked in ${path})`);
  if (/\.flac$/i.test(path)) throw new Error(`FLAC samples are not supported yet: ${file}`);
  const buf = decodeWav(readFileSync(path));
  cache.set(path, { revision, buf });
  return buf;
}

export function clearSampleCache(): void { cache.clear(); }
