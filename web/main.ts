import type {
  ManifestFile,
  PackManifest,
  ThemeManifest,
} from "../packages/engine/dist/adaptive/export.js";
import type { Mixer } from "./mixer.js";
import { citadel } from "./cover.js";

const el = (id: string) => document.getElementById(id)!;
const play = el("play") as HTMLButtonElement;
const reset = el("reset") as HTMLButtonElement;
const themes = el("theme") as HTMLSelectElement;
const mode = el("mode") as HTMLSelectElement;
const volume = el("volume") as HTMLInputElement;
const intensity = el("intensity") as HTMLInputElement;
const status = el("status");
const states = new Map<string, HTMLButtonElement>();
const path = new URL("pack/", location.href);
const label = (name: string) =>
  name.replace(/[-_]/g, " ").replace(/^./, (c) => c.toUpperCase());
function clock(s: number) {
  const units = [Math.floor(s / 60) % 60, Math.floor(s % 60)];
  if (s >= 3600) units.unshift(Math.floor(s / 3600));
  return units.map((n) => String(n).padStart(2, "0")).join(":");
}
let theme: ThemeManifest;
let pack: PackManifest & { linkedMoves?: ThemeManifest["transitions"]["moves"] };
let linked: ThemeManifest | undefined;
const decoded = new Set<string>();
let context: AudioContext;
let node: AudioWorkletNode;
let master: GainNode;
let selected: string;
let started = false,
  playing = false,
  loaded = false;
let progress = "";
let last: ReturnType<Mixer["status"]> | undefined;
const scenario = () => theme.scenarios.find((s) => s.name === mode.value);

function display() {
  const script = scenario();
  const active =
    last?.state ?? script?.start ?? (script ? theme.director.start : selected);
  const state = (linked ?? theme).states.find((s) => s.name === active)!;
  const elapsed = last?.elapsed ?? 0;
  el("time").textContent =
    clock(elapsed) + (script ? " / " + clock(script.duration) : "");
  const fraction = script
    ? elapsed / script.duration
    : ((last?.beat ?? 0) % state.beats) / state.beats;
  el("progress").style.setProperty("--pos", 100 * fraction + "%");
  if (script)
    intensity.value = String(
      Math.round((last?.intensity ?? script.intensity ?? 0) * 100),
    );
  el("level").textContent = intensity.value + "%";
  for (const meter of el("layers").children) {
    const name = meter.textContent!;
    const l = state.layers.find((layer) => layer.name === name);
    const x = +intensity.value / 100;
    const gain = last
      ? (last.levels[name] ?? 0)
      : Number((l && x >= l.intensity[0] && x <= l.intensity[1]) || false);
    (meter as HTMLElement).style.setProperty(
      "--gain",
      String(Math.min(gain, 1)),
    );
  }
  status.textContent =
    progress ||
    (last?.notice && label(last.notice)) ||
    (last?.next
      ? "Next · " + label(last.next)
      : playing
        ? "Bar " +
          (Math.floor(
            fractionForBar(last?.beat ?? 0, state.beats) / theme.beatsPerBar,
          ) +
            1) +
          " / " +
          state.bars
        : started
          ? "Paused"
          : script
            ? "Guided performance"
            : "Choose a state to begin");
  for (const [name, button] of states) {
    button.setAttribute("aria-pressed", String(name === active));
    button.dataset.next = String(name === last?.next);
    button.disabled = !!script || !!progress;
  }
  intensity.disabled = !!script;
  for (const button of el("cues").querySelectorAll("button"))
    button.disabled = !!script || !playing || !!progress;
  reset.disabled = !started || !loaded;
}

function fractionForBar(beat: number, beats: number) {
  return Math.max(0, beat) % beats;
}

function transport(on: boolean) {
  playing = on;
  play.setAttribute("aria-label", on ? "Pause" : "Play");
  play
    .querySelector("path")!
    .setAttribute("d", on ? "M5 4h5v16H5zM14 4h5v16h-5z" : "M6 3v18l15-9Z");
  display();
}

function begin() {
  const script = scenario();
  last = undefined;
  started = true;
  node.port.postMessage({
    theme: linked ?? theme,
    start: script?.start ?? (script ? theme.director.start : selected),
    intensity: script ? (script.intensity ?? 0) : +intensity.value / 100,
    scenario: script,
  });
  master.gain.setTargetAtTime(+volume.value / 100, context.currentTime, 0.015);
  display();
}

async function decode(file: ManifestFile) {
  for (const url of new Set([
    file.path.replace(/\.wav$/, ".flac"),
    file.path,
  ])) {
    try {
      const response = await fetch(new URL(url, path));
      if (!response.ok) throw Error(response.statusText);
      const data = await context.decodeAudioData(await response.arrayBuffer());
      if (data.length !== file.frames || data.numberOfChannels !== 2)
        throw Error("Unexpected audio layout");
      const pcm = new Int16Array(2 * file.frames);
      for (let ch = 0; ch < 2; ch++) {
        const channel = data.getChannelData(ch);
        for (let i = 0; i < channel.length; i++)
          pcm[i * 2 + ch] = Math.min(32767, Math.round(channel[i] * 32768));
      }
      node.port.postMessage({ path: file.path, pcm }, [pcm.buffer]);
      return;
    } catch (e) {
      if (url === file.path) throw Error("Could not load " + url + " · " + e);
    }
  }
}

async function prepare() {
  play.disabled = themes.disabled = mode.disabled = true;
  progress = "Preparing audio…";
  display();
  context = new AudioContext({
    sampleRate: pack.sampleRate,
    latencyHint: "interactive",
  });
  await context.resume();
  if (!context.audioWorklet) throw Error("Use HTTPS or localhost for audio");
  await context.audioWorklet.addModule(
    new URL("./worklet.js", import.meta.url),
  );
  node = new AudioWorkletNode(context, "conductor", {
    numberOfInputs: 0,
    outputChannelCount: [2],
  });
  node.onprocessorerror = () => fail(Error("Audio interrupted"));
  master = context.createGain();
  master.gain.value = +volume.value / 100;
  node.connect(master).connect(context.destination);
  node.port.onmessage = ({ data }) => {
    if (!started) return;
    last = data;
    if (data.ended) {
      started = false;
      void context.suspend();
      transport(false);
    } else display();
  };
  decoded.clear();
  await loadTheme(false);
}

async function loadTheme(blend: boolean) {
  themes.disabled = mode.disabled = true;
  const files = (state: ThemeManifest["states"][number]) =>
    state.layers.flatMap((l) => (l.exits ? [l.file, l.exits] : [l.file]));
  const first = theme.states.find((s) => s.name === selected)!;
  const initial = [...files(first), ...theme.cues.map((c) => c.file)];
  const rest = theme.states.filter((s) => s !== first).flatMap(files);
  let count = 0;
  async function load(queue: ManifestFile[]) {
    async function worker() {
      while (queue.length) {
        const file = queue.shift()!;
        await decode(file);
        count++;
        progress = "Loading stems · " + count + " / " + total;
        display();
      }
    }
    await Promise.all([worker(), worker()]);
  }
  const total = initial.length + rest.length;
  if (!decoded.has(theme.name)) await load(initial);
  const early = !blend && !scenario() && first.loop;
  if (blend) {
    node.port.postMessage({ request: selected, force: true });
  } else if (early) {
    begin();
    play.disabled = false;
    transport(true);
  }
  if (!decoded.has(theme.name)) await load(rest);
  decoded.add(theme.name);
  loaded = true;
  progress = "";
  play.disabled = themes.disabled = mode.disabled = false;
  if (!early && !blend) {
    begin();
    transport(true);
  }
  display();
}

async function toggle() {
  if (!started && !loaded) return prepare();
  if (playing) {
    master.gain.setTargetAtTime(0, context.currentTime, 0.005);
    await new Promise((resolve) => setTimeout(resolve, 35));
    await context.suspend();
    transport(false);
  } else {
    await context.resume();
    if (!started) begin();
    master.gain.setTargetAtTime(+volume.value / 100, context.currentTime, 0.01);
    transport(true);
  }
}

function button(parent: string, text: string, click: () => void) {
  const b = document.createElement("button");
  b.textContent = text;
  b.onclick = click;
  el(parent).append(b);
  return b;
}

function choose(initial = false) {
  const blend = !!linked && started && !scenario();
  if (!blend) {
    if (context) void context.close();
    started = loaded = false;
    last = undefined;
  }
  theme = pack.themes[themes.selectedIndex];
  selected = theme.director.start;
  document.title = el("title").textContent = theme.title ?? label(theme.name);
  el("meta").textContent = [
    "Adaptive score",
    theme.bpm + " BPM",
    [theme.key, theme.mode].join(" "),
    theme.timeSignature.join("/"),
  ].join("  ·  ");
  states.clear();
  el("states").replaceChildren();
  el("cues").replaceChildren();
  const names = new Set(
    theme.states.flatMap((s) => s.layers.map((l) => l.name)),
  );
  el("layers").replaceChildren(
    ...Array.from(names, (name) => {
      const span = document.createElement("span");
      span.textContent = name;
      return span;
    }),
  );
  mode.length = 1;
  for (const s of theme.scenarios.filter((s) => !s.builtIn))
    mode.add(new Option(label(s.name) + " · " + clock(s.duration), s.name));
  const requested = initial && new URL(location.href).searchParams.get("play");
  if (requested && theme.scenarios.some((s) => !s.builtIn && s.name === requested))
    mode.value = requested;
  for (const s of theme.states)
    states.set(
      s.name,
      button("states", label(s.name), () => {
        selected = s.name;
        if (started) node.port.postMessage({ request: selected, force: true });
        display();
      }),
    );
  const automatic = new Set(
    theme.states.flatMap((s) =>
      s.layers.flatMap((layer) => [layer.enterCue, layer.exitCue]),
    ),
  );
  for (const c of theme.cues.filter(
    (c) => c.kind === "stinger" && !automatic.has(c.name),
  ))
    button("cues", "✦  " + label(c.name), () => {
      node.port.postMessage({ fire: c.name });
      status.textContent = label(c.name) + " queued";
    });
  if (blend) {
    loaded = false;
    progress = "Preparing " + (theme.title ?? label(theme.name)) + "…";
    display();
    void loadTheme(true).catch(fail);
  } else {
    play.disabled = false;
    transport(false);
  }
}

function fail(e: Error) {
  if (context) void context.close();
  started = playing = loaded = false;
  progress = "";
  if (theme) {
    transport(false);
    play.disabled = themes.disabled = mode.disabled = false;
  }
  status.textContent = e.message;
}

el("cover").innerHTML = citadel();
play.onclick = () => toggle().catch(fail);
async function restart() {
  if (playing) {
    master.gain.setTargetAtTime(0, context.currentTime, 0.005);
    await new Promise((resolve) => setTimeout(resolve, 35));
  }
  begin();
}
reset.onclick = restart;
mode.onchange = () => {
  selected = theme.director.start;
  if (!scenario()) intensity.value = "75";
  if (started) void restart();
  else {
    last = undefined;
    display();
  }
};
themes.onchange = () => choose();
volume.oninput = () => {
  if (playing)
    master.gain.setTargetAtTime(+volume.value / 100, context.currentTime, 0.01);
};
intensity.oninput = () => {
  if (started) node.port.postMessage({ intensity: +intensity.value / 100 });
  display();
};
try {
  const response = await fetch(new URL("manifest.json", path));
  if (!response.ok) throw Error("Could not load pack/manifest.json");
  pack = await response.json();
  if (
    pack.format !== "oubliette-pack" ||
    ![1, 2, 3].includes(pack.version) ||
    !pack.themes.length
  )
    throw Error("Unsupported pack");
  for (const t of pack.themes)
    themes.add(new Option(t.title ?? t.name, t.name));
  themes.hidden = themes.length === 1;
  if (pack.linkedMoves) {
    // Both scores run on one director clock. Only the selected score's
    // audio is decoded until a switch requests another.
    const first = pack.themes[0];
    linked = {
      ...first,
      states: pack.themes.flatMap((t) => t.states),
      cues: pack.themes.flatMap((t) => t.cues),
      transitions: { ...first.transitions, moves: pack.linkedMoves },
    };
  }
  const requested = new URL(location.href).searchParams.get("theme");
  if (requested && pack.themes.some((t) => t.name === requested))
    themes.value = requested;
  choose(true);
} catch (e) {
  fail(e as Error);
}
