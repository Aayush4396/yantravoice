/**
 * Pure Node.js Audio DSP & WAV Utilities for 85 dB Industrial Machine Noise Validation:
 * - Parses and writes standard 16-bit mono PCM WAV files (RIFF header).
 * - Resamples 24 kHz Gemini TTS WAV output cleanly to 16 kHz mono PCM16.
 * - Synthesizes a reproducible, calibrated industrial plant-floor noise bed (85 dB SPL model):
 *   hydraulic press 60/120 Hz low-frequency thump + CNC spindle 420/840 Hz whine +
 *   conveyor/pneumatic pink/brown broadband shop-floor rumble + periodic impact transients.
 * - Mixes clean technician speech with the 85 dB machine noise bed at exact target SNR (dB).
 */

export interface DecodedWav {
  sampleRate: number;
  channels: number;
  samples: Float32Array; // mono [-1, 1]
}

export function parseWavBuffer(buf: Buffer): DecodedWav {
  if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('Invalid WAV header: missing RIFF/WAVE markers.');
  }

  let offset = 12;
  let sampleRate = 24000;
  let channels = 1;
  let bitsPerSample = 16;
  let dataStart = -1;
  let dataSize = 0;

  while (offset + 8 <= buf.length) {
    const chunkId = buf.toString('ascii', offset, offset + 4);
    const chunkSize = buf.readUInt32LE(offset + 4);
    if (chunkId === 'fmt ') {
      channels = buf.readUInt16LE(offset + 10);
      sampleRate = buf.readUInt32LE(offset + 12);
      bitsPerSample = buf.readUInt16LE(offset + 22);
    } else if (chunkId === 'data') {
      dataStart = offset + 8;
      dataSize = Math.min(chunkSize, buf.length - dataStart);
      break;
    }
    offset += 8 + chunkSize + (chunkSize % 2);
  }

  if (dataStart < 0 || bitsPerSample !== 16) {
    throw new Error(`Unsupported WAV format (bitsPerSample=${bitsPerSample}, dataStart=${dataStart}).`);
  }

  const totalFrames = Math.floor(dataSize / (2 * channels));
  const samples = new Float32Array(totalFrames);
  for (let i = 0; i < totalFrames; i++) {
    let sum = 0;
    for (let ch = 0; ch < channels; ch++) {
      const bytePos = dataStart + (i * channels + ch) * 2;
      sum += buf.readInt16LE(bytePos) / 32768;
    }
    samples[i] = sum / channels;
  }

  return { sampleRate, channels: 1, samples };
}

export function encodeMonoWav16Bit(samples: Float32Array, sampleRate = 16000): Buffer {
  const dataLength = samples.length * 2;
  const buf = Buffer.alloc(44 + dataLength);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataLength, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16); // PCM fmt chunk size
  buf.writeUInt16LE(1, 20); // PCM format
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28); // byte rate
  buf.writeUInt16LE(2, 32); // block align
  buf.writeUInt16LE(16, 34); // bits per sample
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataLength, 40);

  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    const int16 = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
    buf.writeInt16LE(int16, 44 + i * 2);
  }
  return buf;
}

export function resampleMonoLinear(
  input: Float32Array,
  fromRate: number,
  toRate: number
): Float32Array {
  if (fromRate === toRate || input.length === 0) return new Float32Array(input);
  const ratio = fromRate / toRate;
  const outLen = Math.max(1, Math.floor(input.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const lo = Math.floor(pos);
    const hi = Math.min(input.length - 1, lo + 1);
    const frac = pos - lo;
    out[i] = input[lo] * (1 - frac) + input[hi] * frac;
  }
  return out;
}

export function computeRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    sum += samples[i] * samples[i];
  }
  return Math.sqrt(sum / samples.length);
}

/**
 * Deterministic PRNG (Mulberry32) so 85 dB noise evaluation runs are 100% reproducible.
 */
function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generates a realistic factory-floor 85 dB SPL industrial machine noise bed:
 * - Hydraulic press motor harmonics (60 Hz, 120 Hz, 180 Hz)
 * - CNC high-speed spindle whine (420 Hz, 840 Hz, 1680 Hz)
 * - Broadband pink/brown conveyor & pneumatic exhaust hiss
 * - Periodic mechanical press cycle thumps every 1.4 seconds
 */
export function generate85DbMachineNoiseBed(
  durationSec: number,
  sampleRate = 16000,
  seed = 85001
): Float32Array {
  const length = Math.max(1, Math.floor(durationSec * sampleRate));
  const out = new Float32Array(length);
  const rng = createSeededRng(seed);

  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let brown = 0;

  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    const white = rng() * 2 - 1;

    // Pink-filtered broadband machinery hiss
    b0 = 0.99765 * b0 + white * 0.099046;
    b1 = 0.963 * b1 + white * 0.2965164;
    b2 = 0.57 * b2 + white * 1.0526913;
    const pink = (b0 + b1 + b2 + white * 0.1848) * 0.14;

    // Brown low-frequency plant rumble
    brown = (brown + 0.04 * white) / 1.04;

    // Hydraulic press motor & pump harmonics
    const pressHum =
      Math.sin(2 * Math.PI * 60 * t) * 0.22 +
      Math.sin(2 * Math.PI * 120 * t) * 0.15 +
      Math.sin(2 * Math.PI * 180 * t) * 0.08;

    // CNC spindle & compressor whine
    const spindleWhine =
      Math.sin(2 * Math.PI * 420 * t + Math.sin(2 * Math.PI * 1.2 * t) * 0.4) * 0.11 +
      Math.sin(2 * Math.PI * 840 * t) * 0.06 +
      Math.sin(2 * Math.PI * 1680 * t) * 0.03;

    // Periodic hydraulic press stroke impact every 1.4s
    const cyclePhase = t % 1.4;
    const impactEnv = cyclePhase < 0.09 ? Math.exp(-cyclePhase * 42) : 0;
    const impact = impactEnv * (Math.sin(2 * Math.PI * 95 * t) * 0.45 + white * 0.22);

    out[i] = pink + brown * 1.4 + pressHum + spindleWhine + impact;
  }

  // Normalize to -14 dBFS RMS (representing steady 85 dB SPL calibrated industrial ambient bed)
  const rms = computeRms(out);
  const targetRms = 0.2; // -14 dBFS reference for 85 dB SPL
  const gain = rms > 0 ? targetRms / rms : 1;
  for (let i = 0; i < length; i++) {
    out[i] = Math.max(-0.98, Math.min(0.98, out[i] * gain));
  }
  return out;
}

/**
 * Mixes clean mono speech with the 85 dB machine noise bed at an exact target SNR (dB).
 * - targetSnrDb = +6 dB: realistic close-talking industrial noise-cancelling headset in 85 dB bay (~91 dB speech / 85 dB ambient)
 * - targetSnrDb = 0 dB: extreme open-mic 85 dB bay stress test (equal speech and machine noise energy)
 */
export function mixSpeechWithMachineNoise(
  cleanSpeech: Float32Array,
  noiseBed: Float32Array,
  targetSnrDb: number
): { mixed: Float32Array; actualSnrDb: number; speechRms: number; noiseRms: number } {
  // Pad 0.35s of pure ambient 85 dB noise before and after speech for realistic VAD onset/offset
  const padSamples = Math.floor(0.35 * 16000);
  const totalLen = cleanSpeech.length + padSamples * 2;
  const mixed = new Float32Array(totalLen);

  // Measure active speech RMS (ignoring leading/trailing near-silence)
  const activeSamples: number[] = [];
  for (let i = 0; i < cleanSpeech.length; i++) {
    if (Math.abs(cleanSpeech[i]) > 0.015) {
      activeSamples.push(cleanSpeech[i]);
    }
  }
  const speechRms =
    activeSamples.length > 100
      ? Math.sqrt(activeSamples.reduce((acc, v) => acc + v * v, 0) / activeSamples.length)
      : Math.max(0.05, computeRms(cleanSpeech));

  const baseNoiseRms = Math.max(0.001, computeRms(noiseBed));
  // SNR_dB = 20 * log10(speechRms / scaledNoiseRms) => scaledNoiseRms = speechRms / 10^(SNR/20)
  const desiredNoiseRms = speechRms / Math.pow(10, targetSnrDb / 20);
  const noiseScale = desiredNoiseRms / baseNoiseRms;

  let peak = 0;
  for (let i = 0; i < totalLen; i++) {
    const s = i >= padSamples && i < padSamples + cleanSpeech.length ? cleanSpeech[i - padSamples] : 0;
    const n = noiseBed[i % noiseBed.length] * noiseScale;
    const v = s + n;
    mixed[i] = v;
    if (Math.abs(v) > peak) peak = Math.abs(v);
  }

  // Soft peak limiter only if clipping would occur (>0.96)
  if (peak > 0.96) {
    const norm = 0.96 / peak;
    for (let i = 0; i < totalLen; i++) {
      mixed[i] *= norm;
    }
  }

  const actualSnrDb = Number((20 * Math.log10(speechRms / desiredNoiseRms)).toFixed(2));
  return {
    mixed,
    actualSnrDb,
    speechRms: Number(speechRms.toFixed(4)),
    noiseRms: Number(desiredNoiseRms.toFixed(4)),
  };
}
