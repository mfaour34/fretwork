// Copies input blocks to the main thread while recording, and sends level readings ~23 times a second.
class Capture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.recording = false;
    this.port.onmessage = (e) => {
      if (e.data.cmd === 'rec') this.recording = e.data.on;
    };
    this.count = 0;
    this.peak = 0;
    this.sum = 0;
    this.n = 0;
  }
  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    for (const ch of input) {
      for (let i = 0; i < ch.length; i++) {
        const v = ch[i];
        const a = v < 0 ? -v : v;
        if (a > this.peak) this.peak = a;
        this.sum += v * v;
      }
      this.n += ch.length;
    }
    if (this.recording) {
      this.port.postMessage({ type: 'data', time: currentTime, chans: input.map((c) => c.slice()) });
    }
    this.count += input[0].length;
    if (this.count >= 2048) {
      this.port.postMessage({ type: 'meter', peak: this.peak, rms: Math.sqrt(this.sum / Math.max(1, this.n)), channels: input.length });
      this.count = 0; this.peak = 0; this.sum = 0; this.n = 0;
    }
    return true;
  }
}
registerProcessor('capture', Capture);
