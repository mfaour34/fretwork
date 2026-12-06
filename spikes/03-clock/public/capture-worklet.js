// Copies the first input channel to the main thread while recording, tagged with the exact
// frame number (currentFrame) so every sample has a time on the AudioContext clock.
// Also sends level readings about 23 times a second.
class Capture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.recording = false;
    this.port.onmessage = (e) => { if (e.data.cmd === 'rec') this.recording = e.data.on; };
    this.count = 0;
    this.peak = 0;
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    for (let i = 0; i < ch.length; i++) { const a = ch[i] < 0 ? -ch[i] : ch[i]; if (a > this.peak) this.peak = a; }
    if (this.recording) this.port.postMessage({ type: 'data', frame: currentFrame, samples: ch.slice() });
    this.count += ch.length;
    if (this.count >= 2048) {
      this.port.postMessage({ type: 'meter', peak: this.peak });
      this.count = 0;
      this.peak = 0;
    }
    return true;
  }
}
registerProcessor('capture', Capture);
