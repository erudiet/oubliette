import { Mixer } from "./mixer.js";

declare const sampleRate: number;
declare class AudioWorkletProcessor {
  port: MessagePort;
}
declare function registerProcessor(
  name: string,
  type: typeof AudioWorkletProcessor,
): void;

class Conductor extends AudioWorkletProcessor {
  private bank = new Map<string, Int16Array>();
  private mixer?: Mixer;
  private report = 0;
  constructor() {
    super();
    this.port.onmessage = ({ data }) => {
      if (data.path) this.bank.set(data.path, data.pcm);
      else if (data.theme) {
        this.mixer = new Mixer(
          data.theme,
          sampleRate,
          this.bank,
          data.start,
          data.intensity,
          data.scenario,
        );
        this.report = 0;
      } else if (data.monitor) {
        this.mixer?.monitor(data.monitor.muted, data.monitor.solo);
      } else this.mixer?.send(data);
    };
  }
  process(_: unknown, [[left, right]]: Float32Array[][]) {
    if (this.mixer) {
      this.mixer.render(left, right);
      this.report -= left.length;
      if (this.report <= 0 || this.mixer.frame >= this.mixer.end) {
        this.port.postMessage(this.mixer.status());
        this.report = sampleRate / 20;
        if (this.mixer.frame >= this.mixer.end) this.mixer = undefined;
      }
    }
    return true;
  }
}
registerProcessor("conductor", Conductor);
