import { appendFileSync, cpSync, existsSync, lstatSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { configName, defaults, loadJson, musicProject } from "../../engine/dist/index.js";
import { installMcp } from "./mcp-config.js";

function create(file: string, value: string) {
  if (existsSync(file)) return;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, value, { flag: "wx" });
}

function installSkills(tool: string, dir: string) {
  // Use the publish list, even when running from a checkout containing private research.
  const { files } = loadJson<{ files: string[] }>(join(tool, "package.json"));
  const agents = join(dir, ".agents/skills");
  const claude = join(dir, ".claude/skills");
  mkdirSync(agents, { recursive: true });
  mkdirSync(claude, { recursive: true });
  const installed: string[] = [], skipped: string[] = [];
  for (const folder of files.filter(f => f.startsWith(".agents/skills/"))) {
    const name = folder.slice(".agents/skills/".length);
    const dest = join(agents, name);
    if (lstatSync(dest, { throwIfNoEntry: false })) {
      skipped.push(folder);
    } else {
      cpSync(join(tool, folder), dest, { recursive: true });
      // Keep relative guide links usable after committing the game or moving the install.
      for (const file of ["SKILL.md", "WRITING.md", "EVALUATE.md"]) {
        const path = join(dest, file);
        if (!existsSync(path)) continue;
        const text = readFileSync(path, "utf8").replaceAll("](../../../", "](../compose-theme/references/");
        writeFileSync(path, text);
      }
      if (name === "compose-theme") {
        const guides = files.filter(f => f.startsWith("skills/"));
        for (const file of [...guides, "docs/director.md", "test/fixtures/crypt.theme.json"]) {
          const ref = join(dest, "references", file);
          mkdirSync(dirname(ref), { recursive: true });
          cpSync(join(tool, file), ref);
        }
      }
      installed.push(folder);
    }
    const link = join(claude, name);
    if (lstatSync(link, { throwIfNoEntry: false })) {
      skipped.push(".claude/skills/" + name);
    } else if (existsSync(join(dest, "SKILL.md"))) {
      if (process.platform === "win32") cpSync(dest, link, { recursive: true, dereference: true });
      else symlinkSync(relative(claude, dest), link, "dir");
      installed.push(".claude/skills/" + name);
    }
  }
  return { installed, skipped };
}

export function init(tool: string, options: { skills: boolean; mcp: boolean }) {
  const dir = process.cwd();
  const file = join(dir, configName);
  create(file, JSON.stringify(defaults, null, 2) + "\n");
  const project = musicProject(dir)!;
  for (const path of [project.themes, project.packs, project.output, project.genres]) mkdirSync(path, { recursive: true });
  create(join(project.genres, "index.md"), "# Genres\n\nLink each local genre overview here.\n");
  const ignore = join(dir, ".gitignore");
  const existing = existsSync(ignore) ? readFileSync(ignore, "utf8") : "";
  const genres = relative(dir, project.genres).split(sep).join("/");
  const missing = ["/.oubliette/", "/" + genres + "/"].filter(rule => !existing.split(/\r?\n/).includes(rule));
  if (missing.length) appendFileSync(ignore, (existing && !existing.endsWith("\n") ? "\n" : "") + missing.join("\n") + "\n");
  const skills = options.skills ? installSkills(tool, dir) : { installed: [], skipped: [] };
  const mcp = options.mcp ? installMcp(tool, dir) : { installed: [], skipped: [] };
  return { file, installed: [...skills.installed, ...mcp.installed], skipped: [...skills.skipped, ...mcp.skipped] };
}
