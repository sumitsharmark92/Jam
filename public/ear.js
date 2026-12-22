// Records what the microphone hears while phones are lined up (loud mode). Runs in the browser's sound thread.
// Nothing is kept or sent anywhere: the page looks for the chirps and throws the recording away.
registerProcessor('ear', class extends AudioWorkletProcessor {
  constructor() { super(); this.parts = []; this.size = 0; this.from = null; }

  process([input]) {
    const x = input[0];
    if (!x) return true;
    if (this.from === null) this.from = currentFrame / sampleRate;
    this.parts.push(x.slice());
    this.size += x.length;
    if (this.size >= 4096) {
      const all = new Float32Array(this.size);
      let at = 0;
      for (const p of this.parts) { all.set(p, at); at += p.length; }
      this.port.postMessage({ from: this.from, sound: all }, [all.buffer]);
      this.parts = []; this.size = 0; this.from = null;
    }
    return true;
  }
});
