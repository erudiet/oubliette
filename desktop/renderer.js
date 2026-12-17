import { Player } from "./audio.js";
import { landscape } from "./landscape.js";

const $ = id => document.getElementById(id);
const label = name => name.replace(/[-_]/g, " ").replace(/^./, c => c.toUpperCase());
const clock = seconds => [Math.floor(seconds / 60), Math.floor(seconds % 60)]
  .map(n => String(n).padStart(2, "0")).join(":");
const icons = {
  books: "M3 4v16h4V4z M10 4v16 M14 5l4-1 4 15-4 1z",
  folder: "M2 6a2 2 0 0 1 2-2h6l3 3h7a2 2 0 0 1 2 2v10H2z M2 10h20",
  down: "M5 9l7 7 7-7",
  help: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0 M9 9a3 3 0 1 1 4 3c-1 .4-1 1-1 2 M12 17v.1",
  close: "M5 5l14 14M19 5 5 19",
  reload: "M20 5v6h-6 M20 11a8 8 0 1 0-2 7",
  moon: "M19 17A9 9 0 0 1 8 4 9 9 0 1 0 19 17Z M17 3v6m-3-3h6",
  sun: "M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0 M12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.5 1.5m13 13L20 20M4 20l1.5-1.5m13-13L20 4",
  play: "M6 3v18l15-9z", pause: "M5 4v16h5V4zM14 4v16h5V4z",
  rewind: "M5 5v14 M19 5 9 12l10 7Z",
  volume: "M3 9h4l5-5v16l-5-5H3z M16 8a6 6 0 0 1 0 8 M19 5a10 10 0 0 1 0 14",
  silent: "M3 9h4l5-5v16l-5-5H3zM16 10l5 5m0-5-5 5",
  pulse: "M2 12h5l3-9 4 18 3-9h5",
  mode: "M3 7h3m5 0h10M3 17h10m5 0h3 M11 7a2.5 2.5 0 1 0-5 0 2.5 2.5 0 1 0 5 0M18 17a2.5 2.5 0 1 0-5 0 2.5 2.5 0 1 0 5 0",
  explore: "M3 21V10a9 9 0 0 1 18 0v11M8 21V10a4 4 0 0 1 8 0v11M3 11h5m8 0h5M12 2v4M2 21h20",
  combat: "M12 2c1 6-7 7-7 13a7 7 0 0 0 14 0c0-3-1-5-2-6 0 2-1 3-2 3 1-4-1-8-3-10Z M12 14c-5 5-2 8 0 8s5-3 0-8Z",
  victory: "M4 21V3c6-4 10 4 16 0v11c-6 4-10-4-16 0",
  star: "M12 2l3 7 7 3-7 3-3 7-3-7-7-3 7-3z",
};
function icon(node, name) {
  node.innerHTML = `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${icons[name]}"/></svg>`;
}
for (const el of document.querySelectorAll("[data-icon]")) icon(el, el.dataset.icon);

let player, theme, selected, file, last, pending = false, busy = false, changed = false;
let monitor = { muted: [], solo: [] };
const stateButtons = new Map(), layers = new Map();
const mode = $("mode"), intensity = $("intensity"), volume = $("volume");
const scenario = () => theme?.scenarios[Number(mode.value.slice(1)) - 1];
function palette(night) {
  document.documentElement.classList.toggle("night", night);
  icon($("night"), night ? "sun" : "moon");
  $("night").ariaLabel = night ? "Switch to day" : "Switch to night";
  landscape($("valley"), night);
  localStorage.setItem("palette", night ? "night" : "day");
  if (theme) display();
}
palette(localStorage.getItem("palette") === "night");
$("night").onclick = () => palette(!document.documentElement.classList.contains("night"));
$("help").onclick = () => $("keys").showModal();
$("close").onclick = () => $("keys").close();

function message(text = "") {
  $("message").textContent = text;
  $("message").hidden = !text;
}
function makeButton(parent, text, click) {
  const b = document.createElement("button");
  b.textContent = text;
  b.onclick = click;
  $(parent).append(b);
  return b;
}
function renderWave(state, position) {
  const canvas = $("wave");
  const ctx = canvas.getContext("2d");
  const wave = player?.waves.get(state.name);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!wave) return;
  const max = Math.max(.001, ...wave);
  const css = getComputedStyle(document.documentElement);
  const ink = css.getPropertyValue("--ink"), signal = css.getPropertyValue("--signal");
  const n = Math.max(1, Math.floor(canvas.clientWidth / 4));
  for (let i = 0; i < n; i++) {
    const start = Math.floor(i * wave.length / n);
    const h = Math.max(4, 82 * Math.sqrt(wave[start] / max));
    ctx.fillStyle = i / n <= position ? signal : ink;
    ctx.fillRect(i * canvas.width / n, (90 - h) / 2, canvas.width / n * .57, h);
  }
  ctx.fillStyle = signal;
  ctx.fillRect(canvas.width * position, 0, 4, canvas.height);
}

function display() {
  if (!theme) return;
  const script = scenario();
  const active = last?.state || script?.start || (script ? theme.director.start : selected);
  const state = theme.states.find(s => s.name === active);
  const beat = Math.max(0, last?.beat || 0) % state.beats;
  const playing = player?.playing;
  const status = last?.notice ? label(last.notice) : last?.next ? "Next · " + label(last.next)
    : last?.ended ? "Finished" : playing ? "Playing" : player?.started ? "Paused" : "";
  if ($("status").textContent !== status) $("status").textContent = status;
  const action = playing ? "Pause" : "Play";
  if ($("play").ariaLabel !== action) {
    icon($("play"), playing ? "pause" : "play");
    $("play").ariaLabel = action;
    $("play").title = action + " (Space)";
  }
  $("time").textContent = clock(last?.elapsed ?? 0) + (script ? " / " + clock(script.duration) : "");
  $("position").textContent = "Bar " + (1 + Math.floor(beat / theme.beatsPerBar)) + " / " + state.bars;
  renderWave(state, beat / state.beats);
  for (const [name, button] of stateButtons) {
    button.ariaPressed = String(active === name);
    button.dataset.next = String(last?.next === name);
    button.disabled = !!script;
  }
  for (const button of $("cues").children) button.disabled = !!script || !playing;
  intensity.disabled = !!script;
  if (script) intensity.value = Math.round(100 * (last?.intensity ?? script.intensity ?? 0));
  $("amount").textContent = intensity.value + "%";
  intensity.style.setProperty("--value", intensity.value + "%");
  const x = +intensity.value / 100;
  for (const [name, row] of layers) {
    const layer = state.layers.find(l => l.name === name);
    const muted = monitor.muted.includes(name);
    const solo = monitor.solo.includes(name);
    const on = !muted && (!monitor.solo.length || solo) && layer && x >= layer.intensity[0] && x <= layer.intensity[1];
    const gain = last ? (last.levels[name] || 0) : (on ? 1 : 0);
    row.style.setProperty("--gain", Math.min(100, 100 * gain) + "%");
    row.children[2].ariaPressed = String(muted);
    row.children[3].ariaPressed = String(solo);
  }
  $("clear").disabled = !(monitor.muted.length || monitor.solo.length);
  const { lufs, peakDb } = state.loudness;
  $("metrics").textContent = [
    "State mix · " + label(active) + " · " + (state.loop ? "Loop" : "One shot") + " · " + (lufs ?? "–") + " LUFS · " + (peakDb ?? "–") + " dBFS peak",
    "Intensity · " + Math.round(100 * (last?.intensity ?? x)) + "%   /   Target · " + intensity.value + "%",
    ...state.layers.map(l => label(l.name) + " · " + l.intensity.map(v => Math.round(v * 100) + "%").join(" – ") + " · " + l.at),
    ...theme.cues.filter(c => c.kind === "bridge").map(c => "Bridge · " + label(c.name) + " · " + c.beats + " beats"),
    script?.description,
  ].filter(Boolean).join("\n");
}

function updateMix() {
  if (player?.started) player.send({ monitor });
  display();
}
$("clear").onclick = () => { monitor = { muted: [], solo: [] }; updateMix(); };
function buildControls() {
  $("states").replaceChildren();
  $("layers").replaceChildren();
  $("cues").replaceChildren();
  stateButtons.clear();
  layers.clear();
  for (const s of theme.states) {
    const b = makeButton("states", "", () => {
      selected = s.name;
      if (player.started) player.send({ request: selected, force: mode.value === "manual" });
      else last = undefined;
      display();
    });
    icon(b, ["explore", "combat", "victory"].includes(s.name) ? s.name : "star");
    b.append(label(s.name));
    stateButtons.set(s.name, b);
  }
  for (const c of theme.cues.filter(c => c.kind === "stinger")) {
    const b = makeButton("cues", label(c.name), () => player.send({ fire: c.name }));
    b.title = "Fire " + label(c.name) + " · " + c.cooldown + "s cooldown";
  }
  $("cues").parentElement.hidden = !$("cues").childElementCount;
  for (const name of new Set(theme.states.flatMap(s => s.layers.map(l => l.name)))) {
    const row = document.createElement("div");
    row.className = "layer";
    row.innerHTML = '<span></span><div class="gauge"></div>';
    row.firstChild.textContent = label(name);
    for (const [key, text] of [["muted", "Mute"], ["solo", "Solo"]]) {
      const b = document.createElement("button");
      b.textContent = text[0];
      b.ariaLabel = b.title = text + " " + label(name);
      b.onclick = () => {
        const group = monitor[key], index = group.indexOf(name);
        if (index >= 0) group.splice(index, 1);
        else group.push(name);
        updateMix();
      };
      row.append(b);
    }
    $("layers").append(row);
    layers.set(name, row);
  }
  display();
}

function begin() {
  const script = scenario();
  last = undefined;
  return player.play({
    theme, start: script?.start ?? (script ? theme.director.start : selected),
    intensity: script ? script.intensity ?? 0 : +intensity.value / 100, scenario: script,
  }, monitor);
}
async function transport(restart = false) {
  if (pending || busy || !player) return;
  pending = true;
  try {
    const wasPlaying = player.playing;
    if (wasPlaying) await player.pause();
    if (restart || (!wasPlaying && !player.started)) await begin();
    else if (!wasPlaying) await player.play();
    display();
  } catch (e) { message(e.message); }
  finally { pending = false; }
}
$("play").onclick = () => transport();
$("restart").onclick = () => transport(true);
mode.onchange = () => {
  $("modeName").textContent = mode.selectedOptions[0].text;
  selected = theme.director.start;
  if (!scenario()) intensity.value = 65;
  last = undefined;
  if (player.started) void transport(true);
  display();
};
intensity.oninput = () => {
  if (player?.started) player.send({ intensity: +intensity.value / 100 });
  display();
};
let previousVolume = 70;
volume.oninput = () => {
  if (+volume.value) previousVolume = +volume.value;
  player?.setVolume(+volume.value / 100);
  icon($("mute"), +volume.value ? "volume" : "silent");
  $("mute").ariaLabel = $("mute").title = +volume.value ? "Mute" : "Unmute";
  volume.style.setProperty("--value", volume.value + "%");
};
volume.oninput();
$("mute").onclick = () => { volume.value = +volume.value ? 0 : previousVolume; volume.oninput(); };

async function library() {
  const items = await window.scores.library();
  $("library").replaceChildren(...items.map(item => new Option(item.title + " · " + item.kind, item.file)));
  if (file) $("library").value = file;
  return items;
}
async function load(path, themeName, refresh = false) {
  if (busy) { changed = true; return; }
  busy = true;
  $("controls").disabled = $("open").disabled = $("reload").disabled = true;
  mode.disabled = $("library").disabled = $("theme").disabled = true;
  const resume = refresh && player?.playing;
  const priorMode = refresh && mode.value;
  if (refresh) themeName = theme?.name;
  let ready = false;
  try {
    message("Checking score…");
    if (player) await player.close();
    player = last = undefined;
    file = path;
    const item = (await library()).find(item => item.file === path);
    $("title").textContent = item?.title || "Score unavailable";
    $("source").textContent = path;
    $("kind").textContent = item?.kind || "";
    $("meta").textContent = "";
    $("themes").hidden = true;
    $("summary").textContent = "";
    $("notes").textContent = $("metrics").textContent = "";
    theme = undefined;
    const result = await window.scores.load(path, themeName);
    if (result.error) throw Error(result.error);
    const { manifest: pack, warnings, choices = pack.themes } = result;
    theme = pack.themes.find(t => t.name === themeName) ?? pack.themes[0];
    $("theme").replaceChildren(...choices.map(t => new Option(t.title || label(t.name), t.name)));
    $("themes").hidden = choices.length < 2;
    $("theme").value = theme.name;
    $("themeName").textContent = ($("theme").selectedIndex + 1) + " of " + choices.length;
    $("title").textContent = $("kind").textContent === "Example" ? "The Crypt" : theme.title || label(theme.name);
    $("meta").textContent = [theme.bpm + " BPM", [theme.key, theme.mode].filter(Boolean).join(" "), theme.timeSignature.join("/")].join("   ·   ");
    $("notes").textContent = warnings.join("\n");
    $("summary").textContent = [pack.sampleRate / 1000 + " kHz", theme.phraseBars + "-bar phrases",
      warnings.length ? warnings.length + " notes" : ""].filter(Boolean).join("  ·  ");
    mode.replaceChildren(new Option("Interactive", "manual"), new Option("Game mode", "game"));
    for (const [index, script] of theme.scenarios.entries()) {
      mode.add(new Option(label(script.name) + " · " + clock(script.duration), "s" + (index + 1)));
    }
    if (priorMode && [...mode.options].some(o => o.value === priorMode)) mode.value = priorMode;
    $("modeName").textContent = mode.selectedOptions[0].text;
    if (!refresh || !theme.states.some(s => s.name === selected)) selected = theme.director.start;
    monitor = { muted: [], solo: [] };
    player = new Player(pack.sampleRate, data => { last = data; display(); }, message);
    buildControls();
    await player.load(theme, (done, count) => message("Loading audio · " + done + " / " + count));
    volume.oninput();
    if (resume) await begin();
    display();
    message();
    ready = true;
  } catch (e) {
    message(e.message);
  } finally {
    busy = false;
    $("open").disabled = $("reload").disabled = $("library").disabled = false;
    $("theme").disabled = !theme;
    mode.disabled = $("controls").disabled = !ready;
    if (changed) { changed = false; void load(file, undefined, true); }
  }
}
$("open").onclick = async () => {
  const path = await window.scores.open();
  if (path) void load(path, undefined, path === file);
};
$("library").onchange = e => load(e.target.value);
$("theme").onchange = e => load(file, e.target.value);
$("reload").onclick = () => load(file, undefined, true);
window.scores.onProgress(text => { if (busy) message(text); });
window.scores.onChange(() => load(file, undefined, true));
let resizeTimer;
window.onresize = () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    landscape($("valley"), document.documentElement.classList.contains("night"));
    if (theme) display();
  }, 100);
};
window.addEventListener("keydown", event => {
  if ($("keys").open) return;
  const key = event.key.toLowerCase();
  if (event.ctrlKey || event.metaKey) {
    if (key === "o") { event.preventDefault(); $("open").click(); }
    return;
  }
  if (busy || $("controls").disabled) return;
  if (key === " ") { event.preventDefault(); if (!event.repeat) $("play").click(); }
  else if (key === "r") $("restart").click();
  else if (key === "arrowup" || key === "arrowdown") {
    event.preventDefault();
    if (!intensity.disabled) {
      intensity.value = +intensity.value + (key === "arrowup" ? 5 : -5);
      intensity.oninput();
    }
  } else if (/^[1-9]$/.test(key)) $("states").children[Number(key) - 1]?.click();
  else if (key.length === 1 && "qwertyuiop".includes(key)) $("cues").children["qwertyuiop".indexOf(key)]?.click();
});
window.addEventListener("focus", () => { if (file && !busy) void library(); });
const items = await library();
await load(items[0].file);
