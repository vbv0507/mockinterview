class MicrophoneCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.chunkSize = 2048;
    this.buffer = new Float32Array(this.chunkSize);
    this.bufferedSamples = 0;
  }

  process(inputs) {
    const channel = inputs[0]?.[0];
    if (!channel?.length) return true;

    let offset = 0;
    while (offset < channel.length) {
      const available = this.chunkSize - this.bufferedSamples;
      const copyLength = Math.min(available, channel.length - offset);
      this.buffer.set(
        channel.subarray(offset, offset + copyLength),
        this.bufferedSamples,
      );
      this.bufferedSamples += copyLength;
      offset += copyLength;

      if (this.bufferedSamples === this.chunkSize) {
        this.port.postMessage(this.buffer, [this.buffer.buffer]);
        this.buffer = new Float32Array(this.chunkSize);
        this.bufferedSamples = 0;
      }
    }

    return true;
  }
}

registerProcessor("microphone-capture-processor", MicrophoneCaptureProcessor);
