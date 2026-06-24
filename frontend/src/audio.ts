// Audio helpers for the xAI realtime API (PCM16 little-endian).
// Adapted from the conversion helpers in the xAI Voice Agent docs.

export function float32ToBase64PCM16(float32: Float32Array): string {
  const pcm16 = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const bytes = new Uint8Array(pcm16.buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function base64PCM16ToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const pcm16 = new Int16Array(bytes.buffer);
  const float32 = new Float32Array(pcm16.length);
  for (let i = 0; i < pcm16.length; i++) {
    float32[i] = pcm16[i] / 32768.0;
  }
  return float32;
}

/**
 * Queues PCM16 audio chunks and plays them back-to-back through an AudioContext,
 * scheduling each buffer right after the previous one for gap-free playback.
 */
export class PlaybackQueue {
  private nextStartTime = 0;
  private sources: AudioBufferSourceNode[] = [];

  constructor(
    private readonly ctx: AudioContext,
    private readonly sampleRate: number,
    // Optional extra node to also receive assistant audio (e.g. a recording
    // destination), so the recording captures both sides of the conversation.
    private readonly tap?: AudioNode,
  ) {}

  enqueue(float32: Float32Array): void {
    if (float32.length === 0) return;
    const buffer = this.ctx.createBuffer(1, float32.length, this.sampleRate);
    buffer.getChannelData(0).set(float32);

    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.ctx.destination);
    if (this.tap) source.connect(this.tap);

    const now = this.ctx.currentTime;
    const startAt = Math.max(now, this.nextStartTime);
    source.start(startAt);
    this.nextStartTime = startAt + buffer.duration;

    this.sources.push(source);
    source.onended = () => {
      this.sources = this.sources.filter((s) => s !== source);
    };
  }

  /** Stop all scheduled audio immediately (used for barge-in / interruptions). */
  clear(): void {
    for (const source of this.sources) {
      try {
        source.stop();
      } catch {
        // already stopped
      }
    }
    this.sources = [];
    this.nextStartTime = 0;
  }
}

function writeString(view: DataView, offset: number, str: string): void {
  for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
}

// Encode mono Float32 PCM into a 16-bit WAV blob. xAI STT auto-detects WAV
// containers (unlike browser MediaRecorder's webm, which it doesn't accept).
function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  writeString(view, 0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeString(view, 8, 'WAVE');
  writeString(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(view, 36, 'data');
  view.setUint32(40, samples.length * 2, true);
  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }
  return new Blob([view], { type: 'audio/wav' });
}

/**
 * Records mic audio as raw PCM (via the same worklet the call uses) and yields a
 * WAV blob on stop — used for the agent builder's "speak your description"
 * feature, which feeds Grok Speech-to-Text.
 */
export class MicWavRecorder {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private worklet: AudioWorkletNode | null = null;
  private chunks: Float32Array[] = [];
  private sampleRate = 48000;

  async start(): Promise<void> {
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
    });
    this.ctx = new AudioContext();
    this.sampleRate = this.ctx.sampleRate;
    await this.ctx.audioWorklet.addModule('/pcm-recorder-processor.js');

    const source = this.ctx.createMediaStreamSource(this.stream);
    this.worklet = new AudioWorkletNode(this.ctx, 'pcm-recorder-processor');
    this.worklet.port.onmessage = (e: MessageEvent<Float32Array>) => {
      this.chunks.push(new Float32Array(e.data));
    };
    // Keep the worklet pulling without echoing the mic to the speakers.
    const muted = this.ctx.createGain();
    muted.gain.value = 0;
    source.connect(this.worklet);
    this.worklet.connect(muted);
    muted.connect(this.ctx.destination);
  }

  async stop(): Promise<Blob> {
    this.worklet?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());

    const total = this.chunks.reduce((sum, c) => sum + c.length, 0);
    const merged = new Float32Array(total);
    let offset = 0;
    for (const c of this.chunks) {
      merged.set(c, offset);
      offset += c.length;
    }
    const sr = this.sampleRate;

    if (this.ctx && this.ctx.state !== 'closed') await this.ctx.close();
    this.chunks = [];
    this.worklet = null;
    this.stream = null;
    this.ctx = null;

    return encodeWav(merged, sr);
  }
}

// Candidate MediaRecorder containers, in order of preference. Browser support
// varies (Chrome favors webm/opus, Safari only supports mp4).
const RECORDING_MIME_CANDIDATES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
  'audio/ogg;codecs=opus',
];

function pickSupportedMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  return RECORDING_MIME_CANDIDATES.find((t) =>
    MediaRecorder.isTypeSupported(t),
  );
}

/**
 * Records a single mixed audio stream (user mic + assistant playback) for the
 * duration of a call and yields a single Blob when stopped. Both the mic source
 * and the PlaybackQueue tap should be connected to `destination` upstream.
 */
export class CallRecorder {
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  readonly mimeType: string;
  // True when the browser actually supports recording the chosen container.
  readonly supported: boolean;

  constructor(private readonly stream: MediaStream) {
    const picked = pickSupportedMimeType();
    this.supported = Boolean(picked);
    // Strip codec params for the stored/declared content type.
    this.mimeType = (picked ?? 'audio/webm').split(';')[0];
    if (picked) {
      this.recorder = new MediaRecorder(this.stream, { mimeType: picked });
      this.recorder.ondataavailable = (e) => {
        if (e.data.size > 0) this.chunks.push(e.data);
      };
    }
  }

  start(): void {
    // Timeslice so data flushes periodically even on long calls.
    this.recorder?.start(1000);
  }

  /** Stops recording and resolves with the assembled Blob (null if unsupported). */
  stop(): Promise<Blob | null> {
    return new Promise((resolve) => {
      const recorder = this.recorder;
      if (!recorder || recorder.state === 'inactive') {
        resolve(this.chunks.length ? this.toBlob() : null);
        return;
      }
      recorder.onstop = () => resolve(this.toBlob());
      recorder.stop();
    });
  }

  private toBlob(): Blob {
    return new Blob(this.chunks, { type: this.mimeType });
  }
}
