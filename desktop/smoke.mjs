import { tmpdir } from "node:os";
import { join } from "node:path";
import { app } from "electron";
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { sineWav, tinyTheme, writeJson } from "../test/helpers.mjs";

const scratch = mkdtempSync(join(tmpdir(), "oubliette-smoke-"));
const file = join(scratch, "smoke.theme.json");
copyFileSync("test/fixtures/crypt.theme.json", file);
const pack = join(scratch, "smoke.pack.json");
const sample = join(scratch, "tone.wav");
const sfz = join(scratch, "tone.sfz");
writeFileSync(sfz, "<region> sample=tone.wav pitch_keycenter=60\n");
sineWav(sample, 0.5, 220);
writeJson(join(scratch, "tiny.theme.json"), tinyTheme({
  title: "Second theme",
  tracks: [{ id: "pad", instrument: { kind: "sfz", sfz } }],
  layers: { bed: { tracks: ["pad"] } },
  states: { calm: { bars: 1, parts: { pad: [{ notes: [{ t: 0, d: 1, p: "C4" }] }] } } },
}));
writeJson(pack, { name: "smoke", title: "Smoke", themes: ["smoke.theme.json", "tiny.theme.json"] });
process.argv.splice(2, 0, pack);
const original = process.cwd();
process.chdir(scratch);
app.once("quit", () => {
  process.chdir(original);
  rmSync(scratch, { recursive: true, force: true });
});

app.on("browser-window-created", (_, win) => {
  const page = win.webContents;
  page.setAudioMuted(true);
  page.setBackgroundThrottling(false);
  let waitingFor = "initial window";
  const timeout = setTimeout(() => { console.error("Desktop test timed out waiting for", waitingFor); app.exit(1); }, 180000);
  win.on("closed", () => clearTimeout(timeout));
  page.on("console-message", ({ message }) => console.log(message));
  page.on("did-fail-load", (_, code, text) => console.error(code, text));
  page.once("did-finish-load", async () => {
    const run = script => page.executeJavaScript(script, true);
    const check = async (expr, attempts = 250) => {
      waitingFor = expr;
      for (let i = 0; i < attempts; i++) {
        if (await run(expr)) return;
        await wait(100);
      }
      throw Error(expr + " timed out. " + await run("document.body.innerText"));
    };
    try {
      // This first load includes the cold render of the fixture.
      await check("!document.getElementById('controls').disabled", 1200);
      await run("document.fonts.ready.then(() => true)");
      if (process.env.PREVIEW_SHOT) {
        await wait(350);
        writeFileSync(process.env.PREVIEW_SHOT, (await page.capturePage()).toPNG());
      }
      await run("document.querySelector('#play').click()");
      await check("document.querySelector('#time').value === '00:01'");
      await run("document.querySelector('#layers button').click()");
      assert.equal(await run("document.querySelector('#layers button').ariaPressed"), "true");
      await run("document.querySelector('#clear').click(); document.querySelectorAll('#states button')[1].click()");
      await check("document.querySelectorAll('#states button')[1].ariaPressed === 'true'");
      await run("document.querySelector('#night').click(); document.querySelector('#play').click()");
      await check("document.querySelector('#status').textContent === 'Paused'");
      if (process.env.PREVIEW_SHOT) {
        win.setContentSize(780, 650);
        await wait(400);
        writeFileSync(process.env.PREVIEW_SHOT + ".night.png", (await page.capturePage()).toPNG());
      }
      await run("document.querySelector('#reload').click()");
      await check("!document.querySelector('#controls').disabled");
      const theme = JSON.parse(readFileSync(file, "utf8"));
      writeFileSync(file, "{");
      await check("document.querySelector('#message').textContent.includes('JSON')");
      writeFileSync(file, JSON.stringify({ ...theme, title: "Revised score" }));
      await check("document.querySelector('h1').textContent === 'Revised score' && !document.querySelector('#controls').disabled");
      await run("const mode = document.querySelector('#mode'); mode.selectedIndex = mode.length - 1; mode.dispatchEvent(new Event('change')); document.querySelector('#play').click()");
      await check("document.querySelector('#time').value.includes('00:01 / 00:30')");
      assert.equal(await run("document.querySelector('#intensity').disabled"), true);
      await run("const pick = document.querySelector('#theme'); pick.value = 'tiny'; pick.dispatchEvent(new Event('change'))");
      await check("document.querySelector('h1').textContent === 'Second theme' && !document.querySelector('#controls').disabled");
      await run("document.querySelector('#reload').click()");
      await check("document.querySelector('#theme').value === 'tiny' && !document.querySelector('#controls').disabled");
      await run("document.querySelector('#play').click()");
      const playing = "document.querySelector('#status').textContent === 'Playing' && !document.querySelector('#controls').disabled";
      await check(playing);
      rmSync(sample);
      await check(playing + " && document.querySelector('#notes').textContent.includes('missing')");
      sineWav(sample, 0.5, 440);
      await check(playing + " && !document.querySelector('#notes').textContent.includes('missing')");
      assert.equal(await run("document.querySelector('#theme').value"), "tiny");
      console.log("Desktop smoke passed");
      app.quit();
    } catch (error) {
      console.error(error);
      app.exit(1);
    }
  });
});
await import("./main.mjs");
