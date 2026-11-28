import crypto from 'node:crypto';
import type { WorkOrderDraft, WorkOrderPriority, WorkOrderType } from '../src/shared/types.ts';
import {
  clampInt,
  normalizePriority,
  sanitizeId,
  sanitizeSku,
  sanitizeUpperCode,
  truncateString,
} from '../src/shared/sanitize.ts';
import { INITIAL_INVENTORY_SEED } from './corpus.ts';

export interface InventorySnapshotItem {
  sku: string;
  name: string;
  machineId: string;
  machineName: string;
  binLocation: string;
  quantity: number;
  reorderLevel: number;
}

export interface StageWorkOrderInput {
  callId: string;
  machineId?: string;
  machineName?: string;
  faultCode: string;
  partSku: string;
  qty?: number;
  priority?: string;
  sourceDocId?: string;
  sourcePageRef?: string;
  notes?: string;
}

export interface StageWorkOrderResult {
  ok: boolean;
  error?: string;
  draft?: WorkOrderDraft;
  readBackPrompt?: string;
}

export interface PrepareCommitResult {
  status: 'ready' | 'already_committed' | 'rejected';
  reason?: string;
  draft?: WorkOrderDraft;
  orderNumber?: string;
  remainingStock?: number;
}

interface CommittedRecord {
  draftId: string;
  callId: string;
  orderNumber: string;
  orderType: WorkOrderType;
  partSku: string;
  remainingStock: number;
  committedAtMs: number;
}

export const DRAFT_TTL_MS = 120_000; // 120-second single-use confirmation window

/**
 * Server-authoritative two-step CMMS safety guard.
 * Enforces:
 * 1. SKU + stock validation against live workspace inventory snapshot.
 * 2. Out-of-stock shortfall detection -> switches draft to reorder_request (never negative stock).
 * 3. 120s expiring single-use draftId.
 * 4. Strict idempotency by both `draftId` and `callId`.
 */
export class CmmsDraftGuard {
  private inventory = new Map<string, InventorySnapshotItem>();
  private drafts = new Map<string, WorkOrderDraft>();
  private committedByDraft = new Map<string, CommittedRecord>();
  private committedByCall = new Map<string, CommittedRecord>();
  private pendingOrdersByDraft = new Map<string, string>();
  private orderCounter = 2300;

  constructor(initialInventory?: InventorySnapshotItem[]) {
    const seed = initialInventory ?? INITIAL_INVENTORY_SEED;
    this.syncInventory(seed);
  }

  syncInventory(items: InventorySnapshotItem[]): void {
    this.inventory.clear();
    for (const item of items) {
      const sku = sanitizeSku(item.sku);
      this.inventory.set(sku, {
        sku,
        name: truncateString(item.name, 140, 'Spare Part'),
        machineId: sanitizeId(item.machineId, 64, 'plant-asset'),
        machineName: truncateString(item.machineName, 120, 'Plant Machine'),
        binLocation: truncateString(item.binLocation, 32, 'BIN-A1').toUpperCase(),
        quantity: clampInt(item.quantity, 0, 10000, 0),
        reorderLevel: clampInt(item.reorderLevel, 0, 10000, 1),
      });
    }
  }

  checkInventory(skuOrQuery: string): {
    found: boolean;
    item?: InventorySnapshotItem;
    allItems?: InventorySnapshotItem[];
  } {
    const clean = (skuOrQuery || '').trim().toUpperCase();
    const direct = this.inventory.get(clean);
    if (direct) return { found: true, item: direct };

    // Fallback search by machine name or partial SKU/part name
    const lower = (skuOrQuery || '').trim().toLowerCase();
    for (const item of this.inventory.values()) {
      if (
        item.sku.toLowerCase().includes(lower) ||
        item.machineName.toLowerCase().includes(lower) ||
        item.name.toLowerCase().includes(lower)
      ) {
        return { found: true, item };
      }
    }
    return { found: false, allItems: Array.from(this.inventory.values()) };
  }

  stageWorkOrder(input: StageWorkOrderInput, nowMs = Date.now()): StageWorkOrderResult {
    const sku = sanitizeSku(input.partSku, '');
    if (!sku) {
      return { ok: false, error: 'Missing or invalid spare part SKU.' };
    }

    const inv = this.inventory.get(sku);
    if (!inv) {
      return {
        ok: false,
        error: `Part SKU ${sku} does not exist in plant inventory. Verify the SKU before staging a work order.`,
      };
    }

    const qty = clampInt(input.qty, 1, 100, 1);
    const priority: WorkOrderPriority = normalizePriority(input.priority);
    const draftId = `DRF-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const callId = sanitizeId(input.callId, 128, `call-${nowMs}`);
    const faultCode = sanitizeUpperCode(input.faultCode, 32, 'GEN-00');
    const isShortfall = inv.quantity < qty;
    const orderType: WorkOrderType = isShortfall ? 'reorder_request' : 'maintenance';

    const draft: WorkOrderDraft = {
      draftId,
      callId,
      machineId: sanitizeId(input.machineId || inv.machineId, 64, inv.machineId),
      machineName: truncateString(input.machineName || inv.machineName, 120, inv.machineName),
      faultCode,
      partSku: inv.sku,
      partName: inv.name,
      binLocation: inv.binLocation,
      qty,
      availableStock: inv.quantity,
      priority,
      status: 'pending_confirmation',
      orderType,
      sourceDocId: truncateString(input.sourceDocId, 128, 'PLANT-KB'),
      sourcePageRef: truncateString(input.sourcePageRef, 64, 'p.1'),
      notes: truncateString(
        input.notes,
        500,
        isShortfall
          ? `Urgent reorder request: ${inv.sku} out of stock (${inv.quantity} available vs ${qty} needed).`
          : `Staged via YantraVoice for ${faultCode}.`
      ),
      expiresAtMs: nowMs + DRAFT_TTL_MS,
      shortfallReason: isShortfall
        ? `STOCK SHORTFALL: ${inv.name} (${inv.sku}) has ${inv.quantity} units in ${inv.binLocation} (requested ${qty}). Confirming will log an Urgent Reorder Request instead of decrementing stock.`
        : undefined,
    };

    this.drafts.set(draftId, draft);

    const readBackPrompt = isShortfall
      ? `Alert: ${inv.name} (${inv.sku}) at ${inv.binLocation} is OUT OF STOCK (0 available). I have staged Urgent Reorder Request draft ${draftId} for ${draft.machineName} fault ${faultCode}. Please confirm verbally or tap Confirm to submit the reorder request.`
      : `Staged draft ${draftId}: ${draft.machineName}, fault ${faultCode}, reserve ${qty}x ${inv.name} (${inv.sku}) from ${inv.binLocation} (${inv.quantity} currently in stock), priority ${priority}. Please read back and confirm to create the work order.`;

    return { ok: true, draft, readBackPrompt };
  }

  getDraft(draftId: string): WorkOrderDraft | undefined {
    return this.drafts.get(draftId);
  }

  cancelDraft(draftId: string): boolean {
    const draft = this.drafts.get(draftId);
    if (!draft || draft.status !== 'pending_confirmation') return false;
    draft.status = 'cancelled';
    return true;
  }

  prepareCommit(draftId: string, callId: string, nowMs = Date.now()): PrepareCommitResult {
    // Idempotency check 1: duplicate callId
    const priorCall = this.committedByCall.get(callId);
    if (priorCall) {
      return {
        status: 'already_committed',
        orderNumber: priorCall.orderNumber,
        remainingStock: priorCall.remainingStock,
        reason: `Idempotent replay: call ${callId} already committed as ${priorCall.orderNumber}.`,
      };
    }

    // Idempotency check 2: duplicate draftId
    const priorDraft = this.committedByDraft.get(draftId);
    if (priorDraft) {
      return {
        status: 'already_committed',
        orderNumber: priorDraft.orderNumber,
        remainingStock: priorDraft.remainingStock,
        reason: `Idempotent replay: draft ${draftId} already committed as ${priorDraft.orderNumber}.`,
      };
    }

    const draft = this.drafts.get(draftId);
    if (!draft) {
      return {
        status: 'rejected',
        reason: `Draft ${draftId} not found. Stage a work order first before committing.`,
      };
    }

    if (draft.status === 'cancelled') {
      return { status: 'rejected', reason: `Draft ${draftId} was cancelled by the operator.` };
    }

    if (draft.status === 'expired' || nowMs > draft.expiresAtMs) {
      draft.status = 'expired';
      return {
        status: 'rejected',
        reason: `Draft ${draftId} expired after 120 seconds. Re-stage the draft to confirm fresh inventory.`,
      };
    }

    // Re-verify stock at commit time for maintenance orders
    const inv = this.inventory.get(draft.partSku);
    if (!inv) {
      return { status: 'rejected', reason: `Inventory SKU ${draft.partSku} is no longer present.` };
    }

    if (draft.orderType === 'maintenance' && inv.quantity < draft.qty) {
      draft.orderType = 'reorder_request';
      draft.availableStock = inv.quantity;
      draft.shortfallReason = `Stock changed before commit (${inv.quantity} left). Re-confirm as reorder request.`;
      return {
        status: 'rejected',
        reason: `Insufficient stock for ${draft.partSku} (${inv.quantity} left, requested ${draft.qty}). Re-stage as Urgent Reorder Request.`,
      };
    }

    let orderNumber = this.pendingOrdersByDraft.get(draftId);
    if (!orderNumber) {
      this.orderCounter += 1;
      orderNumber = `WO-${this.orderCounter}`;
      this.pendingOrdersByDraft.set(draftId, orderNumber);
    }

    return {
      status: 'ready',
      draft,
      orderNumber,
    };
  }

  recordCommitSuccess(
    draftId: string,
    callId: string,
    orderNumber: string,
    remainingStock: number,
    nowMs = Date.now()
  ): void {
    const draft = this.drafts.get(draftId);
    if (draft) {
      draft.status = 'committed';
      const inv = this.inventory.get(draft.partSku);
      if (inv) {
        inv.quantity = Math.max(0, remainingStock);
      }
      const record: CommittedRecord = {
        draftId,
        callId,
        orderNumber,
        orderType: draft.orderType,
        partSku: draft.partSku,
        remainingStock: Math.max(0, remainingStock),
        committedAtMs: nowMs,
      };
      this.committedByDraft.set(draftId, record);
      this.committedByCall.set(callId, record);
      this.pendingOrdersByDraft.delete(draftId);
    }
  }
}
