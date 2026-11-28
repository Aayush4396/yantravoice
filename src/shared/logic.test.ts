import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSafeInteractionPayload,
  buildSafeInventoryPayload,
  buildSafeWorkOrderPayload,
  computeInventoryStatus,
  stripUndefined,
} from './sanitize.ts';
import {
  calculatePlantRoi,
  DEFAULT_ROI_INPUTS,
  estimateLiveSessionCostUsd,
  ROI_PRESETS,
} from './roi.ts';
import { downsampleTo16k } from '../utils/audioEngine.ts';

test('stripUndefined recursively removes undefined keys while preserving sentinels and primitives', () => {
  class FakeSentinel {
    readonly _methodName = 'serverTimestamp';
  }
  const sentinel = new FakeSentinel();
  const cleaned = stripUndefined({
    a: 1,
    b: undefined,
    nested: { ok: 'yes', drop: undefined },
    arr: [1, undefined, 2],
    ts: sentinel,
  });

  assert.equal('b' in cleaned, false);
  assert.equal('drop' in cleaned.nested, false);
  assert.deepEqual(cleaned.arr, [1, 2]);
  assert.equal(cleaned.ts, sentinel);
});

test('buildSafeWorkOrderPayload enforces blueprint patterns, maxLength bounds, and zero undefined keys', () => {
  const ts = { _ts: true };
  const wo = buildSafeWorkOrderPayload(
    'user_123',
    {
      orderNumber: '9988', // missing WO- prefix should be auto-prefixed
      draftId: 'DRF-AA11',
      machineId: 'hydraulic press 3!',
      machineName: 'Hydraulic Press 3',
      faultCode: 'e-47',
      partSku: 'sku-hyd-47',
      partName: 'Main Ram Seal Kit',
      binLocation: 'bin-b14',
      qty: 999, // clamped to 100
      priority: 'Critical',
      status: 'Open',
      orderType: 'maintenance',
      sourceDocId: 'OEM-HYD-P3-112',
      sourcePageRef: 'p.112',
      notes: 'X'.repeat(800), // truncated to 500
    },
    ts,
    ts
  );

  assert.equal(wo.orderNumber, 'WO-9988');
  assert.equal(wo.faultCode, 'E-47');
  assert.equal(wo.partSku, 'SKU-HYD-47');
  assert.equal(wo.qty, 100);
  assert.equal(wo.notes.length, 500);
  assert.match(wo.machineId, /^[a-zA-Z0-9_-]+$/);
});

test('buildSafeInventoryPayload computes status accurately from stock and reorder level', () => {
  assert.equal(computeInventoryStatus(0, 2), 'out_of_stock');
  assert.equal(computeInventoryStatus(2, 2), 'low_stock');
  assert.equal(computeInventoryStatus(5, 2), 'in_stock');

  const inv = buildSafeInventoryPayload(
    'uid-1',
    {
      sku: 'SKU-BRG-08',
      name: 'Drive Bearing',
      machineId: 'conveyor-line-b',
      machineName: 'Conveyor Line B',
      binLocation: 'BIN-D04',
      quantity: -5, // clamped to 0
      reorderLevel: 2,
      unitCostInr: 8900,
    },
    't1',
    't1'
  );
  assert.equal(inv.quantity, 0);
  assert.equal(inv.status, 'out_of_stock');
});

test('buildSafeInteractionPayload bounds citations list to max 8 strings <= 200 chars', () => {
  const payload = buildSafeInteractionPayload(
    'uid-1',
    {
      sessionId: 'sess-01',
      languageCode: 'hi-IN',
      machineId: 'hydraulic-press-3',
      faultCode: 'E-47',
      transcriptSummary: 'A'.repeat(2500),
      assistantSummary: 'B'.repeat(2500),
      ttfaMs: 650,
      toolLatencyMs: 240,
      bargeInMs: 120,
      inputTokens: 1200,
      outputTokens: 900,
      estimatedCostUsd: 0.015,
      outcome: 'work_order_created',
      citations: Array.from({ length: 12 }, (_, i) => `DOC-${i}-${'Z'.repeat(250)}`),
    },
    't1',
    't1'
  );
  assert.equal(payload.transcriptSummary.length, 2000);
  assert.equal(payload.citations.length, 8);
  assert.equal(payload.citations[0].length, 200);
});

test('calculatePlantRoi produces variable min/max savings and realistic Live API audio cost', () => {
  const routine = calculatePlantRoi({
    ...DEFAULT_ROI_INPUTS,
    preset: 'routine_alarm',
    baselineMinMinutes: ROI_PRESETS.routine_alarm.baselineMinMinutes,
    baselineMaxMinutes: ROI_PRESETS.routine_alarm.baselineMaxMinutes,
    assistedMinMinutes: ROI_PRESETS.routine_alarm.assistedMinMinutes,
    assistedMaxMinutes: ROI_PRESETS.routine_alarm.assistedMaxMinutes,
    avgVoiceMinutesPerFault: ROI_PRESETS.routine_alarm.avgVoiceMinutesPerFault,
  });

  const complex = calculatePlantRoi({
    ...DEFAULT_ROI_INPUTS,
    preset: 'complex_intermittent',
    baselineMinMinutes: ROI_PRESETS.complex_intermittent.baselineMinMinutes,
    baselineMaxMinutes: ROI_PRESETS.complex_intermittent.baselineMaxMinutes,
    assistedMinMinutes: ROI_PRESETS.complex_intermittent.assistedMinMinutes,
    assistedMaxMinutes: ROI_PRESETS.complex_intermittent.assistedMaxMinutes,
    avgVoiceMinutesPerFault: ROI_PRESETS.complex_intermittent.avgVoiceMinutesPerFault,
  });

  assert.ok(complex.savedMinutesMax > routine.savedMinutesMax);
  assert.ok(routine.voiceCostPerFaultUsd > 0 && routine.voiceCostPerFaultUsd < 1);
  assert.ok(complex.monthlyDowntimeValueMaxInr > complex.monthlyDowntimeValueMinInr);
  assert.ok(Number.isFinite(complex.breakEvenFaultsPerMonth));

  const liveCost = estimateLiveSessionCostUsd(10_000, 10_000);
  assert.equal(liveCost, 0.15);
});

test('downsampleTo16k preserves 16kHz input and downsamples 48kHz to 16kHz cleanly', () => {
  const same = new Float32Array([0.1, 0.2, 0.3, 0.4]);
  assert.equal(downsampleTo16k(same, 16000), same);

  const input48k = new Float32Array(4800);
  for (let i = 0; i < input48k.length; i++) {
    input48k[i] = Math.sin((2 * Math.PI * 440 * i) / 48000);
  }
  const downsampled = downsampleTo16k(input48k, 48000);
  assert.equal(downsampled.length, 1600);
  assert.ok(Math.abs(downsampled[0] - input48k[0]) < 1e-5);
});
