import { GoogleGenAI } from '@google/genai';

export type GeminiAuthMode = 'vertex_adc' | 'api_key';

export interface GeminiClientBundle {
  authMode: GeminiAuthMode;
  liveClient: GoogleGenAI;
  globalClient: GoogleGenAI;
  liveLocation: string;
  globalLocation: string;
  liveModel: string;
  embeddingModel: string;
}

const FALLBACK_TEXT_MODELS = [
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-3.1-flash-lite',
  'gemini-flash-latest',
] as const;

const RECOVERABLE_STATUS_CODES = new Set([404, 429, 500, 503]);

let cachedPrimaryBundle: GeminiClientBundle | null = null;
let cachedApiKeyBundle: GeminiClientBundle | null = null;

export function hasApiKeyCredentials(): boolean {
  return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY');
}

export function getGeminiAuthMode(): GeminiAuthMode {
  return process.env.GOOGLE_GENAI_USE_VERTEXAI === 'true' ? 'vertex_adc' : 'api_key';
}

export function isGeminiConfigured(): boolean {
  if (getGeminiAuthMode() === 'vertex_adc' && Boolean(process.env.GOOGLE_CLOUD_PROJECT)) {
    return true;
  }
  return hasApiKeyCredentials();
}

export function isVertexApiDisabledOrAuthError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /has not been used in project|it is disabled|Agent Platform API|aiplatform|PERMISSION_DENIED|UNAUTHENTICATED|Could not load the default credentials|code 1008|\b403\b|\b401\b/i.test(
    msg
  );
}

export function getApiKeyBundle(): GeminiClientBundle | null {
  if (cachedApiKeyBundle) return cachedApiKeyBundle;
  if (!hasApiKeyCredentials()) return null;

  const apiKey = process.env.GEMINI_API_KEY!;
  const liveModel = process.env.GEMINI_LIVE_MODEL || 'gemini-3.8-live';
  const embeddingModel = process.env.GEMINI_EMBEDDING_MODEL || 'gemini-embedding-2';

  const liveClient = new GoogleGenAI({
    vertexai: false,
    apiKey,
    httpOptions: {
      apiVersion: 'v1beta',
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const globalClient = new GoogleGenAI({
    vertexai: false,
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  cachedApiKeyBundle = {
    authMode: 'api_key',
    liveClient,
    globalClient,
    liveLocation: 'ai-studio',
    globalLocation: 'ai-studio',
    liveModel,
    embeddingModel,
  };
  return cachedApiKeyBundle;
}

/**
 * Dual-mode @google/genai factory:
 * - Cloud Run / Agent Platform production: ADC via Vertex AI (`GOOGLE_GENAI_USE_VERTEXAI=true`),
 *   separate regional client (`asia-south1`) for Live API and `global` client for embeddings/text.
 * - AI Studio Preview: Server-side `process.env.GEMINI_API_KEY` (never exposed to browser).
 */
export function getGeminiBundle(): GeminiClientBundle {
  if (cachedPrimaryBundle) return cachedPrimaryBundle;

  const authMode = getGeminiAuthMode();
  const liveLocation = process.env.GEMINI_LIVE_LOCATION || 'asia-south1';
  const globalLocation = process.env.GEMINI_GLOBAL_LOCATION || 'global';
  const liveModel = process.env.GEMINI_LIVE_MODEL || 'gemini-3.8-live';
  const embeddingModel = process.env.GEMINI_EMBEDDING_MODEL || 'gemini-embedding-2';

  if (authMode === 'vertex_adc' && process.env.GOOGLE_CLOUD_PROJECT) {
    const project = process.env.GOOGLE_CLOUD_PROJECT;
    const liveClient = new GoogleGenAI({
      vertexai: true,
      project,
      location: liveLocation,
    });
    const globalClient = new GoogleGenAI({
      vertexai: true,
      project,
      location: globalLocation,
    });
    cachedPrimaryBundle = {
      authMode,
      liveClient,
      globalClient,
      liveLocation,
      globalLocation,
      liveModel,
      embeddingModel,
    };
    return cachedPrimaryBundle;
  }

  const apiKeyBundle = getApiKeyBundle();
  if (!apiKeyBundle) {
    if (authMode === 'vertex_adc') {
      throw new Error('GOOGLE_CLOUD_PROJECT is required when GOOGLE_GENAI_USE_VERTEXAI=true');
    }
    throw new Error('GEMINI_API_KEY is not configured in the server environment.');
  }

  cachedPrimaryBundle = apiKeyBundle;
  return cachedPrimaryBundle;
}

let vertexFallbackLocked = false;

/**
 * Returns available Gemini client bundles in priority order.
 * If Vertex ADC is primary and GEMINI_API_KEY is also present in the environment,
 * the API-key bundle is included as an automatic secondary fallback when Vertex / Agent Platform
 * API is disabled or unauthenticated on the target Cloud project.
 */
export function getClientBundlesInPriorityOrder(): GeminiClientBundle[] {
  const bundles: GeminiClientBundle[] = [];
  const primary = getGeminiBundle();

  if (primary.authMode === 'vertex_adc') {
    const fallbackApiKey = getApiKeyBundle();
    if (vertexFallbackLocked && fallbackApiKey) {
      return [fallbackApiKey];
    }
    bundles.push(primary);
    if (fallbackApiKey) {
      bundles.push(fallbackApiKey);
    }
    return bundles;
  }

  bundles.push(primary);
  return bundles;
}

export function markVertexFallbackLocked(): void {
  if (hasApiKeyCredentials()) {
    vertexFallbackLocked = true;
  }
}

export function getLiveModelCandidates(primaryModel: string): string[] {
  const list = [primaryModel, 'gemini-3.8-live'];
  return Array.from(new Set(list.filter(Boolean)));
}

function extractStatusCode(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const candidate = err as { status?: number; code?: number; message?: string };
  if (typeof candidate.status === 'number') return candidate.status;
  if (typeof candidate.code === 'number') return candidate.code;
  const msg = typeof candidate.message === 'string' ? candidate.message : '';
  const match = msg.match(/\b(404|429|500|503)\b/);
  return match ? Number(match[1]) : null;
}

/**
 * Resilient text generation helper with automated fallback ladder across
 * recoverable errors (503, 429, 404, 500) and Vertex-to-API-key auth fallback.
 */
export async function generateContentWithFallback(
  contents: string,
  systemInstruction?: string
): Promise<{ text: string; modelUsed: string }> {
  const bundles = getClientBundlesInPriorityOrder();
  let lastError: unknown;

  for (let bIdx = 0; bIdx < bundles.length; bIdx += 1) {
    const { globalClient, authMode } = bundles[bIdx];
    let shouldTryNextBundle = false;

    for (const model of FALLBACK_TEXT_MODELS) {
      try {
        const response = await globalClient.models.generateContent({
          model,
          contents,
          config: systemInstruction ? { systemInstruction } : undefined,
        });
        return {
          text: response.text ?? '',
          modelUsed: model,
        };
      } catch (err) {
        lastError = err;
        if (bIdx < bundles.length - 1 && isVertexApiDisabledOrAuthError(err)) {
          if (authMode === 'vertex_adc') markVertexFallbackLocked();
          shouldTryNextBundle = true;
          break;
        }
        const status = extractStatusCode(err);
        if (status !== null && RECOVERABLE_STATUS_CODES.has(status)) {
          continue;
        }
        const msg = err instanceof Error ? err.message : String(err);
        if (/NOT_FOUND|UNAVAILABLE|RESOURCE_EXHAUSTED|INTERNAL/i.test(msg)) {
          continue;
        }
        throw err;
      }
    }

    if (!shouldTryNextBundle) {
      break;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('All Gemini fallback models failed to generate content.');
}

/**
 * Computes a 768-dimensional embedding via gemini-embedding-2 (with fallback to gemini-embedding-001
 * and automatic Vertex-to-API-key fallback).
 * Returns null if API key/ADC is unavailable so caller can cleanly degrade to lexical scoring.
 */
export async function computeEmbedding768(text: string): Promise<number[] | null> {
  if (!isGeminiConfigured()) return null;
  const bundles = getClientBundlesInPriorityOrder();

  for (let bIdx = 0; bIdx < bundles.length; bIdx += 1) {
    const { globalClient, embeddingModel, authMode } = bundles[bIdx];
    const candidates = Array.from(new Set([embeddingModel, 'gemini-embedding-001']));
    let shouldTryNextBundle = false;

    for (const model of candidates) {
      try {
        const result = await globalClient.models.embedContent({
          model,
          contents: text,
          config: {
            outputDimensionality: 768,
          },
        });
        const values = result.embeddings?.[0]?.values;
        if (Array.isArray(values) && values.length > 0) {
          return values;
        }
      } catch (err) {
        if (bIdx < bundles.length - 1 && isVertexApiDisabledOrAuthError(err)) {
          if (authMode === 'vertex_adc') markVertexFallbackLocked();
          shouldTryNextBundle = true;
          break;
        }
        const status = extractStatusCode(err);
        const msg = err instanceof Error ? err.message : String(err);
        if (
          (status !== null && RECOVERABLE_STATUS_CODES.has(status)) ||
          /NOT_FOUND|UNAVAILABLE|RESOURCE_EXHAUSTED|not supported/i.test(msg)
        ) {
          continue;
        }
        return null;
      }
    }

    if (!shouldTryNextBundle) {
      break;
    }
  }
  return null;
}

const FALLBACK_TTS_MODELS = [
  'gemini-3.8-flash-lite-tts',
  'gemini-3.1-flash-tts-preview',
] as const;

const FALLBACK_TRANSCRIBE_MODELS = [
  'gemini-3.5-transcribe',
  'gemini-3.8-flash',
  'gemini-3.1-flash-lite',
] as const;

function wrapRawPcm24kAsWav(pcmBuf: Buffer, sampleRate = 24000): Buffer {
  const dataLength = pcmBuf.length;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + dataLength, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(dataLength, 40);
  return Buffer.concat([header, pcmBuf]);
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${ms}ms (503 UNAVAILABLE)`));
    }, ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function getSpeechClientBundles(): GeminiClientBundle[] {
  const apiKeyBundle = getApiKeyBundle();
  const ordered = getClientBundlesInPriorityOrder();
  if (!apiKeyBundle) return ordered;
  // Prefer the Gemini Developer API (v1beta) bundle for 3.8 TTS & 3.5 Transcribe
  return [apiKeyBundle, ...ordered.filter((b) => b !== apiKeyBundle)];
}

/**
 * Generates spoken technician audio via Gemini TTS (`gemini-3.8-flash-lite-tts`),
 * returning a guaranteed standard mono 16-bit WAV buffer (24 kHz) plus model metadata.
 */
export async function synthesizeSpeechWav(
  utterance: string,
  voiceName: string = 'Charon',
  _styleHint?: string
): Promise<{ wavBuffer: Buffer; modelUsed: string; latencyMs: number }> {
  const bundles = getSpeechClientBundles();
  const prompt = utterance.trim();
  let lastError: unknown;

  for (let bIdx = 0; bIdx < bundles.length; bIdx += 1) {
    const bundle = bundles[bIdx];
    const client = bundle.authMode === 'api_key' ? bundle.liveClient : bundle.globalClient;
    let shouldTryNextBundle = false;

    for (const model of FALLBACK_TTS_MODELS) {
      const t0 = Date.now();
      try {
        const response = await withTimeout(
          client.models.generateContent({
            model,
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            config: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName },
                },
              },
            },
          }),
          25_000,
          `TTS ${model}`
        );
        const part = response.candidates?.[0]?.content?.parts?.find((p) =>
          Boolean(p.inlineData?.data)
        );
        const b64 = part?.inlineData?.data;
        if (!b64) {
          throw new Error(`TTS model ${model} returned no audio inlineData.`);
        }
        const rawBuf = Buffer.from(b64, 'base64');
        const isAlreadyWav =
          rawBuf.length >= 44 &&
          rawBuf.toString('ascii', 0, 4) === 'RIFF' &&
          rawBuf.toString('ascii', 8, 12) === 'WAVE';

        let sampleRate = 24000;
        const mime = part?.inlineData?.mimeType || '';
        const rateMatch = mime.match(/rate=(\d+)/i);
        if (rateMatch) sampleRate = Number(rateMatch[1]) || 24000;

        const wavBuffer = isAlreadyWav ? rawBuf : wrapRawPcm24kAsWav(rawBuf, sampleRate);
        return {
          wavBuffer,
          modelUsed: model,
          latencyMs: Date.now() - t0,
        };
      } catch (err) {
        lastError = err;
        const msg = err instanceof Error ? err.message : String(err);
        if (
          bIdx < bundles.length - 1 &&
          (isVertexApiDisabledOrAuthError(err) || /Unknown name.*speechConfig|INVALID_ARGUMENT/i.test(msg))
        ) {
          if (bundle.authMode === 'vertex_adc') markVertexFallbackLocked();
          shouldTryNextBundle = true;
          break;
        }
        const status = extractStatusCode(err);
        if (
          (status !== null && RECOVERABLE_STATUS_CODES.has(status)) ||
          /NOT_FOUND|UNAVAILABLE|RESOURCE_EXHAUSTED|INTERNAL|timed out/i.test(msg)
        ) {
          continue;
        }
        throw err;
      }
    }

    if (!shouldTryNextBundle) break;
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('All Gemini TTS fallback models failed.');
}

/**
 * Transcribes a mono 16-bit WAV audio clip (including 85 dB noisy shop-floor recordings)
 * using Gemini Speech Transcription (`gemini-3.5-transcribe` with resilient fallback).
 */
export async function transcribeWavAudio(
  wavBuffer: Buffer,
  languageHint?: string
): Promise<{ transcript: string; modelUsed: string; latencyMs: number }> {
  const bundles = getSpeechClientBundles();
  const base64Audio = wavBuffer.toString('base64');
  const instruction = [
    'Transcribe the technician speech in this noisy factory-floor audio recording verbatim.',
    languageHint ? `Expected language / dialect mix: ${languageHint}.` : '',
    'Preserve all exact machine names, fault codes (e.g., E-47, ALM-304, VFD-12, ERR-88, E-999), and part SKUs (e.g., SKU-HYD-47, SKU-FLT-19, SKU-BRG-08, SKU-OIL-88).',
    'Output ONLY the verbatim transcript text with no markdown, timestamps, or commentary.',
  ]
    .filter(Boolean)
    .join(' ');

  let lastError: unknown;

  for (let bIdx = 0; bIdx < bundles.length; bIdx += 1) {
    const bundle = bundles[bIdx];
    const client = bundle.authMode === 'api_key' ? bundle.liveClient : bundle.globalClient;
    let shouldTryNextBundle = false;

    for (const model of FALLBACK_TRANSCRIBE_MODELS) {
      const t0 = Date.now();
      try {
        const response = await withTimeout(
          client.models.generateContent({
            model,
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    inlineData: {
                      mimeType: 'audio/wav',
                      data: base64Audio,
                    },
                  },
                  { text: instruction },
                ],
              },
            ],
          }),
          25_000,
          `Transcribe ${model}`
        );
        const transcript = (response.text ?? '').trim();
        if (!transcript) {
          throw new Error(`Transcription model ${model} returned empty transcript.`);
        }
        return {
          transcript,
          modelUsed: model,
          latencyMs: Date.now() - t0,
        };
      } catch (err) {
        lastError = err;
        const msg = err instanceof Error ? err.message : String(err);
        if (bIdx < bundles.length - 1 && isVertexApiDisabledOrAuthError(err)) {
          if (bundle.authMode === 'vertex_adc') markVertexFallbackLocked();
          shouldTryNextBundle = true;
          break;
        }
        const status = extractStatusCode(err);
        if (
          (status !== null && RECOVERABLE_STATUS_CODES.has(status)) ||
          /NOT_FOUND|UNAVAILABLE|RESOURCE_EXHAUSTED|INTERNAL|timed out/i.test(msg)
        ) {
          continue;
        }
        throw err;
      }
    }

    if (!shouldTryNextBundle) break;
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('All Gemini transcription fallback models failed.');
}

