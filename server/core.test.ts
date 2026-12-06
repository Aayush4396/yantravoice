import test from 'node:test';
import assert from 'node:assert/strict';
import { HybridRetrievalEngine, cosineSimilarity, extractFaultCodesFromQuery } from './retrieval.ts';
import { CmmsDraftGuard, DRAFT_TTL_MS } from './cmmsGuard.ts';
import { LiveSessionLifecycle, IDLE_TIMEOUT_MS, MAX_SESSION_MS } from './sessionManager.ts';
import { runEvaluationSuite } from './eval/runEval.ts';
import { getLiveModelCandidates, isVertexApiDisabledOrAuthError } from './genaiClient.ts';
import {
  LiveCmmsConnector,
  buildProviderWorkOrderPayload,
  isBlockedInternalHost,
  validateCmmsBaseUrl,
} from './cmmsConnector.ts';
import {
  computeRms,
  encodeMonoWav16Bit,
  generate85DbMachineNoiseBed,
  mixSpeechWithMachineNoise,
  parseWavBuffer,
  resampleMonoLinear,
} from './eval/audioNoiseTools.ts';
import type { WorkOrderDraft } from '../src/shared/types.ts';

// Deterministic offline embedder for fast, repeatable unit tests
const mockEmbedder = async (text: string): Promise<number[]> => {
  const lower = text.toLowerCase();
  return [
    lower.includes('e-47') || lower.includes('hydraulic') || lower.includes('seal') ? 1 : 0.05,
    lower.includes('alm-304') || lower.includes('spindle') || lower.includes('coolant') ? 1 : 0.05,
    lower.includes('vfd-12') || lower.includes('conveyor') || lower.includes('bearing') ? 1 : 0.05,
    lower.includes('err-88') || lower.includes('compressor') || lower.includes('separator') ? 1 : 0.05,
  ];
};

test('HybridRetrievalEngine: exact fault code ranks OEM manual first and caches repeated queries', async () => {
  let embedCalls = 0;
  const countingEmbedder = async (text: string) => {
    embedCalls += 1;
    return mockEmbedder(text);
  };
  const engine = new HybridRetrievalEngine(undefined, countingEmbedder);

  const r1 = await engine.search('Hydraulic Press 3 mein E-47 pressure drop aa raha hai');
  assert.equal(r1.noSourceFound, false);
  assert.equal(r1.mode, 'hybrid_embedding');
  assert.equal(r1.hits[0].docId, 'OEM-HYD-P3-112');
  assert.equal(r1.hits[0].pageRef, 'p.112');
  assert.equal(r1.hits[0].matchType, 'exact_code');
  assert.ok(r1.hits[0].lotoSteps.length >= 2);
  assert.equal(r1.cacheHit, false);

  const callsAfterFirst = embedCalls;
  const r2 = await engine.search('Hydraulic Press 3 mein E-47 pressure drop aa raha hai');
  assert.equal(r2.cacheHit, true);
  assert.equal(embedCalls, callsAfterFirst, 'LRU cache must prevent redundant embedding call');
});

test('HybridRetrievalEngine: strict NO_SOURCE_FOUND on out-of-corpus machine or unknown code', async () => {
  const engine = new HybridRetrievalEngine(undefined, mockEmbedder);

  const boiler = await engine.search('Boiler 5 fault X-999 steam valve reset');
  assert.equal(boiler.noSourceFound, true);
  assert.equal(boiler.hits.length, 0);

  const unknownCode = await engine.search('Check fault code E-999 on machine');
  assert.equal(unknownCode.noSourceFound, true);
  assert.equal(unknownCode.hits.length, 0);
});

test('HybridRetrievalEngine: 30-query cross-language evaluation suite achieves >= 95% hit rate & 100% NO_SOURCE_FOUND', async () => {
  const engine = new HybridRetrievalEngine(undefined, mockEmbedder);
  const report = await runEvaluationSuite(engine);
  assert.equal(report.totalQueries, 30);
  assert.ok(report.hitRatePct >= 95, `Expected >= 95% hit rate, got ${report.hitRatePct}%`);
  assert.equal(report.noSourceAccuracyPct, 100);
  assert.equal(report.lotoAccuracyPct, 100);
});

test('CmmsDraftGuard: stages valid draft, blocks expired/cancelled drafts, enforces idempotency by draftId & callId', () => {
  const guard = new CmmsDraftGuard();
  const t0 = 1_700_000_000_000;

  // Reject unknown SKU
  const badSku = guard.stageWorkOrder({
    callId: 'call-bad',
    faultCode: 'E-47',
    partSku: 'SKU-UNKNOWN-99',
    qty: 1,
  }, t0);
  assert.equal(badSku.ok, false);

  // Stage valid in-stock maintenance draft (SKU-HYD-47 has stock 4)
  const staged = guard.stageWorkOrder({
    callId: 'call-stage-1',
    faultCode: 'E-47',
    partSku: 'SKU-HYD-47',
    qty: 1,
    priority: 'Critical',
    sourceDocId: 'OEM-HYD-P3-112',
    sourcePageRef: 'p.112',
  }, t0);
  assert.equal(staged.ok, true);
  assert.ok(staged.draft);
  assert.equal(staged.draft.orderType, 'maintenance');
  assert.equal(staged.draft.availableStock, 4);

  // Prepare commit within TTL
  const prep = guard.prepareCommit(staged.draft.draftId, 'call-commit-1', t0 + 10_000);
  assert.equal(prep.status, 'ready');
  assert.ok(prep.orderNumber?.startsWith('WO-'));

  // Record commit success
  guard.recordCommitSuccess(staged.draft.draftId, 'call-commit-1', prep.orderNumber!, 3, t0 + 10_500);

  // Duplicate callId MUST return idempotent replay
  const replayByCall = guard.prepareCommit('DRF-OTHER', 'call-commit-1', t0 + 11_000);
  assert.equal(replayByCall.status, 'already_committed');
  assert.equal(replayByCall.orderNumber, prep.orderNumber);

  // Duplicate draftId with new callId MUST also return idempotent replay
  const replayByDraft = guard.prepareCommit(staged.draft.draftId, 'call-commit-2', t0 + 11_000);
  assert.equal(replayByDraft.status, 'already_committed');
  assert.equal(replayByDraft.orderNumber, prep.orderNumber);

  // Expiry check (>120s)
  const staged2 = guard.stageWorkOrder({
    callId: 'call-stage-2',
    faultCode: 'ALM-304',
    partSku: 'SKU-FLT-19',
    qty: 1,
  }, t0);
  assert.ok(staged2.draft);
  const expiredPrep = guard.prepareCommit(staged2.draft.draftId, 'call-commit-exp', t0 + DRAFT_TTL_MS + 1);
  assert.equal(expiredPrep.status, 'rejected');
  assert.match(expiredPrep.reason ?? '', /expired/i);

  // Cancelled draft check
  const staged3 = guard.stageWorkOrder({
    callId: 'call-stage-3',
    faultCode: 'ERR-88',
    partSku: 'SKU-OIL-88',
    qty: 1,
  }, t0);
  assert.ok(staged3.draft);
  assert.equal(guard.cancelDraft(staged3.draft.draftId), true);
  const cancelledPrep = guard.prepareCommit(staged3.draft.draftId, 'call-commit-can', t0 + 5_000);
  assert.equal(cancelledPrep.status, 'rejected');
  assert.match(cancelledPrep.reason ?? '', /cancelled/i);
});

test('CmmsDraftGuard: out-of-stock SKU-BRG-08 switches to Urgent Reorder Request (never negative stock)', () => {
  const guard = new CmmsDraftGuard();
  const staged = guard.stageWorkOrder({
    callId: 'call-oos',
    faultCode: 'VFD-12',
    partSku: 'SKU-BRG-08',
    qty: 1,
    priority: 'Critical',
    sourceDocId: 'OEM-CNV-LB-074',
    sourcePageRef: 'SOP-EL-12 p.74',
  });
  assert.equal(staged.ok, true);
  assert.ok(staged.draft);
  assert.equal(staged.draft.availableStock, 0);
  assert.equal(staged.draft.orderType, 'reorder_request');
  assert.match(staged.draft.shortfallReason ?? '', /STOCK SHORTFALL/i);
});

test('LiveSessionLifecycle: tracks resumption handle, goAway rollover, fallback context, and timeouts', () => {
  const t0 = 1_700_000_000_000;
  const mgr = new LiveSessionLifecycle('sess-101', 'hi-IN', t0);
  mgr.updateResumptionHandle('handle-abc-123');
  assert.equal(mgr.getState().resumptionHandle, 'handle-abc-123');

  mgr.recordGoAway();
  mgr.recordReconnection(true);
  assert.equal(mgr.getState().goAwayCount, 1);
  assert.equal(mgr.getState().resumptionCount, 1);

  mgr.recordCitations([
    {
      docId: 'OEM-HYD-P3-112',
      title: 'Hydraulic Press 3 Manual',
      sourceType: 'oem_manual',
      pageRef: 'p.112',
      machineName: 'Hydraulic Press 3',
      faultCodes: ['E-47'],
      score: 0.95,
      matchType: 'exact_code',
      excerpt: 'Seal drop',
      lotoSteps: ['Bleed V-14'],
      partSkus: ['SKU-HYD-47'],
    },
  ]);

  const summary = mgr.buildFallbackRecoveryPrompt();
  assert.match(summary, /Hydraulic Press 3/);
  assert.match(summary, /E-47/);
  assert.match(summary, /OEM-HYD-P3-112/);

  assert.equal(mgr.checkTimeout(t0 + 60_000).expired, false);
  assert.equal(mgr.checkTimeout(t0 + IDLE_TIMEOUT_MS + 1).expired, true);

  mgr.touch(t0 + MAX_SESSION_MS);
  assert.equal(mgr.checkTimeout(t0 + MAX_SESSION_MS + 1).expired, true);
});

test('cosineSimilarity handles identical, orthogonal, and zero vectors', () => {
  assert.equal(cosineSimilarity([1, 0], [1, 0]), 1);
  assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);
  assert.equal(cosineSimilarity([0, 0], [1, 1]), 0);
});

test('genaiClient: detects Vertex/Agent Platform disabled API errors and deduplicates live models', () => {
  assert.equal(
    isVertexApiDisabledOrAuthError(
      new Error(
        'Live connection closed before setup completed (code 1008): Agent Platform API has not been used in project supple-cubist-509809-h4 before or it is disabled.'
      )
    ),
    true
  );
  assert.equal(isVertexApiDisabledOrAuthError(new Error('Network timeout')), false);
  assert.deepEqual(getLiveModelCandidates('gemini-3.8-live'), ['gemini-3.8-live']);
  assert.deepEqual(getLiveModelCandidates('gemini-3.8-live-extended-thinking'), [
    'gemini-3.8-live-extended-thinking',
    'gemini-3.8-live',
  ]);
});

const SAMPLE_DRAFT: WorkOrderDraft = {
  draftId: 'DRF-9001AB',
  callId: 'call-9001',
  orderType: 'maintenance',
  machineId: 'hydraulic-press-3',
  machineName: 'Hydraulic Press 3',
  faultCode: 'E-47',
  partSku: 'SKU-HYD-47',
  partName: 'Main Ram Seal Kit',
  binLocation: 'Bin B-12',
  qty: 1,
  availableStock: 4,
  priority: 'Critical',
  status: 'pending_confirmation',
  sourceDocId: 'OEM-HYD-P3-112',
  sourcePageRef: 'p.112',
  notes: 'Ram pressure drop during dwell stroke',
  expiresAtMs: 1_700_000_120_000,
};

test('LiveCmmsConnector: blocks private/loopback/metadata SSRF hosts and enforces host allowlist', () => {
  assert.equal(isBlockedInternalHost('127.0.0.1'), true);
  assert.equal(isBlockedInternalHost('169.254.169.254'), true);
  assert.equal(isBlockedInternalHost('metadata.google.internal'), true);
  assert.equal(isBlockedInternalHost('10.20.30.40'), true);
  assert.equal(isBlockedInternalHost('192.168.1.50'), true);
  assert.equal(isBlockedInternalHost('cmms.plant-erp.example.com'), false);

  const blocked = validateCmmsBaseUrl('http://169.254.169.254/latest/meta-data');
  assert.equal(blocked.ok, false);

  const notAllowlisted = validateCmmsBaseUrl('https://evil.example.net', ['cmms.plant.example.com']);
  assert.equal(notAllowlisted.ok, false);

  const allowed = validateCmmsBaseUrl('https://cmms.plant.example.com', ['cmms.plant.example.com']);
  assert.equal(allowed.ok, true);
});

test('LiveCmmsConnector: maps SAP PM, Maximo, MaintainX, and Generic REST payloads accurately', () => {
  const sap = buildProviderWorkOrderPayload('sap_pm', SAMPLE_DRAFT, 'WO-2301');
  assert.equal(sap.path, '/api/v1/maintenance-orders');
  assert.equal(sap.body.OrderNumber, 'WO-2301');
  assert.equal(sap.body.MaterialNumber, 'SKU-HYD-47');
  assert.equal(sap.body.Priority, '1');

  const maximo = buildProviderWorkOrderPayload('maximo', SAMPLE_DRAFT, 'WO-2301');
  assert.equal(maximo.path, '/oslc/os/mxwo');
  assert.equal(maximo.body.wonum, 'WO-2301');
  assert.equal(maximo.body.itemnum, 'SKU-HYD-47');

  const maintainx = buildProviderWorkOrderPayload('maintainx', SAMPLE_DRAFT, 'WO-2301');
  assert.equal(maintainx.path, '/v1/workorders');
  assert.equal(maintainx.body.idempotencyKey, 'DRF-9001AB');

  const generic = buildProviderWorkOrderPayload('generic_rest', SAMPLE_DRAFT, 'WO-2301');
  assert.equal(generic.path, '/v1/work-orders');
  assert.equal(generic.body.draftId, 'DRF-9001AB');
});

test('LiveCmmsConnector: forwards Idempotency-Key & Bearer auth and retries transient HTTP 503', async () => {
  let attempts = 0;
  let capturedHeaders: Record<string, string> = {};
  const mockFetch: typeof fetch = async (_input, init) => {
    attempts += 1;
    capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
    if (attempts === 1) {
      return new Response('Service Unavailable', { status: 503 });
    }
    return new Response(JSON.stringify({ id: 'SAP-WO-88412' }), {
      status: 201,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const connector = new LiveCmmsConnector(
    {
      provider: 'sap_pm',
      baseUrl: 'https://sap-gateway.plant.example.com',
      apiToken: 'test-token-value',
      authHeader: 'Authorization',
      allowedHosts: ['sap-gateway.plant.example.com'],
      timeoutMs: 3000,
    },
    mockFetch
  );

  const res = await connector.pushWorkOrder(SAMPLE_DRAFT, 'WO-2301');
  assert.equal(attempts, 2);
  assert.equal(res.synced, true);
  assert.equal(res.externalOrderId, 'SAP-WO-88412');
  assert.equal(capturedHeaders['Idempotency-Key'], 'DRF-9001AB');
  assert.equal(capturedHeaders['Authorization'], 'Bearer test-token-value');
});

test('audioNoiseTools: WAV encode/parse roundtrip, 24kHz->16kHz resample, and exact +6 dB / 0 dB SNR mixing', () => {
  // Create a 1-second 440 Hz sine wave at 24 kHz
  const sr24 = 24000;
  const sine24 = new Float32Array(sr24);
  for (let i = 0; i < sr24; i++) {
    sine24[i] = Math.sin((2 * Math.PI * 440 * i) / sr24) * 0.4;
  }

  const wav24 = encodeMonoWav16Bit(sine24, sr24);
  const decoded = parseWavBuffer(wav24);
  assert.equal(decoded.sampleRate, 24000);
  assert.equal(decoded.samples.length, sr24);

  const speech16k = resampleMonoLinear(decoded.samples, 24000, 16000);
  assert.equal(speech16k.length, 16000);

  const noiseBed = generate85DbMachineNoiseBed(2, 16000, 85001);
  assert.equal(noiseBed.length, 32000);
  const bedRms = computeRms(noiseBed);
  assert.ok(bedRms > 0.17 && bedRms < 0.23, `Expected calibrated ~0.20 RMS noise bed, got ${bedRms}`);

  const snr6 = mixSpeechWithMachineNoise(speech16k, noiseBed, 6);
  assert.ok(Math.abs(snr6.actualSnrDb - 6) < 0.05, `Expected ~6 dB SNR, got ${snr6.actualSnrDb}`);

  const snr0 = mixSpeechWithMachineNoise(speech16k, noiseBed, 0);
  assert.ok(Math.abs(snr0.actualSnrDb - 0) < 0.05, `Expected ~0 dB SNR, got ${snr0.actualSnrDb}`);
});

test('extractFaultCodesFromQuery: extracts spaced ASR codes (ERR 88, SKU BRG 08, ALM 304) without false matches on Tamil/English words', () => {
  assert.deepEqual(
    extractFaultCodesFromQuery(
      'Air compressor 1 var ERR 88 high discharge temperature alarm aahe. Enna English?'
    ),
    ['ERR88']
  );
  assert.deepEqual(
    extractFaultCodesFromQuery('Conveyor Line B VFD 12 SKU BRG 08 stock check'),
    ['VFD12', 'SKUBRG08']
  );
  assert.deepEqual(extractFaultCodesFromQuery('Enna spare parts venum?'), []);
});


