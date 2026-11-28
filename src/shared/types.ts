export type LanguageTier = 'A' | 'B';

export interface LanguageOption {
  code: string;
  label: string;
  nativeLabel: string;
  tier: LanguageTier;
  note: string;
}

export const SUPPORTED_LANGUAGES: LanguageOption[] = [
  {
    code: 'auto',
    label: 'Auto-Detect (Code-Switched)',
    nativeLabel: 'Auto',
    tier: 'A',
    note: 'Tested launch set: Hindi/Hinglish, Tamil/Tanglish, Marathi, Indian English',
  },
  {
    code: 'hi-IN',
    label: 'Hindi / Hinglish',
    nativeLabel: 'हिन्दी',
    tier: 'A',
    note: 'Tier A — Validated in 30-query harness',
  },
  {
    code: 'ta-IN',
    label: 'Tamil / Tanglish',
    nativeLabel: 'தமிழ்',
    tier: 'A',
    note: 'Tier A — Validated in 30-query harness',
  },
  {
    code: 'mr-IN',
    label: 'Marathi',
    nativeLabel: 'मराठी',
    tier: 'A',
    note: 'Tier A — Validated in 30-query harness',
  },
  {
    code: 'en-IN',
    label: 'English (Shop Floor)',
    nativeLabel: 'English',
    tier: 'A',
    note: 'Tier A — Validated in 30-query harness',
  },
  {
    code: 'te-IN',
    label: 'Telugu',
    nativeLabel: 'తెలుగు',
    tier: 'B',
    note: 'Tier B — Native model support (unvalidated in Phase 1 eval)',
  },
  {
    code: 'gu-IN',
    label: 'Gujarati',
    nativeLabel: 'ગુજરાતી',
    tier: 'B',
    note: 'Tier B — Native model support (unvalidated in Phase 1 eval)',
  },
  {
    code: 'kn-IN',
    label: 'Kannada',
    nativeLabel: 'ಕನ್ನಡ',
    tier: 'B',
    note: 'Tier B — Native model support (unvalidated in Phase 1 eval)',
  },
  {
    code: 'es-ES',
    label: 'Spanish',
    nativeLabel: 'Español',
    tier: 'B',
    note: 'Tier B — Native model support (unvalidated in Phase 1 eval)',
  },
  {
    code: 'de-DE',
    label: 'German',
    nativeLabel: 'Deutsch',
    tier: 'B',
    note: 'Tier B — Native model support (unvalidated in Phase 1 eval)',
  },
];

export type SourceDocType = 'oem_manual' | 'past_ticket' | 'shift_log';

export interface PlantDocument {
  docId: string;
  title: string;
  sourceType: SourceDocType;
  machineId: string;
  machineName: string;
  faultCodes: string[];
  pageRef: string;
  partSkus: string[];
  lotoSteps: string[];
  summary: string;
  content: string;
  updatedLabel: string;
}

export interface CitationRef {
  docId: string;
  title: string;
  sourceType: SourceDocType;
  pageRef: string;
  machineName: string;
  faultCodes: string[];
  score: number;
  matchType: 'exact_code' | 'semantic' | 'hybrid';
  excerpt: string;
  lotoSteps: string[];
  partSkus: string[];
}

export interface SearchResponse {
  query: string;
  noSourceFound: boolean;
  reason?: string;
  hits: CitationRef[];
  toolLatencyMs: number;
  embeddingLatencyMs: number;
  cacheHit: boolean;
  mode: 'hybrid_embedding' | 'lexical_fallback';
}

export type InventoryStatus = 'in_stock' | 'low_stock' | 'out_of_stock';

export interface InventoryItem {
  userId: string;
  sku: string;
  name: string;
  machineId: string;
  machineName: string;
  binLocation: string;
  quantity: number;
  reorderLevel: number;
  unitCostInr: number;
  status: InventoryStatus;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type WorkOrderPriority = 'Normal' | 'High' | 'Critical';
export type WorkOrderStatus = 'Open' | 'In Progress' | 'Resolved';
export type WorkOrderType = 'maintenance' | 'reorder_request';
export type DraftStatus = 'pending_confirmation' | 'committed' | 'cancelled' | 'expired' | 'shortfall';

export interface WorkOrderDraft {
  userId?: string;
  draftId: string;
  callId: string;
  machineId: string;
  machineName: string;
  faultCode: string;
  partSku: string;
  partName: string;
  binLocation: string;
  qty: number;
  availableStock: number;
  priority: WorkOrderPriority;
  status: DraftStatus;
  orderType: WorkOrderType;
  sourceDocId: string;
  sourcePageRef: string;
  notes: string;
  expiresAtMs: number;
  shortfallReason?: string;
}

export interface WorkOrder {
  id?: string;
  userId: string;
  orderNumber: string;
  draftId: string;
  machineId: string;
  machineName: string;
  faultCode: string;
  partSku: string;
  partName: string;
  binLocation: string;
  qty: number;
  priority: WorkOrderPriority;
  status: WorkOrderStatus;
  orderType: WorkOrderType;
  sourceDocId: string;
  sourcePageRef: string;
  notes: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type InteractionOutcome =
  | 'diagnosed'
  | 'work_order_created'
  | 'reorder_requested'
  | 'no_source_found'
  | 'abandoned';

export interface InteractionLog {
  id?: string;
  userId: string;
  sessionId: string;
  languageCode: string;
  machineId: string;
  faultCode: string;
  transcriptSummary: string;
  assistantSummary: string;
  ttfaMs: number;
  toolLatencyMs: number;
  bargeInMs: number;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
  outcome: InteractionOutcome;
  citations: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TranscriptEntry {
  id: string;
  role: 'technician' | 'copilot' | 'system';
  text: string;
  timestampMs: number;
  citations?: CitationRef[];
  latencyMs?: number;
}

export interface SessionTelemetry {
  ttfaMs: number | null;
  lastToolMs: number | null;
  lastBargeInMs: number | null;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
  resumptionCount: number;
  goAwayCount: number;
  sessionActiveSeconds: number;
}

export type FaultComplexityKey = 'routine_alarm' | 'mechanical_fault' | 'complex_intermittent';

export interface RoiPreset {
  key: FaultComplexityKey;
  label: string;
  description: string;
  baselineMinMinutes: number;
  baselineMaxMinutes: number;
  assistedMinMinutes: number;
  assistedMaxMinutes: number;
  avgVoiceMinutesPerFault: number;
}

export interface RoiInputs {
  preset: FaultComplexityKey;
  baselineMinMinutes: number;
  baselineMaxMinutes: number;
  assistedMinMinutes: number;
  assistedMaxMinutes: number;
  faultsPerMonth: number;
  downtimeCostPerHourInr: number;
  avgVoiceMinutesPerFault: number;
  audioInUsdPer1M: number;
  audioOutUsdPer1M: number;
  textOutUsdPer1M: number;
  usdToInr: number;
  monthlyPlatformFixedInr: number;
}

export interface RoiResult {
  savedMinutesMin: number;
  savedMinutesMax: number;
  savedMinutesMid: number;
  monthlySavedHoursMin: number;
  monthlySavedHoursMax: number;
  monthlyDowntimeValueMinInr: number;
  monthlyDowntimeValueMaxInr: number;
  voiceCostPerFaultUsd: number;
  voiceCostPerFaultInr: number;
  monthlyAiCostInr: number;
  monthlyTotalCostInr: number;
  netMonthlyBenefitMidInr: number;
  breakEvenFaultsPerMonth: number;
}

export interface EvalQueryResult {
  id: string;
  language: string;
  category: 'scenario' | 'out_of_corpus' | 'out_of_stock' | 'loto_safety';
  query: string;
  expectedDocId: string | null;
  actualTopDocId: string | null;
  noSourceFound: boolean;
  passed: boolean;
  toolLatencyMs: number;
  lotoVerified: boolean;
  notes: string;
}

export interface EvalSuiteReport {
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
  results: EvalQueryResult[];
}

export type WsClientMessage =
  | {
      type: 'start_session';
      languageCode: string;
      inventorySnapshot: Array<{
        sku: string;
        name: string;
        machineId: string;
        machineName: string;
        binLocation: string;
        quantity: number;
        reorderLevel: number;
      }>;
    }
  | { type: 'audio'; data: string }
  | { type: 'audio_stream_end' }
  | { type: 'text_turn'; text: string }
  | {
      type: 'inventory_sync';
      inventorySnapshot: Array<{
        sku: string;
        name: string;
        machineId: string;
        machineName: string;
        binLocation: string;
        quantity: number;
        reorderLevel: number;
      }>;
    }
  | {
      type: 'commit_result';
      draftId: string;
      callId: string;
      success: boolean;
      orderNumber?: string;
      remainingStock?: number;
      error?: string;
    }
  | { type: 'cancel_draft'; draftId: string }
  | { type: 'manual_confirm_draft'; draftId: string }
  | { type: 'simulate_goaway' }
  | { type: 'stop_session' };

export type WsServerMessage =
  | { type: 'session_ready'; sessionId: string; model: string; authMode: 'api_key' | 'vertex_adc' }
  | { type: 'audio'; data: string }
  | { type: 'input_transcript'; text: string }
  | { type: 'output_transcript'; text: string }
  | { type: 'interrupted'; serverTsMs: number }
  | { type: 'turn_complete' }
  | { type: 'citations'; hits: CitationRef[]; noSourceFound: boolean; toolLatencyMs: number }
  | { type: 'draft_staged'; draft: WorkOrderDraft }
  | { type: 'draft_cancelled'; draftId: string }
  | {
      type: 'commit_command';
      draft: WorkOrderDraft;
      orderNumber: string;
      callId: string;
    }
  | {
      type: 'work_order_committed';
      draftId: string;
      orderNumber: string;
      orderType: WorkOrderType;
      partSku: string;
      remainingStock: number;
    }
  | {
      type: 'telemetry';
      toolLatencyMs?: number;
      inputTokens?: number;
      outputTokens?: number;
      estimatedCostUsd?: number;
      resumptionCount?: number;
      goAwayCount?: number;
    }
  | { type: 'session_notice'; level: 'info' | 'warning' | 'error'; message: string }
  | { type: 'session_closed'; reason: string };
