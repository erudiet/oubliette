import { parse } from "smol-toml";
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { E, ROOT, tempDir, writeJson } from "./helpers.mjs";

function game(t) {
  const dir = realpathSync(tempDir("game with spaces"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cli = (...args) => JSON.parse(execFileSync(process.execPath, [join(ROOT, "packages/cli/dist/index.js"), ...args, "--json"], {
    cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  }));
  return { dir, cli, read: path => readFileSync(join(dir, path), "utf8") };
}

test("init installs standalone skills with working references and preserves a game's edits", t => {
  const { dir, cli, read } = game(t);
  writeFileSync(join(dir, ".gitignore"), "saves/");
  cli("init");
  const ignore = read(".gitignore");
  assert.match(ignore, /^saves\/\n/);
  assert.match(ignore, /\/skills\/genres\//);
  for (const prefix of [".agents", ".claude"]) {
    for (const name of ["compose-theme", "research-genre", "review-mix", "find-sounds"]) {
      const file = join(prefix, "skills", name, "SKILL.md");
      for (const [, path] of read(file).matchAll(/\]\((?!https?:)([^)#]+)/g)) {
        assert.ok(existsSync(join(dir, dirname(file), path)), path);
      }
    }
  }
  writeFileSync(join(dir, ".agents/skills/compose-theme/SKILL.md"), "edited");
  writeFileSync(join(dir, "skills/genres/index.md"), "# My music");
  cli("init");
  assert.equal(read(".agents/skills/compose-theme/SKILL.md"), "edited");
  assert.equal(read(".gitignore"), ignore);
  assert.equal(cli("docs", "genres/index").text, "# My music");
  assert.equal(existsSync(join(dir, ".agents/skills/compose-theme/references/skills/genres/index.md")), false);
});

test("configured directories work from subfolders and explicit overrides take priority", t => {
  const { dir, cli, read } = game(t);
  const config = { themes: "scores", packs: "collections", genres: "notes/styles", output: "game/music" };
  writeJson(join(dir, "oubliette.json"), config);
  cli("init", "--no-skills");
  assert.equal(existsSync(join(dir, ".agents")), false);
  assert.equal(existsSync(join(dir, "notes/styles/index.md")), true);
  assert.equal(relative(dir, E.musicProject(join(dir, "scores")).packs), "collections");
  assert.throws(() => cli("new", "pack", "empty"), /No themes found/);
  cli("new", "theme", "woods");
  cli("new", "theme", "abbey", "--dir", "scores/chapter");
  cli("new", "pack", "all");
  assert.deepEqual(JSON.parse(read("collections/all.pack.json")).themes, ["../scores/chapter/abbey.theme.json", "../scores/woods.theme.json"]);
  assert.deepEqual(cli("validate", "collections/all.pack.json").warnings, []);
  cli("new", "pack", "one", "scores/woods.theme.json");
  assert.throws(() => cli("export"), /Multiple packs/);
  mkdirSync(join(dir, "game/music/one"));
  writeFileSync(join(dir, "game/music/one/keep"), "original");
  assert.throws(() => cli("export", "collections/one.pack.json"), /Refusing to replace/);
  assert.equal(read("game/music/one/keep"), "original");
  writeJson(join(dir, "oubliette.json"), { output: "../outside" });
  assert.throws(() => cli("init"), /inside/);
});

test("a fresh game exports audible stems into its own assets directory", t => {
  const { dir, cli, read } = game(t);
  cli("init", "--no-skills");
  cli("new", "theme", "forest");
  cli("new", "pack", "soundtrack");
  const result = cli("export");
  assert.deepEqual(result.warnings, []);
  assert.equal(relative(dir, result.outDir).split("\\").join("/"), "assets/music/soundtrack");
  const manifest = JSON.parse(read("assets/music/soundtrack/manifest.json"));
  const state = manifest.themes[0].states[0];
  assert.ok(Number.isFinite(state.loudness.lufs));
  assert.ok(existsSync(join(dir, ".oubliette/.cache/stems")));
  assert.ok(cli("export").cached > 0);
});

test("init registers a working project MCP server for both clients and preserves existing settings", t => {
  const { dir, cli, read } = game(t);
  const toml = '# keep this comment\n[mcp_servers.other]\ncommand = "other"';
  mkdirSync(join(dir, ".codex"));
  writeFileSync(join(dir, ".codex/config.toml"), toml);
  writeJson(join(dir, ".mcp.json"), { mcpServers: { other: { command: "other" } }, custom: true });
  cli("init", "--no-skills");
  const config = read(".codex/config.toml");
  assert.ok(config.startsWith(toml));
  const codex = parse(config).mcp_servers;
  const claude = JSON.parse(read(".mcp.json"));
  assert.equal(claude.custom, true);
  assert.equal(claude.mcpServers.other.command, "other");
  assert.deepEqual(claude.mcpServers.oubliette, { type: "stdio", ...codex.oubliette });
  const { command, args } = codex.oubliette;
  const response = execFileSync(command, args, {
    cwd: join(dir, "music"), encoding: "utf8",
    input: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: {
      name: "docs", arguments: { name: "genres/index" },
    } }) + "\n",
  });
  assert.equal(JSON.parse(response).result.content[0].text, read("skills/genres/index.md"));
  cli("init");
  assert.equal(read(".codex/config.toml"), config);
  assert.deepEqual(JSON.parse(read(".mcp.json")), claude);
});

test("MCP registration can be skipped and leaves custom or malformed entries alone", t => {
  const { dir, cli, read } = game(t);
  cli("init", "--no-mcp");
  assert.equal(existsSync(join(dir, ".codex/config.toml")), false);
  assert.equal(existsSync(join(dir, ".mcp.json")), false);
  writeFileSync(join(dir, ".mcp.json"), "{");
  assert.throws(() => cli("init"), /Could not register/);
  assert.equal(read(".mcp.json"), "{");
  assert.equal(existsSync(join(dir, ".codex/config.toml")), false);
  const claude = '{"mcpServers":{"oubliette":{"command":"custom"}}}';
  const codex = '[mcp_servers."oubliette"]\ncommand = "custom"\nenabled = false\n';
  writeFileSync(join(dir, ".mcp.json"), claude);
  mkdirSync(join(dir, ".codex"));
  writeFileSync(join(dir, ".codex/config.toml"), codex);
  cli("init");
  assert.equal(read(".mcp.json"), claude);
  assert.equal(read(".codex/config.toml"), codex);
});
