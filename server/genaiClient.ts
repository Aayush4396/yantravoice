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
  'gemini-3.6-flash',
  'gemini-3.1-flash-lite',
  'gemini-flash-latest',
  'gemini-3.7-flash',
] as const;

const RECOVERABLE_STATUS_CODES = new Set([404, 429, 500, 503]);

let cachedBundle: GeminiClientBundle | null = null;

export function getGeminiAuthMode(): GeminiAuthMode {
  return process.env.GOOGLE_GENAI_USE_VERTEXAI === 'true' ? 'vertex_adc' : 'api_key';
}

export function isGeminiConfigured(): boolean {
  if (getGeminiAuthMode() === 'vertex_adc') {
    return Boolean(process.env.GOOGLE_CLOUD_PROJECT);
  }
  return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY');
}

/**
 * Dual-mode @google/genai factory:
 * - Cloud Run / Agent Platform production: ADC via Vertex AI (`GOOGLE_GENAI_USE_VERTEXAI=true`),
 *   separate regional client (`asia-south1`) for Live API and `global` client for embeddings/text.
 * - AI Studio Preview: Server-side `process.env.GEMINI_API_KEY` (never exposed to browser).
 */
export function getGeminiBundle(): GeminiClientBundle {
  if (cachedBundle) return cachedBundle;

  const authMode = getGeminiAuthMode();
  const liveLocation = process.env.GEMINI_LIVE_LOCATION || 'asia-south1';
  const globalLocation = process.env.GEMINI_GLOBAL_LOCATION || 'global';
  const liveModel = process.env.GEMINI_LIVE_MODEL || 'gemini-3.8-live';
  const embeddingModel = process.env.GEMINI_EMBEDDING_MODEL || 'gemini-embedding-2';

  if (authMode === 'vertex_adc') {
    const project = process.env.GOOGLE_CLOUD_PROJECT;
    if (!project) {
      throw new Error('GOOGLE_CLOUD_PROJECT is required when GOOGLE_GENAI_USE_VERTEXAI=true');
    }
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
    cachedBundle = {
      authMode,
      liveClient,
      globalClient,
      liveLocation,
      globalLocation,
      liveModel,
      embeddingModel,
    };
    return cachedBundle;
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in the server environment.');
  }

  const liveClient = new GoogleGenAI({
    apiKey,
    httpOptions: {
      apiVersion: 'v1beta',
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const globalClient = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  cachedBundle = {
    authMode,
    liveClient,
    globalClient,
    liveLocation: 'ai-studio',
    globalLocation: 'ai-studio',
    liveModel,
    embeddingModel,
  };
  return cachedBundle;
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
 * recoverable errors (503, 429, 404, 500).
 */
export async function generateContentWithFallback(
  contents: string,
  systemInstruction?: string
): Promise<{ text: string; modelUsed: string }> {
  const { globalClient } = getGeminiBundle();
  let lastError: unknown;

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
      const status = extractStatusCode(err);
      if (status !== null && RECOVERABLE_STATUS_CODES.has(status)) {
        continue;
      }
      // Also continue on model-not-found text errors
      const msg = err instanceof Error ? err.message : String(err);
      if (/NOT_FOUND|UNAVAILABLE|RESOURCE_EXHAUSTED|INTERNAL/i.test(msg)) {
        continue;
      }
      throw err;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('All Gemini fallback models failed to generate content.');
}

/**
 * Computes a 768-dimensional embedding via gemini-embedding-2 (with fallback to gemini-embedding-001).
 * Returns null if API key/ADC is unavailable so caller can cleanly degrade to lexical scoring.
 */
export async function computeEmbedding768(text: string): Promise<number[] | null> {
  if (!isGeminiConfigured()) return null;
  const { globalClient, embeddingModel } = getGeminiBundle();
  const candidates = [embeddingModel, 'gemini-embedding-001'];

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
  return null;
}
