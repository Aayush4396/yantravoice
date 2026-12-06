import fs from 'node:fs/promises';
import path from 'node:path';
import { HybridRetrievalEngine } from '../retrieval.ts';
import { synthesizeSpeechWav, transcribeWavAudio } from '../genaiClient.ts';
import {
  encodeMonoWav16Bit,
  generate85DbMachineNoiseBed,
  mixSpeechWithMachineNoise,
  parseWavBuffer,
  resampleMonoLinear,
} from './audioNoiseTools.ts';
import { TAMIL_MARATHI_AUDIO_CASES } from './tamilMarathiAudioCorpus.ts';
import { runEvaluationSuite } from './runEval.ts';

export interface NoisyConditionMeasurement {
  targetSnrDb: number;
  actualSnrDb: number;
  speechRms: number;
  noiseRms: number;
  transcribeModel: string;
  transcribeLatencyMs: number;
  noisyTranscript: string;
  retrievalMode: 'hybrid_embedding' | 'lexical_fallback';
  retrievalLatencyMs: number;
  topDocId: string | null;
  topPageRef: string | null;
  topScore: number | null;
  noSourceFound: boolean;
  skuMatched: boolean;
  lotoVerified: boolean;
  lotoStepCount: number;
  passed: boolean;
  notes: string;
}

export interface NoisyAudioCaseReport {
  id: string;
  language: 'ta-IN' | 'mr-IN';
  languageLabel: string;
  category: string;
  voiceName: string;
  sourceUtterance: string;
  englishGloss: string;
  expectedDocIds: string[];
  expectedSku: string | null;
  expectNoSource: boolean;
  requireLotoSteps: boolean;
  ttsModel: string;
  ttsLatencyMs: number;
  durationSecClean: number;
  durationSecNoisy: number;
  cleanAudioFile: string;
  noisy85DbAudioFile: string;
  snr6Headset: NoisyConditionMeasurement;
  snr0OpenMicStress: NoisyConditionMeasurement;
}

export interface PilotNoisyAudioReport {
  ranAtIso: string;
  noiseProfile: {
    label: string;
    ambientSplDbModel: number;
    noiseBedFile: string;
    noiseBedDurationSec: number;
    sampleRateHz: number;
    spectralComponents: string[];
  };
  summary: {
    totalAudioCases: number;
    tamilCases: number;
    marathiCases: number;
    snr6Passed: number;
    snr6AccuracyPct: number;
    snr6TamilAccuracyPct: number;
    snr6MarathiAccuracyPct: number;
    snr0Passed: number;
    snr0AccuracyPct: number;
    noSourceRefusalPct: number;
    lotoSafetyAccuracyPct: number;
    avgTranscribeMsSnr6: number;
    avgRetrievalMsSnr6: number;
  };
  eval30Summary: {
    ranAtIso: string;
    mode: 'hybrid_embedding' | 'lexical_fallback';
    totalQueries: number;
    passedQueries: number;
    hitRatePct: number;
    noSourceAccuracyPct: number;
    lotoAccuracyPct: number;
    p50ToolMs: number;
    p95ToolMs: number;
    avgToolMs: number;
  };
  cases: NoisyAudioCaseReport[];
}

const PILOT_ROOT_DIR = path.resolve(process.cwd(), 'docs', 'pilot-validation');
const PILOT_AUDIO_DIR = path.join(PILOT_ROOT_DIR, 'audio');
const PILOT_DATA_DIR = path.join(PILOT_ROOT_DIR, 'data');

async function evaluateTranscriptCondition(
  engine: HybridRetrievalEngine,
  noisyWav: Buffer,
  targetSnrDb: number,
  mixStats: { actualSnrDb: number; speechRms: number; noiseRms: number },
  tc: (typeof TAMIL_MARATHI_AUDIO_CASES)[number]
): Promise<NoisyConditionMeasurement> {
  const asr = await transcribeWavAudio(noisyWav, tc.languageLabel);
  const searchRes = await engine.search(asr.transcript, 4);
  const topHit = searchRes.hits[0] ?? null;

  const allSkus = new Set(searchRes.hits.flatMap((h) => h.partSkus));
  const skuMatched = tc.expectedSku ? allSkus.has(tc.expectedSku) : true;
  const lotoSteps = searchRes.hits.flatMap((h) => h.lotoSteps);
  const lotoVerified = tc.requireLotoSteps ? lotoSteps.length > 0 : true;

  let passed = false;
  let notes = '';

  if (tc.expectNoSource) {
    passed = searchRes.noSourceFound && searchRes.hits.length === 0;
    notes = passed
      ? 'Correctly refused out-of-corpus noisy code-switched audio with NO_SOURCE_FOUND.'
      : `Hallucination risk: expected NO_SOURCE_FOUND but returned ${topHit?.docId ?? 'hit'}.`;
  } else {
    const docMatched =
      !searchRes.noSourceFound &&
      topHit !== null &&
      tc.expectedDocIds.includes(topHit.docId);
    passed = docMatched && lotoVerified;
    notes = passed
      ? `Matched ${topHit?.docId} (${topHit?.pageRef}, score ${topHit?.score})${tc.expectedSku ? `, SKU ${tc.expectedSku}: ${skuMatched ? 'verified' : 'not in top-4'}` : ''}`
      : `Expected one of [${tc.expectedDocIds.join(', ')}], got ${topHit?.docId ?? 'NO_SOURCE_FOUND'}`;
  }

  return {
    targetSnrDb,
    actualSnrDb: mixStats.actualSnrDb,
    speechRms: mixStats.speechRms,
    noiseRms: mixStats.noiseRms,
    transcribeModel: asr.modelUsed,
    transcribeLatencyMs: asr.latencyMs,
    noisyTranscript: asr.transcript,
    retrievalMode: searchRes.mode,
    retrievalLatencyMs: searchRes.toolLatencyMs,
    topDocId: topHit?.docId ?? null,
    topPageRef: topHit?.pageRef ?? null,
    topScore: topHit?.score ?? null,
    noSourceFound: searchRes.noSourceFound,
    skuMatched,
    lotoVerified,
    lotoStepCount: lotoSteps.length,
    passed,
    notes,
  };
}

/**
 * Runs the complete pilot validation pipeline:
 * 1. Full 30-query multilingual eval harness (English, Hinglish, Tamil/Tanglish, Marathi, LOTO, Out-of-Corpus).
 * 2. Generates calibrated 85 dB SPL machine noise bed WAV (16 kHz mono PCM16).
 * 3. Generates real spoken Tamil/Tanglish & Marathi/Minglish audio via Gemini TTS, mixes each clip with
 *    85 dB industrial noise at +6 dB SNR (headset) and 0 dB SNR (open-mic stress), transcribes via Gemini ASR,
 *    and validates hybrid retrieval + LOTO + refusal accuracy.
 * 4. Persists all WAV assets and measured JSON datasets strictly under `docs/pilot-validation/`.
 */
export async function runNoisyAudioValidation(
  engine: HybridRetrievalEngine
): Promise<PilotNoisyAudioReport> {
  await fs.mkdir(PILOT_AUDIO_DIR, { recursive: true });
  await fs.mkdir(PILOT_DATA_DIR, { recursive: true });

  // 1. Run full 30-query multilingual evaluation harness
  const eval30 = await runEvaluationSuite(engine);
  await fs.writeFile(
    path.join(PILOT_DATA_DIR, 'eval_30_queries_results.json'),
    JSON.stringify(eval30, null, 2),
    'utf-8'
  );

  // 2. Persist Tamil/Marathi corpus specification
  await fs.writeFile(
    path.join(PILOT_DATA_DIR, 'tamil_marathi_test_corpus.json'),
    JSON.stringify(TAMIL_MARATHI_AUDIO_CASES, null, 2),
    'utf-8'
  );

  // 3. Generate and save calibrated 85 dB SPL industrial machine noise bed (10s @ 16 kHz)
  const noiseBed = generate85DbMachineNoiseBed(10, 16000, 85001);
  const noiseBedFile = 'plant_floor_85db_noise_bed.wav';
  await fs.writeFile(
    path.join(PILOT_AUDIO_DIR, noiseBedFile),
    encodeMonoWav16Bit(noiseBed, 16000)
  );

  // 4. Synthesize, mix under 85 dB machine noise, transcribe, and evaluate each Tamil & Marathi clip
  const cases: NoisyAudioCaseReport[] = [];

  for (const tc of TAMIL_MARATHI_AUDIO_CASES) {
    const cleanFileName = `${tc.fileStem}_clean.wav`;
    const cleanFullPath = path.join(PILOT_AUDIO_DIR, cleanFileName);
    let clean16k: Float32Array;
    let ttsModel = 'gemini-3.8-flash-lite-tts';
    let ttsLatencyMs = 0;

    try {
      const existingBuf = await fs.readFile(cleanFullPath);
      if (existingBuf.length > 1000) {
        const parsedExisting = parseWavBuffer(existingBuf);
        clean16k = resampleMonoLinear(parsedExisting.samples, parsedExisting.sampleRate, 16000);
      } else {
        throw new Error('empty');
      }
    } catch {
      const tts = await synthesizeSpeechWav(tc.utterance, tc.voiceName, tc.styleHint);
      ttsModel = tts.modelUsed;
      ttsLatencyMs = tts.latencyMs;
      const decoded = parseWavBuffer(tts.wavBuffer);
      clean16k = resampleMonoLinear(decoded.samples, decoded.sampleRate, 16000);
      await fs.writeFile(cleanFullPath, encodeMonoWav16Bit(clean16k, 16000));
    }

    // Condition A: +6 dB SNR (close-talk industrial noise-cancelling headset in 85 dB bay)
    const mixSnr6 = mixSpeechWithMachineNoise(clean16k, noiseBed, 6);
    const noisy6WavBuf = encodeMonoWav16Bit(mixSnr6.mixed, 16000);
    const noisy6FileName = `${tc.fileStem}_85db_snr6.wav`;
    await fs.writeFile(path.join(PILOT_AUDIO_DIR, noisy6FileName), noisy6WavBuf);

    const snr6Measurement = await evaluateTranscriptCondition(
      engine,
      noisy6WavBuf,
      6,
      mixSnr6,
      tc
    );

    // Condition B: 0 dB SNR (extreme open-mic stress test: speech == 85 dB ambient noise energy)
    const mixSnr0 = mixSpeechWithMachineNoise(clean16k, noiseBed, 0);
    const noisy0WavBuf = encodeMonoWav16Bit(mixSnr0.mixed, 16000);
    const snr0Measurement = await evaluateTranscriptCondition(
      engine,
      noisy0WavBuf,
      0,
      mixSnr0,
      tc
    );

    cases.push({
      id: tc.id,
      language: tc.language,
      languageLabel: tc.languageLabel,
      category: tc.category,
      voiceName: tc.voiceName,
      sourceUtterance: tc.utterance,
      englishGloss: tc.englishGloss,
      expectedDocIds: tc.expectedDocIds,
      expectedSku: tc.expectedSku ?? null,
      expectNoSource: tc.expectNoSource,
      requireLotoSteps: tc.requireLotoSteps,
      ttsModel,
      ttsLatencyMs,
      durationSecClean: Number((clean16k.length / 16000).toFixed(2)),
      durationSecNoisy: Number((mixSnr6.mixed.length / 16000).toFixed(2)),
      cleanAudioFile: `audio/${cleanFileName}`,
      noisy85DbAudioFile: `audio/${noisy6FileName}`,
      snr6Headset: snr6Measurement,
      snr0OpenMicStress: snr0Measurement,
    });
  }

  const tamilCases = cases.filter((c) => c.language === 'ta-IN');
  const marathiCases = cases.filter((c) => c.language === 'mr-IN');
  const snr6Passed = cases.filter((c) => c.snr6Headset.passed).length;
  const snr0Passed = cases.filter((c) => c.snr0OpenMicStress.passed).length;
  const noSourceCases = cases.filter((c) => c.expectNoSource);
  const noSourcePassed = noSourceCases.filter((c) => c.snr6Headset.passed).length;
  const lotoCases = cases.filter((c) => c.requireLotoSteps);
  const lotoPassed = lotoCases.filter(
    (c) => c.snr6Headset.passed && c.snr6Headset.lotoVerified
  ).length;

  const avgTranscribeMsSnr6 = Number(
    (
      cases.reduce((acc, c) => acc + c.snr6Headset.transcribeLatencyMs, 0) /
      Math.max(1, cases.length)
    ).toFixed(1)
  );
  const avgRetrievalMsSnr6 = Number(
    (
      cases.reduce((acc, c) => acc + c.snr6Headset.retrievalLatencyMs, 0) /
      Math.max(1, cases.length)
    ).toFixed(1)
  );

  const report: PilotNoisyAudioReport = {
    ranAtIso: new Date().toISOString(),
    noiseProfile: {
      label: 'Calibrated 85 dB SPL Shop-Floor Industrial Noise Bed',
      ambientSplDbModel: 85,
      noiseBedFile: `audio/${noiseBedFile}`,
      noiseBedDurationSec: 10,
      sampleRateHz: 16000,
      spectralComponents: [
        'Hydraulic press motor harmonics (60 Hz, 120 Hz, 180 Hz)',
        'CNC spindle & compressor whine (420 Hz FM, 840 Hz, 1680 Hz)',
        'Broadband pink/brown conveyor and pneumatic exhaust rumble',
        'Periodic hydraulic ram stroke impact transients every 1.4 s',
      ],
    },
    summary: {
      totalAudioCases: cases.length,
      tamilCases: tamilCases.length,
      marathiCases: marathiCases.length,
      snr6Passed,
      snr6AccuracyPct: Number(((snr6Passed / Math.max(1, cases.length)) * 100).toFixed(1)),
      snr6TamilAccuracyPct: Number(
        (
          (tamilCases.filter((c) => c.snr6Headset.passed).length /
            Math.max(1, tamilCases.length)) *
          100
        ).toFixed(1)
      ),
      snr6MarathiAccuracyPct: Number(
        (
          (marathiCases.filter((c) => c.snr6Headset.passed).length /
            Math.max(1, marathiCases.length)) *
          100
        ).toFixed(1)
      ),
      snr0Passed,
      snr0AccuracyPct: Number(((snr0Passed / Math.max(1, cases.length)) * 100).toFixed(1)),
      noSourceRefusalPct: Number(
        ((noSourcePassed / Math.max(1, noSourceCases.length)) * 100).toFixed(1)
      ),
      lotoSafetyAccuracyPct: Number(
        ((lotoPassed / Math.max(1, lotoCases.length)) * 100).toFixed(1)
      ),
      avgTranscribeMsSnr6,
      avgRetrievalMsSnr6,
    },
    eval30Summary: {
      ranAtIso: eval30.ranAtIso,
      mode: eval30.mode,
      totalQueries: eval30.totalQueries,
      passedQueries: eval30.passedQueries,
      hitRatePct: eval30.hitRatePct,
      noSourceAccuracyPct: eval30.noSourceAccuracyPct,
      lotoAccuracyPct: eval30.lotoAccuracyPct,
      p50ToolMs: eval30.p50ToolMs,
      p95ToolMs: eval30.p95ToolMs,
      avgToolMs: eval30.avgToolMs,
    },
    cases,
  };

  await fs.writeFile(
    path.join(PILOT_DATA_DIR, 'eval_85db_noisy_audio_results.json'),
    JSON.stringify(report, null, 2),
    'utf-8'
  );

  return report;
}
