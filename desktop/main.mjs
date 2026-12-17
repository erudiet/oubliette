import { app, BrowserWindow, dialog, ipcMain, net, protocol } from "electron";
import { statSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { musicProject } from "../packages/engine/dist/util/music-project.js";
import { describe, discover, example, inputsChanged, prepare, root } from "./library.mjs";

app.setName("Oubliette");
protocol.registerSchemesAsPrivileged([{
  scheme: "score", privileges: { standard: true, secure: true, supportFetchAPI: true },
}]);

const home = "score://app/index.html";
const selected = new Set();
const shutdown = new AbortController();
let files = new Map();
let busy = false;
const watch = new Map();
let win;
const startup = process.argv.slice(2).find(arg => !arg.startsWith("-"));
if (startup) {
  const file = resolve(startup);
  selected.add(statSync(file, { throwIfNoEntry: false })?.isDirectory() ? join(file, "manifest.json") : file);
}

const music = musicProject();
function library() {
  const discovered = discover(process.env.OUBLIETTE_ROOT || process.cwd(), music);
  return [...new Set([...selected, ...discovered, example])].map(describe);
}

function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (event.senderFrame !== win.webContents.mainFrame || event.senderFrame.url !== home) throw Error("Unknown sender");
    return fn(...args);
  });
}

handle("library", library);
handle("open", async () => {
  const { filePaths } = await dialog.showOpenDialog(win, {
    title: "Open a theme, pack or manifest", properties: ["openFile"],
    filters: [{ name: "Oubliette JSON", extensions: ["json"] }],
  });
  const file = filePaths[0];
  if (file) selected.add(file);
  return file;
});
handle("load", async (file, themeName) => {
  if (busy || !library().some(item => item.file === file)) throw Error("Score unavailable");
  busy = true;
  watch.clear();
  try {
    const result = await prepare(file, {
      signal: shutdown.signal, themeName, watch,
      progress: message => { if (!win.isDestroyed()) win.webContents.send("progress", message); },
    });
    files = result.files;
    return { manifest: result.manifest, choices: result.choices, warnings: result.warnings };
  } catch (error) {
    return { error: error.stderr?.trim() || error.message };
  } finally { busy = false; }
});

const assets = new Map();
for (const name of ["index.html", "style.css", "renderer.js", "landscape.js", "audio.js",
  "fonts/jacquard-24.woff2", "fonts/dm-sans.woff2", "fonts/newsreader.woff2"]) {
  assets.set("/" + name, join(import.meta.dirname, name));
}
for (const name of ["web/worklet.js", "web/mixer.js", "packages/engine/dist/adaptive/director.js",
  "packages/engine/dist/adaptive/conductor.js"]) {
  assets.set("/dist/" + name, join(root, "web/dist", name));
}

app.whenReady().then(async () => {
  protocol.handle("score", request => {
    const url = new URL(request.url);
    if (url.host !== "app") return new Response(null, { status: 403 });
    const path = url.pathname;
    const file = path.startsWith("/audio/") ? files.get(decodeURIComponent(path.slice(7))) : assets.get(path);
    return file ? net.fetch(pathToFileURL(file).href) : new Response(null, { status: 404 });
  });

  win = new BrowserWindow({
    width: 1180, height: 880, minWidth: 760, minHeight: 640, backgroundColor: "#f3ecdc",
    title: "Oubliette", show: false, autoHideMenuBar: true,
    webPreferences: { preload: join(import.meta.dirname, "preload.cjs"), sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", event => event.preventDefault());
  win.once("ready-to-show", () => win.show());
  app.on("window-all-closed", () => app.quit());
  app.on("will-quit", () => shutdown.abort());
  await win.loadURL(home);
  setInterval(() => {
    if (busy || win.isDestroyed()) return;
    if (inputsChanged(watch)) {
      watch.clear();
      win.webContents.send("changed");
    }
  }, 1000).unref();
});
