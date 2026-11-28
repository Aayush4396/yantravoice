import type { FaultComplexityKey, RoiInputs, RoiPreset, RoiResult } from './types.ts';

/**
 * Variable fault-finding complexity presets.
 * Diagnosis duration varies substantially by fault type — never a fixed 30-minute constant.
 */
export const ROI_PRESETS: Record<FaultComplexityKey, RoiPreset> = {
  routine_alarm: {
    key: 'routine_alarm',
    label: 'Routine Alarm',
    description: 'Single-code fault with standard part lookup & bin check (e.g., strainer/filter alarm)',
    baselineMinMinutes: 5,
    baselineMaxMinutes: 12,
    assistedMinMinutes: 2,
    assistedMaxMinutes: 4,
    avgVoiceMinutesPerFault: 2.5,
  },
  mechanical_fault: {
    key: 'mechanical_fault',
    label: 'Mechanical Fault',
    description: 'Multi-source manual + past ticket lookup with LOTO check & CMMS staging (e.g., E-47 seal drop)',
    baselineMinMinutes: 15,
    baselineMaxMinutes: 35,
    assistedMinMinutes: 4,
    assistedMaxMinutes: 8,
    avgVoiceMinutesPerFault: 4.0,
  },
  complex_intermittent: {
    key: 'complex_intermittent',
    label: 'Complex Intermittent',
    description: 'Cross-shift handover history, OEM schematics, and multi-subsystem troubleshooting',
    baselineMinMinutes: 45,
    baselineMaxMinutes: 120,
    assistedMinMinutes: 15,
    assistedMaxMinutes: 35,
    avgVoiceMinutesPerFault: 7.5,
  },
};

export const DEFAULT_ROI_INPUTS: RoiInputs = {
  preset: 'mechanical_fault',
  baselineMinMinutes: 15,
  baselineMaxMinutes: 35,
  assistedMinMinutes: 4,
  assistedMaxMinutes: 8,
  faultsPerMonth: 60,
  downtimeCostPerHourInr: 45000,
  avgVoiceMinutesPerFault: 4.0,
  // Live API native-audio reference token rates (~25 tok/s audio)
  audioInUsdPer1M: 3.0,
  audioOutUsdPer1M: 12.0,
  textOutUsdPer1M: 4.5,
  usdToInr: 86,
  monthlyPlatformFixedInr: 12000,
};

export const LIVE_AUDIO_TOKENS_PER_SECOND = 25;

/**
 * Estimates Live API token cost in USD from observed session input/output tokens.
 * Splits audio vs text tokens conservatively using Live API reference rates.
 */
export function estimateLiveSessionCostUsd(
  inputTokens: number,
  outputTokens: number,
  rates = {
    audioInUsdPer1M: DEFAULT_ROI_INPUTS.audioInUsdPer1M,
    audioOutUsdPer1M: DEFAULT_ROI_INPUTS.audioOutUsdPer1M,
  }
): number {
  const safeIn = Math.max(0, inputTokens);
  const safeOut = Math.max(0, outputTokens);
  const cost =
    (safeIn / 1_000_000) * rates.audioInUsdPer1M +
    (safeOut / 1_000_000) * rates.audioOutUsdPer1M;
  return Number(cost.toFixed(6));
}

/**
 * Computes conservative min/max downtime recovery, Live API audio token cost,
 * and monthly break-even volume using fully editable plant assumptions.
 */
export function calculatePlantRoi(inputs: RoiInputs): RoiResult {
  const baseMin = Math.max(0, Math.min(inputs.baselineMinMinutes, inputs.baselineMaxMinutes));
  const baseMax = Math.max(baseMin, inputs.baselineMaxMinutes);
  const asstMin = Math.max(0, Math.min(inputs.assistedMinMinutes, inputs.assistedMaxMinutes));
  const asstMax = Math.max(asstMin, inputs.assistedMaxMinutes);

  const savedMinutesMin = Math.max(0, baseMin - asstMax);
  const savedMinutesMax = Math.max(savedMinutesMin, baseMax - asstMin);
  const savedMinutesMid = (savedMinutesMin + savedMinutesMax) / 2;

  const faults = Math.max(0, inputs.faultsPerMonth);
  const hourlyCost = Math.max(0, inputs.downtimeCostPerHourInr);

  const monthlySavedHoursMin = (savedMinutesMin * faults) / 60;
  const monthlySavedHoursMax = (savedMinutesMax * faults) / 60;

  const monthlyDowntimeValueMinInr = monthlySavedHoursMin * hourlyCost;
  const monthlyDowntimeValueMaxInr = monthlySavedHoursMax * hourlyCost;
  const monthlyDowntimeValueMidInr = (monthlyDowntimeValueMinInr + monthlyDowntimeValueMaxInr) / 2;

  // Voice turn split: ~55% technician audio in + system/tool context, ~45% spoken audio out + tool text tokens
  const totalSeconds = Math.max(0, inputs.avgVoiceMinutesPerFault) * 60;
  const audioInTokens = totalSeconds * 0.55 * LIVE_AUDIO_TOKENS_PER_SECOND;
  const audioOutTokens = totalSeconds * 0.45 * LIVE_AUDIO_TOKENS_PER_SECOND;
  const textToolTokens = 1400; // Tool arguments, RAG excerpts, transcriptions

  const voiceCostPerFaultUsd =
    (audioInTokens / 1_000_000) * Math.max(0, inputs.audioInUsdPer1M) +
    (audioOutTokens / 1_000_000) * Math.max(0, inputs.audioOutUsdPer1M) +
    (textToolTokens / 1_000_000) * Math.max(0, inputs.textOutUsdPer1M);

  const usdToInr = Math.max(1, inputs.usdToInr);
  const voiceCostPerFaultInr = voiceCostPerFaultUsd * usdToInr;
  const monthlyAiCostInr = voiceCostPerFaultInr * faults;
  const monthlyTotalCostInr = monthlyAiCostInr + Math.max(0, inputs.monthlyPlatformFixedInr);

  const netMonthlyBenefitMidInr = monthlyDowntimeValueMidInr - monthlyTotalCostInr;
  const valuePerFaultMidInr = (savedMinutesMid / 60) * hourlyCost;
  const netContributionPerFaultInr = valuePerFaultMidInr - voiceCostPerFaultInr;

  const breakEvenFaultsPerMonth =
    netContributionPerFaultInr > 0
      ? Math.ceil(Math.max(0, inputs.monthlyPlatformFixedInr) / netContributionPerFaultInr)
      : Infinity;

  return {
    savedMinutesMin: Number(savedMinutesMin.toFixed(1)),
    savedMinutesMax: Number(savedMinutesMax.toFixed(1)),
    savedMinutesMid: Number(savedMinutesMid.toFixed(1)),
    monthlySavedHoursMin: Number(monthlySavedHoursMin.toFixed(1)),
    monthlySavedHoursMax: Number(monthlySavedHoursMax.toFixed(1)),
    monthlyDowntimeValueMinInr: Math.round(monthlyDowntimeValueMinInr),
    monthlyDowntimeValueMaxInr: Math.round(monthlyDowntimeValueMaxInr),
    voiceCostPerFaultUsd: Number(voiceCostPerFaultUsd.toFixed(4)),
    voiceCostPerFaultInr: Number(voiceCostPerFaultInr.toFixed(2)),
    monthlyAiCostInr: Math.round(monthlyAiCostInr),
    monthlyTotalCostInr: Math.round(monthlyTotalCostInr),
    netMonthlyBenefitMidInr: Math.round(netMonthlyBenefitMidInr),
    breakEvenFaultsPerMonth,
  };
}
