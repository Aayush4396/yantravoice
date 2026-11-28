import type {
  DraftStatus,
  InteractionLog,
  InteractionOutcome,
  InventoryItem,
  InventoryStatus,
  WorkOrder,
  WorkOrderDraft,
  WorkOrderPriority,
  WorkOrderStatus,
  WorkOrderType,
} from './types.ts';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Recursively strips all `undefined` properties from plain objects and arrays
 * while preserving Firestore FieldValue sentinels (e.g., serverTimestamp()) and Date instances.
 */
export function stripUndefined<T>(input: T): T {
  if (Array.isArray(input)) {
    return input
      .filter((item) => item !== undefined)
      .map((item) => stripUndefined(item)) as unknown as T;
  }
  if (isPlainObject(input)) {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(input)) {
      if (val !== undefined) {
        out[key] = stripUndefined(val);
      }
    }
    return out as T;
  }
  return input;
}

export function truncateString(value: unknown, maxLength: number, fallback = ''): string {
  const str = typeof value === 'string' ? value.trim() : fallback;
  if (str.length <= maxLength) return str;
  return str.slice(0, maxLength);
}

export function sanitizeId(value: unknown, maxLength = 64, fallback = 'UNKNOWN'): string {
  const raw = typeof value === 'string' ? value.trim() : '';
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, maxLength);
  return cleaned.length > 0 ? cleaned : fallback;
}

export function sanitizeUpperCode(value: unknown, maxLength = 32, fallback = 'GENERAL'): string {
  const raw = typeof value === 'string' ? value.trim().toUpperCase() : '';
  const cleaned = raw.replace(/[^A-Z0-9_-]/g, '-').slice(0, maxLength);
  return cleaned.length > 0 ? cleaned : fallback;
}

export function sanitizeSku(value: unknown, fallback = 'SKU-GEN-01'): string {
  const raw = typeof value === 'string' ? value.trim().toUpperCase() : '';
  const cleaned = raw.replace(/[^A-Z0-9-]/g, '-').slice(0, 32);
  return cleaned.length >= 3 ? cleaned : fallback;
}

export function sanitizeBinLocation(value: unknown, fallback = 'BIN-A1'): string {
  const raw = typeof value === 'string' ? value.trim().toUpperCase() : '';
  const cleaned = raw.replace(/[^A-Z0-9-]/g, '-').slice(0, 32);
  return cleaned.length >= 2 ? cleaned : fallback;
}

export function computeInventoryStatus(quantity: number, reorderLevel: number): InventoryStatus {
  const q = Math.max(0, Math.floor(quantity));
  if (q === 0) return 'out_of_stock';
  if (q <= Math.max(0, Math.floor(reorderLevel))) return 'low_stock';
  return 'in_stock';
}

export function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback;
  return Math.min(max, Math.max(min, n));
}

export function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  return Math.min(max, Math.max(min, n));
}

export function normalizePriority(value: unknown): WorkOrderPriority {
  if (value === 'Critical' || value === 'High' || value === 'Normal') return value;
  return 'High';
}

export function normalizeWorkOrderStatus(value: unknown): WorkOrderStatus {
  if (value === 'Open' || value === 'In Progress' || value === 'Resolved') return value;
  return 'Open';
}

export function normalizeWorkOrderType(value: unknown): WorkOrderType {
  if (value === 'maintenance' || value === 'reorder_request') return value;
  return 'maintenance';
}

export function normalizeDraftStatus(value: unknown): DraftStatus {
  if (
    value === 'pending_confirmation' ||
    value === 'committed' ||
    value === 'cancelled' ||
    value === 'expired' ||
    value === 'shortfall'
  ) {
    return value;
  }
  return 'pending_confirmation';
}

export function normalizeOutcome(value: unknown): InteractionOutcome {
  if (
    value === 'diagnosed' ||
    value === 'work_order_created' ||
    value === 'reorder_requested' ||
    value === 'no_source_found' ||
    value === 'abandoned'
  ) {
    return value;
  }
  return 'diagnosed';
}

/**
 * Formats an InventoryItem strictly adhering to firebase-blueprint.json bounds & keys.
 */
export function buildSafeInventoryPayload(
  userId: string,
  item: Omit<InventoryItem, 'userId' | 'status' | 'createdAt' | 'updatedAt'>,
  createdAt: unknown,
  updatedAt: unknown
): InventoryItem {
  const quantity = clampInt(item.quantity, 0, 10000, 0);
  const reorderLevel = clampInt(item.reorderLevel, 0, 10000, 1);
  return stripUndefined({
    userId: sanitizeId(userId, 128),
    sku: sanitizeSku(item.sku),
    name: truncateString(item.name, 140, 'Spare Part'),
    machineId: sanitizeId(item.machineId, 64, 'plant-asset'),
    machineName: truncateString(item.machineName, 120, 'Plant Machine'),
    binLocation: sanitizeBinLocation(item.binLocation),
    quantity,
    reorderLevel,
    unitCostInr: clampNumber(item.unitCostInr, 0, 10000000, 0),
    status: computeInventoryStatus(quantity, reorderLevel),
    createdAt,
    updatedAt,
  });
}

/**
 * Formats a WorkOrderDraft strictly adhering to firebase-blueprint.json bounds & keys.
 */
export function buildSafeDraftPayload(
  userId: string,
  draft: WorkOrderDraft,
  createdAt: unknown,
  updatedAt: unknown
) {
  return stripUndefined({
    userId: sanitizeId(userId, 128),
    draftId: sanitizeId(draft.draftId, 64, 'draft-0001'),
    callId: sanitizeId(draft.callId, 128, 'call-0001'),
    machineId: sanitizeId(draft.machineId, 64, 'plant-asset'),
    machineName: truncateString(draft.machineName, 120, 'Plant Machine'),
    faultCode: sanitizeUpperCode(draft.faultCode, 32, 'GEN-00'),
    partSku: sanitizeSku(draft.partSku),
    partName: truncateString(draft.partName, 140, 'Spare Part'),
    binLocation: sanitizeBinLocation(draft.binLocation),
    qty: clampInt(draft.qty, 1, 100, 1),
    priority: normalizePriority(draft.priority),
    status: normalizeDraftStatus(draft.status),
    sourceDocId: truncateString(draft.sourceDocId, 128, 'PLANT-KB'),
    sourcePageRef: truncateString(draft.sourcePageRef, 64, 'p.1'),
    notes: truncateString(draft.notes, 500, ''),
    expiresAtMs: clampInt(draft.expiresAtMs, 1, Number.MAX_SAFE_INTEGER, Date.now() + 120_000),
    createdAt,
    updatedAt,
  });
}

/**
 * Formats a WorkOrder strictly adhering to firebase-blueprint.json bounds & keys.
 */
export function buildSafeWorkOrderPayload(
  userId: string,
  wo: Omit<WorkOrder, 'id' | 'userId' | 'createdAt' | 'updatedAt'>,
  createdAt: unknown,
  updatedAt: unknown
): WorkOrder {
  const rawOrderNum = sanitizeUpperCode(wo.orderNumber, 32, 'WO-1001');
  const orderNumber = rawOrderNum.startsWith('WO-') ? rawOrderNum : `WO-${rawOrderNum.slice(0, 29)}`;
  return stripUndefined({
    userId: sanitizeId(userId, 128),
    orderNumber,
    draftId: sanitizeId(wo.draftId, 64, 'draft-seed'),
    machineId: sanitizeId(wo.machineId, 64, 'plant-asset'),
    machineName: truncateString(wo.machineName, 120, 'Plant Machine'),
    faultCode: sanitizeUpperCode(wo.faultCode, 32, 'GEN-00'),
    partSku: sanitizeSku(wo.partSku),
    partName: truncateString(wo.partName, 140, 'Spare Part'),
    binLocation: sanitizeBinLocation(wo.binLocation),
    qty: clampInt(wo.qty, 1, 100, 1),
    priority: normalizePriority(wo.priority),
    status: normalizeWorkOrderStatus(wo.status),
    orderType: normalizeWorkOrderType(wo.orderType),
    sourceDocId: truncateString(wo.sourceDocId, 128, 'PLANT-KB'),
    sourcePageRef: truncateString(wo.sourcePageRef, 64, 'p.1'),
    notes: truncateString(wo.notes, 500, ''),
    createdAt,
    updatedAt,
  });
}

/**
 * Formats an InteractionLog strictly adhering to firebase-blueprint.json bounds & keys.
 */
export function buildSafeInteractionPayload(
  userId: string,
  log: Omit<InteractionLog, 'id' | 'userId' | 'createdAt' | 'updatedAt'>,
  createdAt: unknown,
  updatedAt: unknown
): InteractionLog {
  const safeLang =
    typeof log.languageCode === 'string' && /^[a-zA-Z-]+$/.test(log.languageCode.trim())
      ? log.languageCode.trim().slice(0, 16)
      : 'auto';
  const safeCitations = Array.isArray(log.citations)
    ? log.citations
        .filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
        .slice(0, 8)
        .map((c) => c.trim().slice(0, 200))
    : [];

  return stripUndefined({
    userId: sanitizeId(userId, 128),
    sessionId: sanitizeId(log.sessionId, 64, 'sess-0001'),
    languageCode: safeLang,
    machineId: sanitizeId(log.machineId, 64, 'general'),
    faultCode: sanitizeUpperCode(log.faultCode, 32, 'GENERAL'),
    transcriptSummary: truncateString(log.transcriptSummary, 2000, ''),
    assistantSummary: truncateString(log.assistantSummary, 2000, ''),
    ttfaMs: clampNumber(log.ttfaMs, 0, 600000, 0),
    toolLatencyMs: clampNumber(log.toolLatencyMs, 0, 600000, 0),
    bargeInMs: clampNumber(log.bargeInMs, 0, 600000, 0),
    inputTokens: clampInt(log.inputTokens, 0, 10000000, 0),
    outputTokens: clampInt(log.outputTokens, 0, 10000000, 0),
    estimatedCostUsd: clampNumber(log.estimatedCostUsd, 0, 1000, 0),
    outcome: normalizeOutcome(log.outcome),
    citations: safeCitations,
    createdAt,
    updatedAt,
  });
}
