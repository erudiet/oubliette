import { copyFileSync, mkdirSync } from "node:fs";

const runtime = "packages/engine/dist/adaptive";
mkdirSync("dist/" + runtime, { recursive: true });
for (const name of ["director.js", "conductor.js"]) {
  copyFileSync("../" + runtime + "/" + name, "dist/" + runtime + "/" + name);
}
