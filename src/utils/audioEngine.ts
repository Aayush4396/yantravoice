/**
 * Real-time PCM Audio Engine for Gemini 3.8 Live:
 * - Captures 16 kHz mono Int16 little-endian PCM from industrial headset mic.
 * - Plays 24 kHz PCM responses gaplessly via AudioBufferSourceNode `nextStartTime` scheduling.
 * - Flushes queued audio instantly on barge-in (`interrupted`) and measures exact ms.
 * - Includes an optional Web Audio shop-floor background noise simulator (presentation/testing aid).
 * - Includes an in-app 16 kHz PCM Clip Recorder & real-time 1x PCM Clip Streamer.
 */

export function downsampleTo16k(input: Float32Array, inputSampleRate: number): Float32Array {
  if (inputSampleRate === 16000 || input.length === 0) {
    return input;
  }
  const ratio = inputSampleRate / 16000;
  const outputLength = Math.max(1, Math.floor(input.length / ratio));
  const output = new Float32Array(outputLength);
  for (let i = 0; i < outputLength; i++) {
    const srcIndex = i * ratio;
    const low = Math.floor(srcIndex);
    const high = Math.min(input.length - 1, low + 1);
    const frac = srcIndex - low;
    output[i] = input[low] * (1 - frac) + input[high] * frac;
  }
  return output;
}

export function float32ToBase64Pcm16(float32: Float32Array): string {
  const int16 = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    int16[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
  }
  const bytes = new Uint8Array(int16.buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function base64Pcm16ToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const byteLen = binary.length;
  const bytes = new Uint8Array(byteLen);
  for (let i = 0; i < byteLen; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const sampleCount = Math.floor(byteLen / 2);
  const view = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2);
  const float32 = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    float32[i] = view.getInt16(i * 2, true) / 32768;
  }
  return float32;
}

export interface RecordedClip {
  id: string;
  name: string;
  durationSec: number;
  pcm16: Int16Array;
}

export class VoiceAudioEngine {
  private inputCtx: AudioContext | null = null;
  private outputCtx: AudioContext | null = null;
  private mediaStream: MediaStream | null = null;
  private processorNode: ScriptProcessorNode | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private silentGain: GainNode | null = null;

  private activeSources = new Set<AudioBufferSourceNode>();
  private nextStartTime = 0;
  private muted = false;

  // Shop-floor noise simulator nodes (presentation aid)
  private noiseCtx: AudioContext | null = null;
  private noiseGain: GainNode | null = null;
  private noiseSource: AudioBufferSourceNode | null = null;

  // Real-time amplitude tracking (0..1)
  private currentInputLevel = 0;
  private currentOutputLevel = 0;

  // Clip streaming state
  private clipStreamAbort: (() => void) | null = null;

  setMuted(isMuted: boolean): void {
    this.muted = isMuted;
  }

  getLevels(): { input: number; output: number } {
    return { input: this.currentInputLevel, output: this.currentOutputLevel };
  }

  /**
   * Must be called inside a user click gesture so Chrome/Safari unlock 24 kHz audio playback
   * before asynchronous Live API audio chunks arrive.
   */
  async unlockAudio(): Promise<void> {
    const ctx = this.ensureOutputContext();
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        // ignore if already running
      }
    }
  }

  async startMicrophone(
    onPcmChunk: (base64Pcm16: string, rms: number) => void
  ): Promise<{ sampleRate: number }> {
    this.stopMicrophone();

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Browser does not expose microphone capture (navigator.mediaDevices.getUserMedia).');
    }

    this.mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });

    try {
      this.inputCtx = new AudioContext({ sampleRate: 16000 });
    } catch {
      this.inputCtx = new AudioContext();
    }

    if (this.inputCtx.state === 'suspended') {
      await this.inputCtx.resume();
    }

    const actualRate = this.inputCtx.sampleRate;
    const bufferSize = actualRate >= 44100 ? 4096 : 2048;

    this.sourceNode = this.inputCtx.createMediaStreamSource(this.mediaStream);
    this.processorNode = this.inputCtx.createScriptProcessor(bufferSize, 1, 1);
    this.silentGain = this.inputCtx.createGain();
    this.silentGain.gain.value = 0;

    this.processorNode.onaudioprocess = (event) => {
      if (this.muted) {
        this.currentInputLevel = 0;
        return;
      }
      const rawData = event.inputBuffer.getChannelData(0);
      const pcm16kData = downsampleTo16k(rawData, actualRate);

      let sumSq = 0;
      for (let i = 0; i < pcm16kData.length; i++) {
        sumSq += pcm16kData[i] * pcm16kData[i];
      }
      const rms = Math.sqrt(sumSq / Math.max(1, pcm16kData.length));
      this.currentInputLevel = Math.min(1, rms * 5.0);

      const base64 = float32ToBase64Pcm16(pcm16kData);
      onPcmChunk(base64, rms);
    };

    this.sourceNode.connect(this.processorNode);
    this.processorNode.connect(this.silentGain);
    this.silentGain.connect(this.inputCtx.destination);
    return { sampleRate: actualRate };
  }

  stopMicrophone(): void {
    this.currentInputLevel = 0;
    if (this.processorNode) {
      this.processorNode.disconnect();
      this.processorNode.onaudioprocess = null;
      this.processorNode = null;
    }
    if (this.sourceNode) {
      this.sourceNode.disconnect();
      this.sourceNode = null;
    }
    if (this.silentGain) {
      this.silentGain.disconnect();
      this.silentGain = null;
    }
    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) {
        track.stop();
      }
      this.mediaStream = null;
    }
    if (this.inputCtx) {
      void this.inputCtx.close();
      this.inputCtx = null;
    }
  }

  private ensureOutputContext(): AudioContext {
    if (!this.outputCtx || this.outputCtx.state === 'closed') {
      try {
        this.outputCtx = new AudioContext({ sampleRate: 24000 });
      } catch {
        this.outputCtx = new AudioContext();
      }
      this.nextStartTime = 0;
    }
    if (this.outputCtx.state === 'suspended') {
      void this.outputCtx.resume();
    }
    return this.outputCtx;
  }

  /**
   * Schedules a 24 kHz raw PCM16 base64 chunk gaplessly using `nextStartTime`.
   * Never calls `decodeAudioData` on raw PCM.
   */
  enqueueOutputPcm24k(base64Pcm: string): void {
    const ctx = this.ensureOutputContext();
    const float32 = base64Pcm16ToFloat32(base64Pcm);
    if (float32.length === 0) return;

    let sumSq = 0;
    for (let i = 0; i < float32.length; i++) {
      sumSq += float32[i] * float32[i];
    }
    this.currentOutputLevel = Math.min(1, Math.sqrt(sumSq / float32.length) * 4);

    const buffer = ctx.createBuffer(1, float32.length, 24000);
    buffer.getChannelData(0).set(float32);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.015, this.nextStartTime);
    this.nextStartTime = startAt + buffer.duration;

    this.activeSources.add(source);
    source.onended = () => {
      this.activeSources.delete(source);
      if (this.activeSources.size === 0) {
        this.currentOutputLevel = 0;
      }
    };
    source.start(startAt);
  }

  /**
   * Immediately stops all queued/playing 24 kHz output chunks on barge-in (`interrupted`).
   * Returns exact local flush duration in milliseconds.
   */
  flushPlayback(): number {
    const t0 = performance.now();
    for (const src of this.activeSources) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // already stopped
      }
    }
    this.activeSources.clear();
    if (this.outputCtx) {
      this.nextStartTime = this.outputCtx.currentTime;
    } else {
      this.nextStartTime = 0;
    }
    this.currentOutputLevel = 0;
    return Math.max(1, Math.round(performance.now() - t0));
  }

  /**
   * Presentation & testing aid: synthesizes filtered factory-floor machinery hum (60–320 Hz + pink hiss)
   * locally in the browser speaker/headset to demonstrate noisy-bay conditions honestly.
   */
  async setShopFloorNoise(enabled: boolean, volume0to1: number): Promise<void> {
    if (!enabled) {
      if (this.noiseSource) {
        try {
          this.noiseSource.stop();
          this.noiseSource.disconnect();
        } catch {
          // ignore
        }
        this.noiseSource = null;
      }
      if (this.noiseCtx) {
        void this.noiseCtx.close();
        this.noiseCtx = null;
        this.noiseGain = null;
      }
      return;
    }

    if (!this.noiseCtx || this.noiseCtx.state === 'closed') {
      this.noiseCtx = new AudioContext();
      const sampleRate = this.noiseCtx.sampleRate;
      const length = sampleRate * 4;
      const buffer = this.noiseCtx.createBuffer(1, length, sampleRate);
      const data = buffer.getChannelData(0);

      // Filtered brown/pink machinery ambience + subtle 100 Hz press motor drone
      let lastOut = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        lastOut = (lastOut + 0.03 * white) / 1.03;
        const hum = Math.sin((2 * Math.PI * 100 * i) / sampleRate) * 0.14;
        data[i] = Math.max(-1, Math.min(1, lastOut * 2.2 + hum));
      }

      const src = this.noiseCtx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;

      const filter = this.noiseCtx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 680;

      this.noiseGain = this.noiseCtx.createGain();
      this.noiseGain.gain.value = Math.max(0, Math.min(0.45, volume0to1 * 0.45));

      src.connect(filter);
      filter.connect(this.noiseGain);
      this.noiseGain.connect(this.noiseCtx.destination);
      src.start();
      this.noiseSource = src;
    }

    if (this.noiseCtx.state === 'suspended') {
      await this.noiseCtx.resume();
    }
    if (this.noiseGain) {
      this.noiseGain.gain.setTargetAtTime(
        Math.max(0, Math.min(0.45, volume0to1 * 0.45)),
        this.noiseCtx.currentTime,
        0.05
      );
    }
  }

  /**
   * Decodes an uploaded .wav or raw .pcm file into a 16 kHz mono Int16Array for real-time streaming.
   */
  async decodeFileToPcm16(file: File): Promise<RecordedClip> {
    const arrayBuffer = await file.arrayBuffer();
    const lowerName = file.name.toLowerCase();

    if (lowerName.endsWith('.pcm') || lowerName.endsWith('.raw')) {
      const pcm16 = new Int16Array(arrayBuffer.slice(0, arrayBuffer.byteLength - (arrayBuffer.byteLength % 2)));
      return {
        id: `clip-${Date.now()}`,
        name: file.name,
        durationSec: Number((pcm16.length / 16000).toFixed(1)),
        pcm16,
      };
    }

    const decodeCtx = new AudioContext();
    try {
      const decoded = await decodeCtx.decodeAudioData(arrayBuffer.slice(0));
      const targetLen = Math.ceil(decoded.duration * 16000);
      const offline = new OfflineAudioContext(1, targetLen, 16000);
      const src = offline.createBufferSource();
      src.buffer = decoded;
      src.connect(offline.destination);
      src.start(0);
      const rendered = await offline.startRendering();
      const ch = rendered.getChannelData(0);
      const pcm16 = new Int16Array(ch.length);
      for (let i = 0; i < ch.length; i++) {
        const s = Math.max(-1, Math.min(1, ch[i]));
        pcm16[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
      }
      return {
        id: `clip-${Date.now()}`,
        name: file.name,
        durationSec: Number((pcm16.length / 16000).toFixed(1)),
        pcm16,
      };
    } finally {
      void decodeCtx.close();
    }
  }

  /**
   * Records a real technician utterance from the headset mic into a reusable 16 kHz PCM clip.
   */
  async recordBrowserClip(maxSeconds = 8): Promise<{ stop: () => Promise<RecordedClip> }> {
    const recCtx = new AudioContext({ sampleRate: 16000 });
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const src = recCtx.createMediaStreamSource(stream);
    const proc = recCtx.createScriptProcessor(2048, 1, 1);
    const gain = recCtx.createGain();
    gain.gain.value = 0;
    const chunks: Float32Array[] = [];
    let totalSamples = 0;
    const maxSamples = maxSeconds * 16000;

    proc.onaudioprocess = (e) => {
      if (totalSamples >= maxSamples) return;
      const copy = new Float32Array(e.inputBuffer.getChannelData(0));
      chunks.push(copy);
      totalSamples += copy.length;
    };

    src.connect(proc);
    proc.connect(gain);
    gain.connect(recCtx.destination);

    return {
      stop: async () => {
        proc.disconnect();
        src.disconnect();
        gain.disconnect();
        for (const t of stream.getTracks()) t.stop();
        await recCtx.close();

        const pcm16 = new Int16Array(totalSamples);
        let offset = 0;
        for (const c of chunks) {
          for (let i = 0; i < c.length && offset < totalSamples; i++, offset++) {
            const s = Math.max(-1, Math.min(1, c[i]));
            pcm16[offset] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
          }
        }
        return {
          id: `rec-${Date.now()}`,
          name: `Recorded Clip (${(pcm16.length / 16000).toFixed(1)}s)`,
          durationSec: Number((pcm16.length / 16000).toFixed(1)),
          pcm16,
        };
      },
    };
  }

  /**
   * Streams a 16 kHz PCM16 clip at true 1x real-time pace (1600 samples every 100 ms)
   * into the active Gemini Live WebSocket session.
   */
  streamPcmClipRealtime(
    clip: RecordedClip,
    onChunk: (base64Pcm16: string) => void,
    onProgress: (pct: number) => void,
    onDone: () => void
  ): void {
    this.stopClipStream();

    const samplesPerTick = 1600; // 100 ms at 16 kHz
    let offset = 0;
    let cancelled = false;

    const timer = window.setInterval(() => {
      if (cancelled) return;
      if (offset >= clip.pcm16.length) {
        window.clearInterval(timer);
        this.clipStreamAbort = null;
        this.currentInputLevel = 0;
        onProgress(100);
        onDone();
        return;
      }

      const slice = clip.pcm16.subarray(offset, Math.min(clip.pcm16.length, offset + samplesPerTick));
      offset += slice.length;

      const bytes = new Uint8Array(slice.buffer, slice.byteOffset, slice.byteLength);
      let binary = '';
      for (let i = 0; i < bytes.length; i++) {
        binary += String.fromCharCode(bytes[i]);
      }
      onChunk(btoa(binary));

      let sumSq = 0;
      for (let i = 0; i < slice.length; i++) {
        const n = slice[i] / 32768;
        sumSq += n * n;
      }
      this.currentInputLevel = Math.min(1, Math.sqrt(sumSq / slice.length) * 4.5);
      onProgress(Math.min(100, Math.round((offset / clip.pcm16.length) * 100)));
    }, 100);

    this.clipStreamAbort = () => {
      cancelled = true;
      window.clearInterval(timer);
      this.currentInputLevel = 0;
    };
  }

  stopClipStream(): void {
    if (this.clipStreamAbort) {
      this.clipStreamAbort();
      this.clipStreamAbort = null;
    }
  }

  dispose(): void {
    this.stopClipStream();
    this.stopMicrophone();
    this.flushPlayback();
    void this.setShopFloorNoise(false, 0);
    if (this.outputCtx) {
      void this.outputCtx.close();
      this.outputCtx = null;
    }
  }
}
