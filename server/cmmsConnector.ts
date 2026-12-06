import type { WorkOrderDraft, WorkOrderStatus } from '../src/shared/types.ts';
import type { InventorySnapshotItem } from './cmmsGuard.ts';
import {
  clampInt,
  sanitizeBinLocation,
  sanitizeId,
  sanitizeSku,
  sanitizeUpperCode,
  truncateString,
} from '../src/shared/sanitize.ts';

export type CmmsProvider = 'generic_rest' | 'sap_pm' | 'maximo' | 'maintainx' | 'upkeep';

export interface CmmsConnectorConfig {
  provider: CmmsProvider;
  baseUrl: string;
  apiToken: string;
  authHeader: string;
  allowedHosts: string[];
  timeoutMs: number;
}

export interface CmmsSyncResult {
  synced: boolean;
  mode: 'live_cmms' | 'firestore_standalone';
  provider: CmmsProvider;
  externalOrderId?: string;
  httpStatus?: number;
  latencyMs?: number;
  error?: string;
}

export interface CmmsStatusSnapshot {
  configured: boolean;
  mode: 'live_cmms' | 'firestore_standalone';
  provider: CmmsProvider;
  endpointHost: string | null;
  authConfigured: boolean;
  allowedHostsCount: number;
  timeoutMs: number;
  lastSyncAtIso: string | null;
  lastSyncStatus: 'idle' | 'ok' | 'error';
  lastSyncMessage: string | null;
}

const VALID_PROVIDERS = new Set<CmmsProvider>([
  'generic_rest',
  'sap_pm',
  'maximo',
  'maintainx',
  'upkeep',
]);

const RETRYABLE_HTTP_CODES = new Set([429, 502, 503, 504]);

/**
 * Checks whether a hostname or IP literal resolves to loopback, link-local metadata,
 * or RFC1918 private space (SSRF protection for outbound CMMS webhook/REST calls).
 */
export function isBlockedInternalHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (
    h === 'localhost' ||
    h === 'localhost.localdomain' ||
    h.endsWith('.localhost') ||
    h.endsWith('.local') ||
    h === '::1' ||
    h === '0:0:0:0:0:0:0:1' ||
    h === '0.0.0.0' ||
    h === 'metadata.google.internal' ||
    h === 'metadata'
  ) {
    return true;
  }

  // IPv4 private / loopback / link-local / CGNAT blocks
  const ipv4Match = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 10) return true; // 10.0.0.0/8 private
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 AWS/GCP metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
    if (a === 192 && b === 168) return true; // 192.168.0.0/16 private
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a === 0) return true;
  }

  // IPv6 private / link-local (fc00::/7, fe80::/10)
  if (h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80:')) {
    return true;
  }

  return false;
}

/**
 * Strictly validates an outbound CMMS base URL against HTTPS/HTTP scheme,
 * private/metadata IP blocklists, and optional explicit host allowlists.
 */
export function validateCmmsBaseUrl(
  rawUrl: string,
  allowedHosts: string[] = []
): { ok: true; url: URL } | { ok: false; reason: string } {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return { ok: false, reason: 'CMMS_BASE_URL is empty.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'CMMS_BASE_URL is not a valid URL.' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, reason: `Unsupported CMMS protocol: ${parsed.protocol}` };
  }
  if (process.env.NODE_ENV === 'production' && parsed.protocol !== 'https:') {
    return { ok: false, reason: 'CMMS_BASE_URL must use https:// in production.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'Credentials must not be embedded in CMMS_BASE_URL.' };
  }
  if (isBlockedInternalHost(parsed.hostname)) {
    return {
      ok: false,
      reason: `Blocked internal or metadata destination host: ${parsed.hostname}`,
    };
  }
  if (allowedHosts.length > 0) {
    const normalizedAllowed = allowedHosts.map((h) => h.trim().toLowerCase()).filter(Boolean);
    if (!normalizedAllowed.includes(parsed.hostname.toLowerCase())) {
      return {
        ok: false,
        reason: `Host "${parsed.hostname}" is not listed in CMMS_ALLOWED_HOSTS.`,
      };
    }
  }

  return { ok: true, url: parsed };
}

/**
 * Maps YantraVoice's verified WorkOrderDraft to provider-specific REST schemas
 * (SAP PM OData/REST, IBM Maximo OSLC, MaintainX, UpKeep, or Generic REST).
 */
export function buildProviderWorkOrderPayload(
  provider: CmmsProvider,
  draft: WorkOrderDraft,
  orderNumber: string
): { path: string; body: Record<string, unknown> } {
  const safeOrderNumber = sanitizeUpperCode(orderNumber, 32, 'WO-2301');
  const safeDraftId = sanitizeId(draft.draftId, 64, 'DRF-0001');
  const safeSku = sanitizeSku(draft.partSku);
  const safeFault = sanitizeUpperCode(draft.faultCode, 32, 'GEN-00');
  const safeNotes = truncateString(draft.notes, 500, '');

  if (provider === 'sap_pm') {
    return {
      path: draft.orderType === 'reorder_request' ? '/api/v1/purchase-requisitions' : '/api/v1/maintenance-orders',
      body: {
        OrderNumber: safeOrderNumber,
        ExternalReferenceId: safeDraftId,
        EquipmentId: draft.machineId,
        EquipmentDescription: draft.machineName,
        NotificationCode: safeFault,
        Priority: draft.priority === 'Critical' ? '1' : draft.priority === 'High' ? '2' : '3',
        OrderType: draft.orderType === 'reorder_request' ? 'PR01' : 'PM01',
        MaterialNumber: safeSku,
        StorageBin: draft.binLocation,
        RequiredQuantity: draft.qty,
        SourceCitation: `${draft.sourceDocId} (${draft.sourcePageRef})`,
        LongText: safeNotes,
      },
    };
  }

  if (provider === 'maximo') {
    return {
      path: draft.orderType === 'reorder_request' ? '/oslc/os/mxpr' : '/oslc/os/mxwo',
      body: {
        wonum: safeOrderNumber,
        externalrefid: safeDraftId,
        assetnum: draft.machineId,
        description: `${draft.machineName} — Fault ${safeFault} (${safeSku})`,
        worktype: draft.orderType === 'reorder_request' ? 'PR' : 'CM',
        wopriority: draft.priority === 'Critical' ? 1 : draft.priority === 'High' ? 2 : 3,
        status: 'WAPPR',
        siteid: 'PLANT01',
        itemnum: safeSku,
        binnum: draft.binLocation,
        itemqty: draft.qty,
        pluspcustomer: 'YANTRAVOICE',
        description_longdescription: `${safeNotes} [Citation: ${draft.sourceDocId} ${draft.sourcePageRef}]`,
      },
    };
  }

  if (provider === 'maintainx' || provider === 'upkeep') {
    return {
      path: '/v1/workorders',
      body: {
        title: `[${safeFault}] ${draft.machineName} — ${draft.partName}`,
        description: `${safeNotes}\nSource: ${draft.sourceDocId} (${draft.sourcePageRef})\nBin: ${draft.binLocation} · SKU: ${safeSku} (Qty ${draft.qty})`,
        priority: draft.priority.toUpperCase(),
        assetId: draft.machineId,
        externalId: safeOrderNumber,
        idempotencyKey: safeDraftId,
        categories: [draft.orderType === 'reorder_request' ? 'SparePartReorder' : 'BreakdownMaintenance'],
        parts: [{ sku: safeSku, quantity: draft.qty, binLocation: draft.binLocation }],
      },
    };
  }

  // Default: Generic Plant CMMS REST API
  return {
    path: draft.orderType === 'reorder_request' ? '/v1/reorder-requests' : '/v1/work-orders',
    body: {
      orderNumber: safeOrderNumber,
      draftId: safeDraftId,
      callId: draft.callId,
      orderType: draft.orderType,
      machineId: draft.machineId,
      machineName: draft.machineName,
      faultCode: safeFault,
      partSku: safeSku,
      partName: draft.partName,
      binLocation: draft.binLocation,
      qty: draft.qty,
      priority: draft.priority,
      sourceDocId: draft.sourceDocId,
      sourcePageRef: draft.sourcePageRef,
      notes: safeNotes,
    },
  };
}

export function loadCmmsConfigFromEnv(): CmmsConnectorConfig | null {
  const baseUrl = (process.env.CMMS_BASE_URL || '').trim();
  if (!baseUrl) return null;

  const rawProvider = (process.env.CMMS_PROVIDER || 'generic_rest').trim().toLowerCase() as CmmsProvider;
  const provider: CmmsProvider = VALID_PROVIDERS.has(rawProvider) ? rawProvider : 'generic_rest';
  const apiToken = (process.env.CMMS_API_TOKEN || '').trim();
  const authHeader = (process.env.CMMS_AUTH_HEADER || 'Authorization').trim();
  const allowedHosts = (process.env.CMMS_ALLOWED_HOSTS || '')
    .split(',')
    .map((h) => h.trim())
    .filter(Boolean);
  const timeoutMs = clampInt(Number(process.env.CMMS_TIMEOUT_MS || 8000), 1000, 30000, 8000);

  return {
    provider,
    baseUrl,
    apiToken,
    authHeader,
    allowedHosts,
    timeoutMs,
  };
}

export class LiveCmmsConnector {
  private readonly configOverride?: CmmsConnectorConfig | null;
  private readonly fetchImpl: typeof fetch;
  private lastSyncAtIso: string | null = null;
  private lastSyncStatus: 'idle' | 'ok' | 'error' = 'idle';
  private lastSyncMessage: string | null = null;

  constructor(configOverride?: CmmsConnectorConfig | null, fetchImpl: typeof fetch = fetch) {
    this.configOverride = configOverride;
    this.fetchImpl = fetchImpl;
  }

  private getConfig(): CmmsConnectorConfig | null {
    return this.configOverride !== undefined ? this.configOverride : loadCmmsConfigFromEnv();
  }

  getStatus(): CmmsStatusSnapshot {
    const cfg = this.getConfig();
    if (!cfg) {
      return {
        configured: false,
        mode: 'firestore_standalone',
        provider: 'generic_rest',
        endpointHost: null,
        authConfigured: false,
        allowedHostsCount: 0,
        timeoutMs: 8000,
        lastSyncAtIso: this.lastSyncAtIso,
        lastSyncStatus: this.lastSyncStatus,
        lastSyncMessage: this.lastSyncMessage,
      };
    }

    const validation = validateCmmsBaseUrl(cfg.baseUrl, cfg.allowedHosts);
    return {
      configured: validation.ok,
      mode: validation.ok ? 'live_cmms' : 'firestore_standalone',
      provider: cfg.provider,
      endpointHost: validation.ok ? validation.url.host : null,
      authConfigured: Boolean(cfg.apiToken),
      allowedHostsCount: cfg.allowedHosts.length,
      timeoutMs: cfg.timeoutMs,
      lastSyncAtIso: this.lastSyncAtIso,
      lastSyncStatus: validation.ok ? this.lastSyncStatus : 'error',
      lastSyncMessage: validation.ok ? this.lastSyncMessage : validation.reason,
    };
  }

  private buildHeaders(
    cfg: CmmsConnectorConfig,
    extra: Record<string, string> = {}
  ): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': 'YantraVoice-CMMS-Bridge/1.0',
      ...extra,
    };
    if (cfg.apiToken) {
      headers[cfg.authHeader] =
        cfg.authHeader.toLowerCase() === 'authorization' && !/^Bearer\s+/i.test(cfg.apiToken)
          ? `Bearer ${cfg.apiToken}`
          : cfg.apiToken;
    }
    return headers;
  }

  private async requestWithRetry(
    cfg: CmmsConnectorConfig,
    url: string,
    init: RequestInit,
    maxAttempts = 2
  ): Promise<{ response: Response; latencyMs: number }> {
    let lastErr: unknown;
    const t0 = Date.now();

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);
      try {
        const response = await this.fetchImpl(url, {
          ...init,
          signal: controller.signal,
        });
        clearTimeout(timer);

        if (RETRYABLE_HTTP_CODES.has(response.status) && attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, 250 * attempt));
          continue;
        }
        return { response, latencyMs: Date.now() - t0 };
      } catch (err) {
        clearTimeout(timer);
        lastErr = err;
        if (attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, 250 * attempt));
          continue;
        }
      }
    }

    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr ?? 'CMMS request failed'));
  }

  async pushWorkOrder(draft: WorkOrderDraft, orderNumber: string): Promise<CmmsSyncResult> {
    const cfg = this.getConfig();
    if (!cfg) {
      return {
        synced: false,
        mode: 'firestore_standalone',
        provider: 'generic_rest',
      };
    }

    const validation = validateCmmsBaseUrl(cfg.baseUrl, cfg.allowedHosts);
    if (!validation.ok) {
      this.lastSyncAtIso = new Date().toISOString();
      this.lastSyncStatus = 'error';
      this.lastSyncMessage = validation.reason;
      return {
        synced: false,
        mode: 'firestore_standalone',
        provider: cfg.provider,
        error: validation.reason,
      };
    }

    const mapped = buildProviderWorkOrderPayload(cfg.provider, draft, orderNumber);
    const targetUrl = new URL(mapped.path, validation.url).toString();

    try {
      const { response, latencyMs } = await this.requestWithRetry(cfg, targetUrl, {
        method: 'POST',
        headers: this.buildHeaders(cfg, {
          'Idempotency-Key': draft.draftId,
          'X-YantraVoice-Call-Id': draft.callId,
          'X-YantraVoice-Order-Number': orderNumber,
        }),
        body: JSON.stringify(mapped.body),
      });

      const rawText = await response.text();
      let parsed: Record<string, unknown> = {};
      try {
        parsed = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : {};
      } catch {
        // non-JSON response body
      }

      if (!response.ok) {
        const errMsg = `CMMS returned HTTP ${response.status}: ${truncateString(rawText, 180, response.statusText)}`;
        this.lastSyncAtIso = new Date().toISOString();
        this.lastSyncStatus = 'error';
        this.lastSyncMessage = errMsg;
        return {
          synced: false,
          mode: 'live_cmms',
          provider: cfg.provider,
          httpStatus: response.status,
          latencyMs,
          error: errMsg,
        };
      }

      const externalOrderId = String(
        parsed.id ||
          parsed.orderNumber ||
          parsed.OrderNumber ||
          parsed.wonum ||
          orderNumber
      );

      this.lastSyncAtIso = new Date().toISOString();
      this.lastSyncStatus = 'ok';
      this.lastSyncMessage = `Synced ${externalOrderId} via ${cfg.provider} (${latencyMs}ms)`;

      return {
        synced: true,
        mode: 'live_cmms',
        provider: cfg.provider,
        externalOrderId,
        httpStatus: response.status,
        latencyMs,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.lastSyncAtIso = new Date().toISOString();
      this.lastSyncStatus = 'error';
      this.lastSyncMessage = msg;
      return {
        synced: false,
        mode: 'live_cmms',
        provider: cfg.provider,
        error: msg,
      };
    }
  }

  async updateWorkOrderStatus(
    orderNumber: string,
    status: WorkOrderStatus
  ): Promise<CmmsSyncResult> {
    const cfg = this.getConfig();
    if (!cfg) {
      return { synced: false, mode: 'firestore_standalone', provider: 'generic_rest' };
    }

    const validation = validateCmmsBaseUrl(cfg.baseUrl, cfg.allowedHosts);
    if (!validation.ok) {
      return {
        synced: false,
        mode: 'firestore_standalone',
        provider: cfg.provider,
        error: validation.reason,
      };
    }

    const safeOrder = sanitizeUpperCode(orderNumber, 32, 'WO-2301');
    const targetUrl = new URL(`/v1/work-orders/${encodeURIComponent(safeOrder)}/status`, validation.url).toString();

    try {
      const { response, latencyMs } = await this.requestWithRetry(cfg, targetUrl, {
        method: 'PATCH',
        headers: this.buildHeaders(cfg, {
          'Idempotency-Key': `${safeOrder}-${status.replace(/\s+/g, '-').toUpperCase()}`,
        }),
        body: JSON.stringify({ orderNumber: safeOrder, status }),
      });

      if (!response.ok) {
        return {
          synced: false,
          mode: 'live_cmms',
          provider: cfg.provider,
          httpStatus: response.status,
          latencyMs,
          error: `CMMS status update failed with HTTP ${response.status}`,
        };
      }

      this.lastSyncAtIso = new Date().toISOString();
      this.lastSyncStatus = 'ok';
      this.lastSyncMessage = `Updated ${safeOrder} -> ${status} (${latencyMs}ms)`;
      return {
        synced: true,
        mode: 'live_cmms',
        provider: cfg.provider,
        externalOrderId: safeOrder,
        httpStatus: response.status,
        latencyMs,
      };
    } catch (err) {
      return {
        synced: false,
        mode: 'live_cmms',
        provider: cfg.provider,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async fetchLiveInventory(): Promise<{
    ok: boolean;
    items: InventorySnapshotItem[];
    latencyMs?: number;
    error?: string;
  }> {
    const cfg = this.getConfig();
    if (!cfg) {
      return {
        ok: false,
        items: [],
        error: 'CMMS_BASE_URL is not configured. Running in Firestore standalone mode.',
      };
    }

    const validation = validateCmmsBaseUrl(cfg.baseUrl, cfg.allowedHosts);
    if (!validation.ok) {
      return { ok: false, items: [], error: validation.reason };
    }

    const invPath =
      cfg.provider === 'sap_pm'
        ? '/api/v1/spare-parts'
        : cfg.provider === 'maximo'
          ? '/oslc/os/mxinvbalance'
          : '/v1/inventory';
    const targetUrl = new URL(invPath, validation.url).toString();

    try {
      const { response, latencyMs } = await this.requestWithRetry(cfg, targetUrl, {
        method: 'GET',
        headers: this.buildHeaders(cfg),
      });

      if (!response.ok) {
        return {
          ok: false,
          items: [],
          latencyMs,
          error: `Live CMMS inventory endpoint returned HTTP ${response.status}.`,
        };
      }

      const data = (await response.json()) as unknown;
      const rawArray = Array.isArray(data)
        ? data
        : data && typeof data === 'object' && Array.isArray((data as { items?: unknown[] }).items)
          ? (data as { items: unknown[] }).items
          : [];

      const items: InventorySnapshotItem[] = rawArray
        .filter((row): row is Record<string, unknown> => Boolean(row && typeof row === 'object'))
        .slice(0, 500)
        .map((row) => ({
          sku: sanitizeSku(row.sku ?? row.itemnum ?? row.MaterialNumber),
          name: truncateString(row.name ?? row.description ?? row.MaterialDescription, 140, 'Spare Part'),
          machineId: sanitizeId(row.machineId ?? row.assetnum ?? row.EquipmentId, 64, 'plant-asset'),
          machineName: truncateString(row.machineName ?? row.EquipmentDescription, 120, 'Plant Machine'),
          binLocation: sanitizeBinLocation(row.binLocation ?? row.binnum ?? row.StorageBin),
          quantity: clampInt(Number(row.quantity ?? row.curbal ?? row.UnrestrictedStock ?? 0), 0, 10000, 0),
          reorderLevel: clampInt(Number(row.reorderLevel ?? row.minlevel ?? 1), 0, 10000, 1),
        }));

      this.lastSyncAtIso = new Date().toISOString();
      this.lastSyncStatus = 'ok';
      this.lastSyncMessage = `Synced ${items.length} spare part SKUs from ${cfg.provider} (${latencyMs}ms)`;
      return { ok: true, items, latencyMs };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.lastSyncAtIso = new Date().toISOString();
      this.lastSyncStatus = 'error';
      this.lastSyncMessage = msg;
      return { ok: false, items: [], error: msg };
    }
  }
}

export const liveCmmsConnector = new LiveCmmsConnector();
