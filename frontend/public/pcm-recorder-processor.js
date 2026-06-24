// AudioWorklet processor that buffers mono Float32 mic samples and posts them
// to the main thread in ~100ms chunks. Runs on the audio render thread.
//
// The AudioContext is created at 24kHz, so the samples emitted here are already
// at the rate the xAI realtime API expects (PCM16, 24kHz).

const CHUNK_SAMPLES = 2400; // 100ms @ 24kHz

class PcmRecorderProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buffer = new Float32Array(CHUNK_SAMPLES);
    this._offset = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) {
      return true;
    }
    const channel = input[0];
    if (!channel) {
      return true;
    }

    for (let i = 0; i < channel.length; i++) {
      this._buffer[this._offset++] = channel[i];
      if (this._offset === CHUNK_SAMPLES) {
        // Copy so we don't transfer the reused buffer.
        this.port.postMessage(this._buffer.slice(0));
        this._offset = 0;
      }
    }
    return true;
  }
}

registerProcessor('pcm-recorder-processor', PcmRecorderProcessor);
