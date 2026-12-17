// Oubliette writes interleaved stereo PCM in the exact format the mixer takes.
// Transfer the data view directly. Older or differently encoded WAVs go through Web Audio.
export async function readStem(ctx, file, bytes) {
  const view = new DataView(bytes);
  const size = file.frames * 4;
  if (bytes.byteLength >= 44 + size && view.getUint32(0) === 0x52494646 && // RIFF
      view.getUint32(8) === 0x57415645 && view.getUint32(12) === 0x666d7420 && // WAVE fmt
      view.getUint32(16, true) === 16 && view.getUint16(20, true) === 1 &&
      view.getUint16(22, true) === 2 && view.getUint32(24, true) === ctx.sampleRate &&
      view.getUint16(32, true) === 4 && view.getUint16(34, true) === 16 &&
      view.getUint32(36) === 0x64617461 && view.getUint32(40, true) === size) { // data
    return new Int16Array(bytes, 44, file.frames * 2);
  }
  const buffer = await ctx.decodeAudioData(bytes);
  if (buffer.length !== file.frames || buffer.numberOfChannels !== 2) throw Error("Invalid stem " + file.path);
  const left = buffer.getChannelData(0), right = buffer.getChannelData(1);
  const pcm = new Int16Array(file.frames * 2);
  for (let i = 0; i < file.frames; i++) {
    pcm[i * 2] = Math.min(32767, Math.round(left[i] * 32768));
    pcm[i * 2 + 1] = Math.min(32767, Math.round(right[i] * 32768));
  }
  return pcm;
}

// The same AudioWorklet, conductor and director as the embedded player.
export class Player {
  constructor(rate, report, failed) {
    this.context = new AudioContext({ sampleRate: rate, latencyHint: "playback" });
    this.report = report;
    this.failed = failed;
    this.waves = new Map();
    this.playing = false;
    this.started = false;
    this.volume = 0.7;
  }

  async load(theme, update) {
    const ctx = this.context;
    await ctx.suspend();
    await ctx.audioWorklet.addModule("./dist/web/worklet.js");
    const node = this.node = new AudioWorkletNode(ctx, "conductor", {
      numberOfInputs: 0, outputChannelCount: [2],
    });
    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    node.connect(this.gain).connect(ctx.destination);
    node.onprocessorerror = () => this.failed("Playback interrupted. Reload the score to retry.");
    node.port.onmessage = ({ data }) => {
      if (!this.started) return;
      if (data.ended) {
        this.playing = this.started = false;
        void ctx.suspend();
      }
      this.report(data);
    };
    const queue = [];
    for (const state of theme.states) {
      this.waves.set(state.name, new Float32Array(320));
      for (const layer of state.layers) {
        queue.push([layer.file, state]);
        if (layer.exits) queue.push([layer.exits]);
      }
    }
    for (const cue of theme.cues) queue.push([cue.file]);
    let done = 0;
    const count = queue.length;
    const decode = async () => {
      while (queue.length) {
        const [file, state] = queue.shift();
        const response = await fetch("./audio/" + encodeURIComponent(file.path), { cache: "no-store" });
        if (!response.ok) throw Error("Missing audio for " + file.path);
        const pcm = await readStem(ctx, file, await response.arrayBuffer());
        if (state) {
          const wave = this.waves.get(state.name);
          for (let i = 0; i < state.frames; i += 4) {
            const j = Math.floor(i * wave.length / state.frames);
            const offset = (i + file.preRoll) * 2;
            wave[j] = Math.max(wave[j], Math.abs(pcm[offset]) / 32768, Math.abs(pcm[offset + 1]) / 32768);
          }
        }
        node.port.postMessage({ path: file.path, pcm }, [pcm.buffer]);
        update(++done, count);
      }
    };
    await Promise.all([decode(), decode()]);
  }

  send(message) { this.node.port.postMessage(message); }

  setVolume(value) {
    this.volume = value;
    if (this.playing) this.fade(value);
  }

  fade(value) {
    const gain = this.gain.gain;
    gain.cancelScheduledValues(this.context.currentTime);
    gain.setTargetAtTime(value, this.context.currentTime, 0.006);
  }

  async pause() {
    if (!this.playing) return;
    this.playing = false;
    this.fade(0);
    await new Promise(resolve => setTimeout(resolve, 55));
    await this.context.suspend();
  }

  async play(message, monitor) {
    if (message) {
      this.send(message);
      this.send({ monitor });
      this.started = true;
    }
    await this.context.resume();
    this.playing = true;
    this.fade(this.volume);
  }

  async close() {
    await this.pause();
    this.started = false;
    await this.context.close();
  }
}
