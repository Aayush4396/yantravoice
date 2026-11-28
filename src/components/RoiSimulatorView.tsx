import React, { useMemo, useState } from 'react';
import { Calculator, Activity } from 'lucide-react';
import {
  calculatePlantRoi,
  DEFAULT_ROI_INPUTS,
  ROI_PRESETS,
} from '../shared/roi.ts';
import type { FaultComplexityKey, InteractionLog, RoiInputs } from '../shared/types.ts';

interface RoiSimulatorViewProps {
  interactionLogs: InteractionLog[];
}

export const RoiSimulatorView: React.FC<RoiSimulatorViewProps> = ({ interactionLogs }) => {
  const [inputs, setInputs] = useState<RoiInputs>(DEFAULT_ROI_INPUTS);

  const result = useMemo(() => calculatePlantRoi(inputs), [inputs]);

  const applyPreset = (key: FaultComplexityKey) => {
    const p = ROI_PRESETS[key];
    setInputs((prev) => ({
      ...prev,
      preset: key,
      baselineMinMinutes: p.baselineMinMinutes,
      baselineMaxMinutes: p.baselineMaxMinutes,
      assistedMinMinutes: p.assistedMinMinutes,
      assistedMaxMinutes: p.assistedMaxMinutes,
      avgVoiceMinutesPerFault: p.avgVoiceMinutesPerFault,
    }));
  };

  const updateField = (field: keyof RoiInputs, raw: string) => {
    const val = Number(raw);
    if (!Number.isFinite(val)) return;
    setInputs((prev) => ({ ...prev, [field]: val }));
  };

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-[#0F172A] dark:text-[#F8FAFC]">
          Downtime ROI &amp; Live Audio Cost Model
        </h1>
        <p className="text-sm text-[#475569] dark:text-[#94A3B8] mt-1">
          Fault-finding time is never fixed — select a fault complexity band and adjust your plant’s
          downtime cost and Live API audio token assumptions.
        </p>
      </div>

      {/* Primary Calculated KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 bg-white dark:bg-[#111827] border border-[#E2E8F0] dark:border-[#1E293B] rounded-xl divide-y sm:divide-y-0 sm:divide-x divide-[#E2E8F0] dark:divide-[#1E293B]">
        <div className="p-5">
          <span className="text-xs uppercase tracking-wider text-[#64748B]">
            Monthly Time Saved
          </span>
          <p className="text-2xl font-semibold font-mono tabular-nums mt-1 text-[#0F172A] dark:text-[#F8FAFC]">
            {result.monthlySavedHoursMin}–{result.monthlySavedHoursMax} hrs
          </p>
          <span className="text-xs font-mono text-[#64748B]">
            {result.savedMinutesMin}–{result.savedMinutesMax} min/fault
          </span>
        </div>

        <div className="p-5">
          <span className="text-xs uppercase tracking-wider text-[#64748B]">
            Downtime Value / Mo
          </span>
          <p className="text-2xl font-semibold font-mono tabular-nums mt-1 text-[#059669]">
            ₹{(result.monthlyDowntimeValueMinInr / 100000).toFixed(1)}L–₹{(result.monthlyDowntimeValueMaxInr / 100000).toFixed(1)}L
          </p>
          <span className="text-xs font-mono text-[#64748B]">
            Editable ₹{inputs.downtimeCostPerHourInr.toLocaleString('en-IN')}/hr
          </span>
        </div>

        <div className="p-5">
          <span className="text-xs uppercase tracking-wider text-[#64748B]">
            Live Voice Cost / Fault
          </span>
          <p className="text-2xl font-semibold font-mono tabular-nums mt-1 text-[#1D4ED8] dark:text-[#60A5FA]">
            ₹{result.voiceCostPerFaultInr.toFixed(2)}
          </p>
          <span className="text-xs font-mono text-[#64748B]">
            ${result.voiceCostPerFaultUsd.toFixed(4)} USD (25 tok/s audio)
          </span>
        </div>

        <div className="p-5">
          <span className="text-xs uppercase tracking-wider text-[#64748B]">
            Break-Even Volume
          </span>
          <p className="text-2xl font-semibold font-mono tabular-nums mt-1 text-[#0F172A] dark:text-[#F8FAFC]">
            {Number.isFinite(result.breakEvenFaultsPerMonth)
              ? `${result.breakEvenFaultsPerMonth} ${result.breakEvenFaultsPerMonth === 1 ? 'fault/mo' : 'faults/mo'}`
              : 'N/A'}
          </p>
          <span className="text-xs font-mono text-[#64748B]">
            Total AI + Infra ₹{result.monthlyTotalCostInr.toLocaleString('en-IN')}/mo
          </span>
        </div>
      </div>

      {/* Complexity Presets + Editable Inputs */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-5 bg-white dark:bg-[#111827] border border-[#E2E8F0] dark:border-[#1E293B] rounded-xl p-6 space-y-5">
          <div className="flex items-center gap-2">
            <Calculator className="w-5 h-5 text-[#1D4ED8] dark:text-[#60A5FA]" />
            <h2 className="text-base font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
              Fault-Complexity Presets (Variable Ranges)
            </h2>
          </div>

          <div className="space-y-2.5">
            {(Object.keys(ROI_PRESETS) as FaultComplexityKey[]).map((key) => {
              const p = ROI_PRESETS[key];
              const active = inputs.preset === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => applyPreset(key)}
                  className={`w-full text-left p-4 rounded-lg border transition-colors cursor-pointer ${
                    active
                      ? 'border-[#1D4ED8] bg-[#1D4ED8]/[0.05] dark:bg-[#1D4ED8]/15'
                      : 'border-[#E2E8F0] dark:border-[#1E293B] hover:bg-[#F8FAFC] dark:hover:bg-[#1E293B]/40'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                      {p.label}
                    </span>
                    <span className="text-xs font-mono text-[#1D4ED8] dark:text-[#60A5FA]">
                      {p.baselineMinMinutes}–{p.baselineMaxMinutes}m → {p.assistedMinMinutes}–{p.assistedMaxMinutes}m
                    </span>
                  </div>
                  <p className="text-xs text-[#64748B] dark:text-[#94A3B8] mt-1 leading-relaxed">
                    {p.description}
                  </p>
                </button>
              );
            })}
          </div>
        </section>

        <section className="lg:col-span-7 bg-white dark:bg-[#111827] border border-[#E2E8F0] dark:border-[#1E293B] rounded-xl p-6 space-y-5">
          <h2 className="text-base font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
            Editable Plant &amp; Gemini Live Token Assumptions
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
            <label className="space-y-1.5">
              <span className="text-xs text-[#64748B] dark:text-[#94A3B8] block">
                Manual Diagnosis Min / Max (minutes)
              </span>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  min={1}
                  max={480}
                  value={inputs.baselineMinMinutes}
                  onChange={(e) => updateField('baselineMinMinutes', e.target.value)}
                  className="h-11 px-3 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B1120] font-mono text-sm"
                />
                <input
                  type="number"
                  min={1}
                  max={480}
                  value={inputs.baselineMaxMinutes}
                  onChange={(e) => updateField('baselineMaxMinutes', e.target.value)}
                  className="h-11 px-3 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B1120] font-mono text-sm"
                />
              </div>
            </label>

            <label className="space-y-1.5">
              <span className="text-xs text-[#64748B] dark:text-[#94A3B8] block">
                Voice-Assisted Min / Max (minutes)
              </span>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  min={1}
                  max={240}
                  value={inputs.assistedMinMinutes}
                  onChange={(e) => updateField('assistedMinMinutes', e.target.value)}
                  className="h-11 px-3 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B1120] font-mono text-sm"
                />
                <input
                  type="number"
                  min={1}
                  max={240}
                  value={inputs.assistedMaxMinutes}
                  onChange={(e) => updateField('assistedMaxMinutes', e.target.value)}
                  className="h-11 px-3 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B1120] font-mono text-sm"
                />
              </div>
            </label>

            <label className="space-y-1.5">
              <span className="text-xs text-[#64748B] dark:text-[#94A3B8] block">
                Monthly Breakdowns / Fault Calls
              </span>
              <input
                type="number"
                min={1}
                max={2000}
                value={inputs.faultsPerMonth}
                onChange={(e) => updateField('faultsPerMonth', e.target.value)}
                className="w-full h-11 px-3 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B1120] font-mono text-sm"
              />
            </label>

            <label className="space-y-1.5">
              <span className="text-xs text-[#64748B] dark:text-[#94A3B8] block">
                Line Downtime Cost (INR / hour)
              </span>
              <input
                type="number"
                min={1000}
                step={1000}
                value={inputs.downtimeCostPerHourInr}
                onChange={(e) => updateField('downtimeCostPerHourInr', e.target.value)}
                className="w-full h-11 px-3 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B1120] font-mono text-sm"
              />
            </label>

            <label className="space-y-1.5">
              <span className="text-xs text-[#64748B] dark:text-[#94A3B8] block">
                Avg Voice Session per Fault (minutes)
              </span>
              <input
                type="number"
                min={0.5}
                max={30}
                step={0.5}
                value={inputs.avgVoiceMinutesPerFault}
                onChange={(e) => updateField('avgVoiceMinutesPerFault', e.target.value)}
                className="w-full h-11 px-3 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B1120] font-mono text-sm"
              />
            </label>

            <label className="space-y-1.5">
              <span className="text-xs text-[#64748B] dark:text-[#94A3B8] block">
                Live API Audio In / Out ($ per 1M tokens)
              </span>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  min={0}
                  step={0.5}
                  value={inputs.audioInUsdPer1M}
                  onChange={(e) => updateField('audioInUsdPer1M', e.target.value)}
                  className="h-11 px-3 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B1120] font-mono text-sm"
                />
                <input
                  type="number"
                  min={0}
                  step={0.5}
                  value={inputs.audioOutUsdPer1M}
                  onChange={(e) => updateField('audioOutUsdPer1M', e.target.value)}
                  className="h-11 px-3 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B1120] font-mono text-sm"
                />
              </div>
            </label>
          </div>

          <div className="border-t border-[#E2E8F0] dark:border-[#1E293B] pt-4 flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-[#475569] dark:text-[#94A3B8]">
            <span>
              Monthly Live AI Spend: ₹{result.monthlyAiCostInr.toLocaleString('en-IN')} · Fixed Cloud Run/DB: ₹{inputs.monthlyPlatformFixedInr.toLocaleString('en-IN')}
            </span>
            <span className="text-[#059669] font-semibold">
              Midpoint Net Benefit: ₹{result.netMonthlyBenefitMidInr.toLocaleString('en-IN')}/mo
            </span>
          </div>
        </section>
      </div>

      {/* Measured Pilot Session Telemetry Ledger */}
      <section className="bg-white dark:bg-[#111827] border border-[#E2E8F0] dark:border-[#1E293B] rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E2E8F0] dark:border-[#1E293B] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Activity className="w-5 h-5 text-[#1D4ED8] dark:text-[#60A5FA]" />
            <h2 className="text-base font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
              Recorded Voice Session Telemetry
            </h2>
          </div>
          <span className="text-xs font-mono text-[#64748B]">
            {interactionLogs.length} logged session(s)
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E2E8F0] dark:border-[#1E293B] text-[11px] font-mono uppercase tracking-wider text-[#64748B] bg-[#F8FAFC]/70 dark:bg-[#0B1120]/50">
                <th className="py-3 px-6">Session</th>
                <th className="py-3 px-4">Language</th>
                <th className="py-3 px-4">Asset · Fault</th>
                <th className="py-3 px-4 text-right">TTFA</th>
                <th className="py-3 px-4 text-right">Tool ms</th>
                <th className="py-3 px-4 text-right">Barge-In</th>
                <th className="py-3 px-4 text-right">Est. Cost</th>
                <th className="py-3 px-6 text-right">Outcome</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#1E293B] text-xs font-mono">
              {interactionLogs.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 px-6 text-center font-sans text-sm text-[#64748B]">
                    Complete a live voice diagnostic session on the Voice Desk to record real TTFA,
                    Tool ms, Barge-In ms, and token cost telemetry here.
                  </td>
                </tr>
              ) : (
                interactionLogs.map((log) => (
                  <tr key={log.id || log.sessionId}>
                    <td className="py-3.5 px-6 text-[#0F172A] dark:text-[#F8FAFC]">{log.sessionId}</td>
                    <td className="py-3.5 px-4 text-[#64748B]">{log.languageCode}</td>
                    <td className="py-3.5 px-4 text-[#0F172A] dark:text-[#E2E8F0]">
                      {log.machineId} · {log.faultCode}
                    </td>
                    <td className="py-3.5 px-4 text-right tabular-nums">{log.ttfaMs} ms</td>
                    <td className="py-3.5 px-4 text-right tabular-nums">{log.toolLatencyMs} ms</td>
                    <td className="py-3.5 px-4 text-right tabular-nums">{log.bargeInMs} ms</td>
                    <td className="py-3.5 px-4 text-right tabular-nums">
                      ${log.estimatedCostUsd.toFixed(4)}
                    </td>
                    <td className="py-3.5 px-6 text-right text-[#059669]">{log.outcome}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
