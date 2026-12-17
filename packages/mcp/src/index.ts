#!/usr/bin/env node
/**
 * Oubliette MCP server.
 *
 * Deliberately thin. A theme is a file the agent edits with its own tools;
 * this server is the renderer and the critic, not a note editor. Each tool is
 * one operation from the engine's ops.ts, the same ones the CLI runs.
 * Relative paths resolve against the project root.
 */

import { resolve } from "node:path";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { Project, isProjectRoot, musicProject, ops, resolveProjectRoot } from "../../engine/dist/index.js";

const ROOT = resolveProjectRoot({ env: process.env.OUBLIETTE_ROOT, moduleUrl: import.meta.url, cwd: process.cwd() });
if (!isProjectRoot(ROOT)) {
  console.error(
    `oubliette: could not find the project root (a folder with presets/, skills/ and package.json).\n` +
    `  tried OUBLIETTE_ROOT=${process.env.OUBLIETTE_ROOT ?? "(unset)"}, the module's folder, and cwd=${process.cwd()}.\n` +
    `  Set OUBLIETTE_ROOT to the absolute path of the checkout.`,
  );
  process.exit(1);
}
const music = musicProject();
const project = new Project(ROOT, music, music?.dir ?? process.cwd());
const at = (p: unknown) => resolve(project.workspace, String(p));
const opt = (p: unknown) => (p === undefined ? undefined : at(p));

type Json = Record<string, unknown>;
interface Tool {
  description: string;
  properties: Json;
  required?: string[];
  run: (a: Json) => unknown;
}

const file = (what: string) => ({ type: "string", description: `${what}, absolute or relative to the project root` });
const outDir = { type: "string", description: "output folder (default under out/ in the project)" };

const TOOLS: Record<string, Tool> = {
  docs: {
    description:
      "Lists the project's guides when called without a name. Read `genres` for style lookup or `genres/index` " +
      "for the project's local library if listed. Use the full listed name for a genre. " +
      "Use `adaptive-music` for structure and `transitions` for handoffs. Read `theme-format` for the file, " +
      "or open `theme-parts`, `theme-patches`, `theme-effects` or `theme-automation` directly. " +
      "Use `instruments` and `mixing` for sound.",
    properties: { name: { type: "string", description: "document name, e.g. theme-format or genres/fantasy" } },
    run: (a) => (a.name ? ops.readDoc(project, String(a.name)) : ops.listDocs(project)),
  },
  presets: {
    description:
      "The instrument presets. With no query: every preset with its family, articulation, range and controls (each with its " +
      "description). With a preset name: its full detail and file. A family (strings, brass...) or tag filters the list.",
    properties: { query: { type: "string", description: "a preset name, a family, or a tag" } },
    run: (a) => {
      const q = a.query === undefined ? undefined : String(a.query);
      return q && project.presets.has(q) ? ops.presetDetail(project, q) : ops.listPresets(project, q);
    },
  },
  new_theme: {
    description: "Writes a small, valid starter theme to edit: two tracks, two layers, one looping state.",
    properties: {
      name: { type: "string" }, dir: { type: "string", description: "default project themes directory" },
      key: { type: "string" }, bpm: { type: "number" },
    },
    required: ["name"],
    run: (a) => ({ file: ops.newTheme(project, String(a.name), { dir: opt(a.dir), key: a.key as string, bpm: a.bpm as number }) }),
  },
  new_pack: {
    description: "Writes a pack file that lists theme files, with the default loudness target.",
    properties: {
      name: { type: "string" }, themes: { type: "array", items: { type: "string" } },
      dir: { type: "string", description: "default project packs directory" }, title: { type: "string" },
    },
    required: ["name", "themes"],
    run: (a) => ({ file: ops.newPack(project, String(a.name), (a.themes as string[]).map(at), { dir: opt(a.dir), title: a.title as string }) }),
  },
  validate: {
    description: "Checks a theme or pack file. Errors block render and export; read the warnings too. Cheap: run it after every edit.",
    properties: { file: file("theme or pack file") },
    required: ["file"],
    run: (a) => ops.validateFile(project, at(a.file)),
  },
  render: {
    description:
      "Renders a theme's states and cues to WAV previews (a loop plays twice, then out through its tail), with one stem per " +
      "layer and loudness per state. Unchanged tracks come from the stem cache.",
    properties: {
      file: file("theme file"), only: { type: "array", items: { type: "string" }, description: "state and cue names" },
      out: outDir, spectrogram: { type: "boolean" }, target: { type: "number", description: "LUFS (default -16)" },
    },
    required: ["file"],
    run: (a) => ops.renderThemeFile(project, at(a.file), {
      only: a.only as string[] | undefined, out: opt(a.out), spectrogram: a.spectrogram === true, target: a.target as number,
    }),
  },
  analyze: {
    description: "Measures a WAV: loudness, peak, spectrum balance, stereo width, and optionally writes a spectrogram PNG.",
    properties: { file: file("WAV file"), spectrogram: file("PNG to write") },
    required: ["file"],
    run: (a) => ops.analyzeWav(at(a.file), { spectrogram: opt(a.spectrogram) }),
  },
  balance: {
    description: "Per state: raw loudness, the gain export will apply, and how loud each layer is against the full mix.",
    properties: { file: file("theme file"), target: { type: "number" } },
    required: ["file"],
    run: (a) => ops.balanceThemeFile(project, at(a.file), { target: a.target as number }),
  },
  density: {
    description: "Per state and track, without rendering: notes per bar, polyphony, register, and octaves where three or more tracks crowd.",
    properties: { file: file("theme file") },
    required: ["file"],
    run: (a) => ops.densityThemeFile(project, at(a.file)),
  },
  audit: {
    description:
      "Plays every allowed state-to-state move the way the game's conductor will and writes each to a WAV: level step, " +
      "brightness jump, clicks at the seam, cut cue tails, and whether every looping stem closes its loop. Then runs " +
      "director scenarios (built-in flicker, short-fight, fight-then-<one-shot>, plus the theme's own) and reports each " +
      "timeline with state changes, entrances per state, stingers and the shortest stay: proof the music does not thrash. " +
      "See docs `director`.",
    properties: { file: file("theme file"), out: outDir, intensity: { type: "number", description: "0..1, default 1" } },
    required: ["file"],
    run: (a) => ops.auditThemeFile(project, at(a.file), { out: opt(a.out), intensity: a.intensity as number }),
  },
  export: {
    description: "Exports a pack: conductor stems and cues, 24-bit masters, full-mix loops and manifest.json.",
    properties: { file: file("pack file"), out: { type: "string", description: "dedicated output directory, defaults to the project output plus the pack name" } },
    required: ["file"],
    run: (a) => {
      const r = ops.exportPackFile(project, at(a.file), { out: opt(a.out) });
      return { outDir: r.outDir, warnings: r.warnings, notes: r.notes, rendered: r.rendered, cached: r.cached, manifest: "manifest.json" };
    },
  },
};

const server = new Server({ name: "oubliette", version: "0.1.0" }, { capabilities: { tools: {} } });

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: Object.entries(TOOLS).map(([name, t]) => ({
    name,
    description: t.description,
    inputSchema: { type: "object" as const, properties: t.properties, required: t.required ?? [] },
  })),
}));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const tool = TOOLS[req.params.name];
  if (!tool) return { isError: true, content: [{ type: "text", text: `unknown tool "${req.params.name}"` }] };
  try {
    const value = tool.run((req.params.arguments ?? {}) as Json);
    return { content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }] };
  } catch (e) {
    return { isError: true, content: [{ type: "text", text: (e as Error).message }] };
  }
});

await server.connect(new StdioServerTransport());
