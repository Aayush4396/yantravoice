import { performance } from 'node:perf_hooks';
import type { CitationRef, PlantDocument, SearchResponse } from '../src/shared/types.ts';
import { PLANT_CORPUS } from './corpus.ts';
import { computeEmbedding768 } from './genaiClient.ts';

export type EmbedderFn = (text: string) => Promise<number[] | null>;

/**
 * Cross-language synonym & transliteration bridge for deterministic exact/lexical matching
 * across Tier A launch languages (Hindi/Hinglish, Tamil/Tanglish, Marathi, Indian English)
 * in addition to multilingual dense embeddings (gemini-embedding-2).
 */
const MULTILINGUAL_SYNONYM_MAP: Array<{ pattern: RegExp; canonicalTokens: string[] }> = [
  // Hydraulic Press 3 / E-47 / Seal / Pressure drop
  {
    pattern:
      /(?:\b(?:e[-\s]?47|press\s*3|press\s*three|hydraulic|seal|ram|gir\s*raha|kam\s*ho|kuraigirathu|oil\s*weep|leak|accumulator|sku[-\s]?hyd[-\s]?47)\b|हाइड्रोलिक|हायड्रोलिक|प्रेस\s*3|दबाव|प्रेशर|दाब|अழுத்தம்|அழுத்தம்|ஹைட்ராலிக்|சீல்|रैम|रॅम|गिर|कमी|लीक|एक्यूमुलेटर|सील)/gi,
    canonicalTokens: ['hydraulic', 'press', '3', 'e-47', 'pressure', 'drop', 'ram', 'seal', 'sku-hyd-47'],
  },
  // CNC Spindle 2 / ALM-304 / Thermal overload / Coolant strainer
  {
    pattern:
      /(?:\b(?:alm[-\s]?304|spindle\s*2|spindle|cnc|overheat|thermal|soodaaguthu|coolant|strainer|chiller|sku[-\s]?flt[-\s]?19)\b|स्पिंडल|स्पिंडल|सीएनसी|गर्म|गरम|तापमान|வெப்பம்|சூடாக|ஸ்பிண்டில்|कूलेंट|कुलंट|स्ट्रेनर|छलनी)/gi,
    canonicalTokens: ['cnc', 'spindle', '2', 'alm-304', 'thermal', 'overload', 'coolant', 'strainer', 'sku-flt-19'],
  },
  // Conveyor Line B / VFD-12 / Overcurrent / Drive bearing
  {
    pattern:
      /(?:\b(?:vfd[-\s]?12|conveyor|line\s*b|overcurrent|trip|bearing|pulley|belt|jam|seize|q[-\s]?04|capacitor|sku[-\s]?brg[-\s]?08)\b|कन्वेयर|कन्व्हेयर|लाइन\s*बी|वीएफडी|ओव्हरकरंट|ट्रिप|बियरिंग|பெயரிங்|கன்வேயர்|बेल्ट|जाम)/gi,
    canonicalTokens: ['conveyor', 'line', 'b', 'vfd-12', 'overcurrent', 'trip', 'drive', 'bearing', 'sku-brg-08'],
  },
  // Air Compressor 1 / ERR-88 / High discharge temp / Oil separator
  {
    pattern:
      /(?:\b(?:err[-\s]?88|compressor|air\s*compressor|discharge|oil\s*separator|filter|bv[-\s]?1|sku[-\s]?oil[-\s]?88)\b|कंप्रेसर|एयर\s*कंप्रेसर|एअर\s*कंप्रेसर|डिस्चार्ज|ऑयल\s*सेपरेटर|ऑइल\s*सेपरेटर|सेपरेटर|கம்பிரஸர்|எண்ணெய்|வெளியேற்ற|फिल्टर|व्हेंट)/gi,
    canonicalTokens: ['air', 'compressor', '1', 'err-88', 'high', 'discharge', 'temperature', 'oil', 'separator', 'filter', 'sku-oil-88'],
  },
  // LOTO / Safety keywords across languages
  {
    pattern:
      /(?:\b(?:loto|lockout|tagout|safety|depressurize|bleed|capacitor|breaker|isolation)\b|सुरक्षा|लॉकआउट|பாதுகாப்பு|बंद)/gi,
    canonicalTokens: ['loto', 'safety', 'lockout', 'isolate', 'depressurize'],
  },
];

// Explicit out-of-scope industrial assets that are NOT in the 4-machine Phase 1 corpus
const OUT_OF_CORPUS_PATTERNS = [
  /(?:\b(?:boiler|chiller\s*9|robot|welding\s*cell|forklift|lathe\s*7|turbine|crane|generator\s*4|x-999|e-999|alm-999|vfd-99)\b|बॉयलर|பாய்லர்|रोबोट|फोर्कलिफ्ट|टरबाइन|क्रेन)/i,
];

function normalizeCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function extractFaultCodesFromQuery(query: string): string[] {
  const matches =
    query.match(
      /\b(?:SKU[-\s]?[A-Z]{2,5}[-\s]?\d{1,4}|(?:ALM|VFD|ERR|WO|E)[-\s]?\d{1,4})\b/gi
    ) ?? [];
  return Array.from(new Set(matches.map((m) => normalizeCode(m))));
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  return denom === 0 ? 0 : dot / denom;
}

function tokenizeQuery(query: string): Set<string> {
  const tokens = new Set<string>();
  const lower = query.toLowerCase();
  for (const raw of lower.split(/[\s,.;:!?/()]+/)) {
    const clean = raw.trim();
    if (clean.length >= 2) tokens.add(clean);
  }
  for (const entry of MULTILINGUAL_SYNONYM_MAP) {
    if (entry.pattern.test(query)) {
      for (const tok of entry.canonicalTokens) {
        tokens.add(tok);
      }
    }
    entry.pattern.lastIndex = 0;
  }
  return tokens;
}

function computeLexicalScore(query: string, queryTokens: Set<string>, doc: PlantDocument): {
  exactCodeMatch: boolean;
  exactMachineMatch: boolean;
  lexicalScore: number;
} {
  const queryCodes = extractFaultCodesFromQuery(query);
  const docFaultCodes = new Set(doc.faultCodes.map(normalizeCode));
  const docSkus = new Set(doc.partSkus.map(normalizeCode));
  const docIdNorm = normalizeCode(doc.docId);
  const pageNorm = normalizeCode(doc.pageRef);

  let exactCodeMatch = false;
  for (const qc of queryCodes) {
    if (docFaultCodes.has(qc) || docSkus.has(qc) || docIdNorm.includes(qc) || pageNorm === qc) {
      exactCodeMatch = true;
      break;
    }
  }

  const haystack = `${doc.title} ${doc.machineName} ${doc.faultCodes.join(' ')} ${doc.partSkus.join(' ')} ${doc.summary} ${doc.content} ${doc.lotoSteps.join(' ')}`.toLowerCase();
  const machineLower = doc.machineName.toLowerCase();
  const exactMachineMatch =
    query.toLowerCase().includes(machineLower) ||
    (doc.machineId === 'hydraulic-press-3' && queryTokens.has('hydraulic') && queryTokens.has('press')) ||
    (doc.machineId === 'cnc-spindle-2' && (queryTokens.has('cnc') || queryTokens.has('spindle'))) ||
    (doc.machineId === 'conveyor-line-b' && queryTokens.has('conveyor')) ||
    (doc.machineId === 'air-compressor-1' && queryTokens.has('compressor'));

  let matchedTokens = 0;
  const meaningfulTokens = Array.from(queryTokens).filter(
    (t) => !['what', 'is', 'the', 'for', 'and', 'how', 'fix', 'check', 'hai', 'mein', 'ka', 'ki', 'ko', 'se', 'par'].includes(t)
  );
  for (const tok of meaningfulTokens) {
    if (haystack.includes(tok)) {
      matchedTokens += 1;
    }
  }

  const ratio = meaningfulTokens.length > 0 ? matchedTokens / Math.max(3, meaningfulTokens.length) : 0;
  let lexicalScore = Math.min(1, ratio * 0.7);
  if (exactCodeMatch) lexicalScore = Math.min(1, lexicalScore + 0.65);
  if (exactMachineMatch) lexicalScore = Math.min(1, lexicalScore + 0.3);
  if (doc.sourceType === 'oem_manual') lexicalScore += 0.04;

  return {
    exactCodeMatch,
    exactMachineMatch,
    lexicalScore: Math.min(1, lexicalScore),
  };
}

class LruCache<K, V> {
  private readonly maxSize: number;
  private readonly map = new Map<K, V>();

  constructor(maxSize = 128) {
    this.maxSize = maxSize;
  }

  get(key: K): V | undefined {
    const val = this.map.get(key);
    if (val === undefined) return undefined;
    this.map.delete(key);
    this.map.set(key, val);
    return val;
  }

  set(key: K, value: V): void {
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.maxSize) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey !== undefined) this.map.delete(oldestKey);
    }
    this.map.set(key, value);
  }

  size(): number {
    return this.map.size;
  }
}

export class HybridRetrievalEngine {
  private readonly corpus: PlantDocument[];
  private readonly embedder: EmbedderFn;
  private readonly queryCache = new LruCache<string, number[]>(128);
  private readonly docEmbeddings = new Map<string, number[]>();
  private indexPromise: Promise<boolean> | null = null;
  private embeddingsReady = false;

  constructor(corpus: PlantDocument[] = PLANT_CORPUS, embedder: EmbedderFn = computeEmbedding768) {
    this.corpus = corpus;
    this.embedder = embedder;
  }

  getCorpus(): PlantDocument[] {
    return this.corpus;
  }

  /**
   * Lazily computes 768-dim embeddings for all curated corpus documents once.
   */
  async ensureIndex(): Promise<boolean> {
    if (this.embeddingsReady) return true;
    if (this.indexPromise) return this.indexPromise;

    this.indexPromise = (async () => {
      try {
        const results = await Promise.all(
          this.corpus.map(async (doc) => {
            const text = `${doc.title}\nMachine: ${doc.machineName}\nFaults: ${doc.faultCodes.join(', ')}\nParts: ${doc.partSkus.join(', ')}\n${doc.summary}\n${doc.content}`;
            const vec = await this.embedder(text);
            return { docId: doc.docId, vec };
          })
        );

        let successCount = 0;
        for (const item of results) {
          if (item.vec && item.vec.length > 0) {
            this.docEmbeddings.set(item.docId, item.vec);
            successCount += 1;
          }
        }
        this.embeddingsReady = successCount === this.corpus.length;
        return this.embeddingsReady;
      } catch {
        this.embeddingsReady = false;
        return false;
      } finally {
        if (!this.embeddingsReady) {
          this.indexPromise = null;
        }
      }
    })();

    return this.indexPromise;
  }

  async search(rawQuery: string, limit = 4): Promise<SearchResponse> {
    const startMs = performance.now();
    const query = (rawQuery || '').trim();
    if (!query) {
      return {
        query: '',
        noSourceFound: true,
        reason: 'Empty maintenance query.',
        hits: [],
        toolLatencyMs: Math.round(performance.now() - startMs),
        embeddingLatencyMs: 0,
        cacheHit: false,
        mode: 'lexical_fallback',
      };
    }

    // Reject explicitly out-of-scope assets that do not exist in the 4-machine corpus
    const hasOutOfScopeAsset = OUT_OF_CORPUS_PATTERNS.some((rx) => rx.test(query));
    const queryTokens = tokenizeQuery(query);
    const queryCodes = extractFaultCodesFromQuery(query);

    // Check if an explicit unknown fault code was given that doesn't match ANY corpus document
    const knownCodes = new Set(
      this.corpus.flatMap((d) => [
        ...d.faultCodes.map(normalizeCode),
        ...d.partSkus.map(normalizeCode),
        normalizeCode(d.pageRef),
      ])
    );
    const hasUnknownExplicitCode =
      queryCodes.length > 0 && queryCodes.every((code) => !knownCodes.has(code));

    const embeddingsAvailable = await this.ensureIndex();
    let queryVec: number[] | null = null;
    let embeddingLatencyMs = 0;
    let cacheHit = false;

    if (embeddingsAvailable) {
      const normalizedKey = query.toLowerCase().replace(/\s+/g, ' ');
      const cached = this.queryCache.get(normalizedKey);
      if (cached) {
        queryVec = cached;
        cacheHit = true;
      } else {
        const embStart = performance.now();
        queryVec = await this.embedder(query);
        embeddingLatencyMs = Math.round(performance.now() - embStart);
        if (queryVec) {
          this.queryCache.set(normalizedKey, queryVec);
        }
      }
    }

    const mode: 'hybrid_embedding' | 'lexical_fallback' =
      embeddingsAvailable && queryVec ? 'hybrid_embedding' : 'lexical_fallback';

    if (hasOutOfScopeAsset || hasUnknownExplicitCode) {
      return {
        query,
        noSourceFound: true,
        reason:
          'NO_SOURCE_FOUND: Requested machine or fault code is not documented in the verified Phase 1 plant corpus (Hydraulic Press 3 E-47, CNC Spindle 2 ALM-304, Conveyor Line B VFD-12, Air Compressor 1 ERR-88). Escalate to Shift Supervisor.',
        hits: [],
        toolLatencyMs: Math.max(1, Math.round(performance.now() - startMs)),
        embeddingLatencyMs,
        cacheHit,
        mode,
      };
    }

    const scored = this.corpus.map((doc) => {
      const lex = computeLexicalScore(query, queryTokens, doc);
      let semScore = 0;
      if (queryVec) {
        const docVec = this.docEmbeddings.get(doc.docId);
        if (docVec) {
          semScore = Math.max(0, cosineSimilarity(queryVec, docVec));
        }
      }

      // Hybrid fusion: exact fault code always ranks highest, then semantic + lexical blend
      let finalScore: number;
      let matchType: 'exact_code' | 'semantic' | 'hybrid';
      if (lex.exactCodeMatch) {
        finalScore = Math.min(1, 0.72 + (mode === 'hybrid_embedding' ? semScore * 0.24 : lex.lexicalScore * 0.24) + (doc.sourceType === 'oem_manual' ? 0.04 : 0));
        matchType = 'exact_code';
      } else if (mode === 'hybrid_embedding') {
        finalScore = Math.min(1, semScore * 0.58 + lex.lexicalScore * 0.42);
        matchType = lex.lexicalScore > 0.25 ? 'hybrid' : 'semantic';
      } else {
        finalScore = lex.lexicalScore;
        matchType = 'hybrid';
      }

      return { doc, finalScore, matchType, lex, semScore };
    });

    scored.sort((a, b) => b.finalScore - a.finalScore);

    // Strict grounding threshold to enforce NO_SOURCE_FOUND on irrelevant queries
    const threshold = mode === 'hybrid_embedding' ? 0.52 : 0.32;
    const qualifying = scored.filter((item) => item.finalScore >= threshold).slice(0, limit);

    if (qualifying.length === 0) {
      return {
        query,
        noSourceFound: true,
        reason:
          'NO_SOURCE_FOUND: No verified OEM manual page, past CMMS ticket, or shift log matched with sufficient confidence. Do not guess — consult the Shift Supervisor.',
        hits: [],
        toolLatencyMs: Math.max(1, Math.round(performance.now() - startMs)),
        embeddingLatencyMs,
        cacheHit,
        mode,
      };
    }

    const hits: CitationRef[] = qualifying.map(({ doc, finalScore, matchType }) => ({
      docId: doc.docId,
      title: doc.title,
      sourceType: doc.sourceType,
      pageRef: doc.pageRef,
      machineName: doc.machineName,
      faultCodes: doc.faultCodes,
      score: Number(finalScore.toFixed(3)),
      matchType,
      excerpt: doc.summary,
      lotoSteps: doc.lotoSteps,
      partSkus: doc.partSkus,
    }));

    return {
      query,
      noSourceFound: false,
      hits,
      toolLatencyMs: Math.max(1, Math.round(performance.now() - startMs)),
      embeddingLatencyMs,
      cacheHit,
      mode,
    };
  }
}
