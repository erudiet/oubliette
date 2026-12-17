import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { E, ROOT, makeProject } from "./helpers.mjs";

test("genre guides are listed separately from namesakes in the shared docs", () => {
  const root = makeProject();
  const project = new E.Project(root);
  const dir = join(root, "skills");
  mkdirSync(join(dir, "genres"));
  writeFileSync(join(dir, "mixing.md"), "# Shared guide");
  writeFileSync(join(dir, "genres", "index.md"), "# Local genres");
  writeFileSync(join(dir, "genres", "mixing.md"), "# Local guide");
  assert.deepEqual(E.ops.listDocs(project).map(d => d.name), ["genres/index", "genres/mixing", "mixing"]);
  assert.equal(E.ops.readDoc(project, "mixing"), "# Shared guide");
  assert.equal(E.ops.readDoc(project, "genres/mixing.md"), "# Local guide");
  assert.equal(E.ops.readDoc(project, "index"), "# Local genres");
  assert.throws(() => E.ops.readDoc(project, "genres/../mixing"), /no document/);
});

test("skill links resolve and bundled guides are readable through docs", () => {
  const project = new E.Project(ROOT);
  const docs = new Set(E.ops.listDocs(project).map(({ name }) => name + ".md"));
  const skills = join(ROOT, ".agents", "skills");
  const pending = new Set([join(ROOT, "skills", "genres.md")]);
  for (const dir of readdirSync(skills, { withFileTypes: true })) {
    if (dir.isDirectory()) pending.add(join(skills, dir.name, "SKILL.md"));
  }

  // Follow links from public entry points so personal genre guides can stay private and unfinished.
  for (const file of pending) {
    const guide = readFileSync(file, "utf8");
    if (file.startsWith(join(ROOT, "skills") + sep)) {
      const name = relative(join(ROOT, "skills"), file).split(sep).join("/");
      assert.ok(docs.has(name), name);
      assert.equal(E.ops.readDoc(project, name), guide);
      for (const [, preset] of guide.matchAll(/\bpreset:([\w-]+)/g)) {
        assert.ok(project.presets.has(preset), `${name} references missing preset ${preset}`);
      }
    }
    for (const [, link, anchor] of guide.matchAll(/\]\((?!https?:)([^)#]*)(?:#([^)]+))?\)/g)) {
      const target = link ? join(dirname(file), link) : file;
      const text = readFileSync(target, "utf8");
      if (target.endsWith(".md")) pending.add(target);
      if (anchor) {
        const headings = [...text.matchAll(/^#+ (.+)$/gm)].map(([, title]) =>
          title.toLowerCase().replace(/[^\w -]/g, "").replaceAll(" ", "-")
        );
        assert.ok(headings.includes(anchor), `${file} links to missing ${link}#${anchor}`);
      }
    }
  }
});
