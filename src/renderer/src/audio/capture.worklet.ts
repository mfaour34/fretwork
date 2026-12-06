// AudioWorklet: copies the input (mono) into 512-sample blocks, each stamped with the
// capture clock frame of its first sample, and posts them straight to the detection
// worker through a MessagePort. Nothing else happens on the audio thread.
// Built as its own bundle (imported with ?worker&url) and loaded with audioWorklet.addModule.

// The AudioWorkletGlobalScope is not in TypeScript's DOM types.
declare const currentFrame: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

/** Must match the processor name the engine creates. */
const NAME = 'fretwork-capture';
const BLOCK = 512;

class CaptureProcessor extends AudioWorkletProcessor {
  private out: MessagePort | null = null;
  private block = new Float32Array(BLOCK);
  private fill = 0;
  private blockFrame = 0;
  private expected = -1;

  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent<{ type: 'port'; port: MessagePort }>) => {
      if (e.data?.type === 'port') this.out = e.data.port;
    };
  }

  process(inputs: Float32Array[][]): boolean {
    const ch = inputs[0]?.[0];
    if (!ch || !this.out) return true;
    // A skipped render quantum: start a new block so every block stays contiguous.
    if (currentFrame !== this.expected && this.fill > 0) this.flush();
    this.expected = currentFrame + ch.length;
    let i = 0;
    while (i < ch.length) {
      if (this.fill === 0) this.blockFrame = currentFrame + i;
      const n = Math.min(BLOCK - this.fill, ch.length - i);
      this.block.set(ch.subarray(i, i + n), this.fill);
      this.fill += n;
      i += n;
      if (this.fill === BLOCK) this.flush();
    }
    return true;
  }

  private flush(): void {
    const samples = this.fill === BLOCK ? this.block : this.block.slice(0, this.fill);
    this.out?.postMessage({ frame: this.blockFrame, samples }, [samples.buffer]);
    this.block = new Float32Array(BLOCK);
    this.fill = 0;
  }
}

registerProcessor(NAME, CaptureProcessor);

// A module, so the declarations above stay local to this file.
export {};
