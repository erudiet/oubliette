import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parse } from "smol-toml";

function server(tool: string, dir: string) {
  // Resolve the game's own binary even when an agent starts in a subdirectory.
  if (existsSync(join(dir, "node_modules/@erudiet/oubliette/package.json"))) {
    return { command: "npx", args: ["--offline", "--no", "--package=@erudiet/oubliette", "--", "oubliette-mcp"] };
  }
  // Development checkouts don't require a global install.
  if (existsSync(join(tool, "packages/mcp/src/index.ts"))) {
    return { command: "node", args: [join(tool, "packages/mcp/dist/index.js")] };
  }
  return { command: "oubliette-mcp", args: [] };
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("expected an object");
  return value as Record<string, unknown>;
}

type Server = ReturnType<typeof server>;

function codex(text: string, entry: Server) {
  const { mcp_servers } = parse(text);
  if (mcp_servers !== undefined && Object.hasOwn(object(mcp_servers), "oubliette")) return;
  const section = [
    "[mcp_servers.oubliette]",
    "command = " + JSON.stringify(entry.command),
    "args = " + JSON.stringify(entry.args),
  ].join("\n");
  const next = (text ? text + (text.endsWith("\n") ? "\n" : "\n\n") : "") + section + "\n";
  // Check that the new table is legal alongside any existing TOML, including inline tables.
  parse(next);
  return next;
}

function claude(text: string, entry: Server) {
  const config = object(JSON.parse(text));
  const servers = config.mcpServers === undefined ? {} : object(config.mcpServers);
  if (Object.hasOwn(servers, "oubliette")) return;
  servers.oubliette = { type: "stdio", ...entry };
  config.mcpServers = servers;
  return JSON.stringify(config, null, 2) + "\n";
}

export function installMcp(tool: string, dir: string) {
  const entry = server(tool, dir);
  // Parse both files before touching either. Keep user-owned entries, including disabled ones.
  const configs = [
    [".codex/config.toml", codex, ""],
    [".mcp.json", claude, "{}"],
  ] as const;
  const changes = configs.map(([name, merge, empty]) => {
    const file = join(dir, name);
    const text = existsSync(file) ? readFileSync(file, "utf8") : empty;
    try {
      return { file, name, next: merge(text, entry) };
    } catch (error) {
      throw Error("Could not register Oubliette in " + file + ". Check the configuration or use --no-mcp. " + (error as Error).message);
    }
  });
  const installed: string[] = [], skipped: string[] = [];
  for (const { file, name, next } of changes) {
    if (next === undefined) {
      skipped.push(name);
      continue;
    }
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, next);
    installed.push(name);
  }
  return { installed, skipped };
}
