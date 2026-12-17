/** Persistent, bit-exact cache for post-track-processing stem buffers. */

import { createHash } from "node:crypto";
import {
  closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readdirSync, readSync, renameSync, rmSync, writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { makeBuffer, type StereoBuffer } from "../dsp.js";

const MAGIC = "OUBSTEM1";
const HEADER_BYTES = 80;
let tempCounter = 0;

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => canonical(item));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const item = (value as Record<string, unknown>)[key];
      if (item !== undefined) out[key] = canonical(item);
    }
    return out;
  }
  if (typeof value === "number" && !isFinite(value)) return String(value);
  return value;
}

export function contentDigest(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
}

export function fileDigest(path: string): string {
  if (!existsSync(path)) return "missing";
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

let rendererDigest: string | undefined;

/**
 * Hash the built engine, so synthesis or DSP changes invalidate old stems even
 * when a theme and its presets did not change. Source-mode runners are covered
 * too: they hash the TypeScript files beside this module.
 */
export function rendererFingerprint(): string {
  if (rendererDigest) return rendererDigest;
  // the whole engine: this file sits one folder below its root
  const root = dirname(dirname(fileURLToPath(import.meta.url)));
  const files: string[] = [];
  const walk = (dir: string, rel: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.isDirectory()) walk(join(dir, e.name), `${rel}${e.name}/`);
      else if (/\.(js|ts)$/.test(e.name) && !e.name.endsWith(".d.ts")) files.push(`${rel}${e.name}`);
    }
  };
  walk(root, "");
  const hash = createHash("sha256");
  for (const name of files) {
    hash.update(name);
    hash.update(readFileSync(join(root, name)));
  }
  rendererDigest = hash.digest("hex");
  return rendererDigest;
}

function slotName(trackId: string): string {
  const readable = trackId.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "track";
  return `${readable}-${contentDigest(trackId).slice(0, 10)}.dsc`;
}

function matches(header: Buffer, size: number, key: string, sampleRate: number, length: number): boolean {
  return size === HEADER_BYTES + length * Float32Array.BYTES_PER_ELEMENT * 2
    && header.toString("ascii", 0, 8) === MAGIC && header.toString("ascii", 8, 72) === key
    && header.readUInt32LE(72) === sampleRate && header.readUInt32LE(76) === length;
}

/** Planning parallel work needs only the header, even for multi-minute stems. */
export function hasStemCache(cacheDir: string, trackId: string, key: string, sampleRate: number, length: number): boolean {
  let fd: number | undefined;
  try {
    fd = openSync(join(cacheDir, slotName(trackId)), "r");
    const header = Buffer.alloc(HEADER_BYTES);
    return readSync(fd, header) === HEADER_BYTES && matches(header, fstatSync(fd).size, key, sampleRate, length);
  } catch {
    return false;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** Load an exact Float32 stem buffer, or return undefined on any stale/corrupt entry. */
export function loadStemCache(
  cacheDir: string, trackId: string, key: string, sampleRate: number, length: number,
): StereoBuffer | undefined {
  const path = join(cacheDir, slotName(trackId));
  if (!existsSync(path)) return undefined;
  try {
    const data = readFileSync(path);
    const bytesPerChannel = length * Float32Array.BYTES_PER_ELEMENT;
    if (!matches(data, data.length, key, sampleRate, length)) return undefined;

    const out = makeBuffer(length, sampleRate);
    data.copy(
      Buffer.from(out.left.buffer, out.left.byteOffset, out.left.byteLength),
      0, HEADER_BYTES, HEADER_BYTES + bytesPerChannel,
    );
    data.copy(
      Buffer.from(out.right.buffer, out.right.byteOffset, out.right.byteLength),
      0, HEADER_BYTES + bytesPerChannel,
    );
    return out;
  } catch {
    return undefined;
  }
}

/** Atomically replace one track's cache slot, bounding the cache at one window per stem. */
export function saveStemCache(cacheDir: string, trackId: string, key: string, buf: StereoBuffer): void {
  mkdirSync(cacheDir, { recursive: true });
  const path = join(cacheDir, slotName(trackId));
  const tmp = `${path}.${process.pid}.${tempCounter++}.tmp`;
  const header = Buffer.alloc(HEADER_BYTES);
  header.write(MAGIC, 0, "ascii");
  header.write(key, 8, "ascii");
  header.writeUInt32LE(buf.sampleRate, 72);
  header.writeUInt32LE(buf.length, 76);
  const left = Buffer.from(buf.left.buffer, buf.left.byteOffset, buf.left.byteLength);
  const right = Buffer.from(buf.right.buffer, buf.right.byteOffset, buf.right.byteLength);
  let fd: number | undefined;
  try {
    fd = openSync(tmp, "w");
    // Write the three views separately. Buffer.concat would briefly double a
    // full-length stem's memory footprint, which is substantial on long songs.
    writeFileSync(fd, header);
    writeFileSync(fd, left);
    writeFileSync(fd, right);
    closeSync(fd);
    fd = undefined;
    renameSync(tmp, path);
  } finally {
    if (fd !== undefined) closeSync(fd);
    rmSync(tmp, { force: true });
  }
}
