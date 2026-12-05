class Microphone extends AudioWorkletProcessor {
  constructor() {
    super();
    this.block = new DataView(new ArrayBuffer(1920));
    this.position = 0;
    this.active = false;
    this.port.onmessage = ({ data }) => {
      this.active = data;
      this.position = 0;
    };
  }

  process(inputs) {
    const samples = inputs[0]?.[0];
    if (!this.active || !samples) return true;
    for (const sample of samples) {
      this.block.setInt16(
        this.position,
        Math.round(Math.max(-1, Math.min(1, sample)) * 32767),
        true,
      );
      this.position += 2;
      if (this.position === this.block.byteLength) {
        const packet = this.block.buffer;
        this.port.postMessage(packet, [packet]);
        this.block = new DataView(new ArrayBuffer(1920));
        this.position = 0;
      }
    }
    return true;
  }
}
registerProcessor("station-mic", Microphone);
