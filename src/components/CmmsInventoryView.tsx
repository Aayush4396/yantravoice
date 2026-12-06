import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ClipboardList,
  Package,
  RotateCcw,
  AlertTriangle,
  ArrowRight,
  Lock,
  Link2,
  RefreshCw,
} from 'lucide-react';
import type { InventoryItem, WorkOrder, WorkOrderStatus } from '../shared/types.ts';

interface CmmsConnectorStatus {
  configured: boolean;
  mode: 'live_cmms' | 'firestore_standalone';
  provider: string;
  endpointHost: string | null;
  authConfigured: boolean;
  lastSyncAtIso: string | null;
  lastSyncStatus: 'idle' | 'ok' | 'error';
  lastSyncMessage: string | null;
}

interface CmmsInventoryViewProps {
  workOrders: WorkOrder[];
  inventory: InventoryItem[];
  isPreviewMode: boolean;
  onAdvanceStatus: (orderId: string, currentStatus: WorkOrderStatus) => Promise<void>;
  onResetDemoData: () => Promise<void>;
}

export const CmmsInventoryView: React.FC<CmmsInventoryViewProps> = ({
  workOrders,
  inventory,
  isPreviewMode,
  onAdvanceStatus,
  onResetDemoData,
}) => {
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [updatingOrderId, setUpdatingOrderId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'ALL' | WorkOrderStatus>('ALL');
  const [cmmsStatus, setCmmsStatus] = useState<CmmsConnectorStatus | null>(null);
  const [syncingCmms, setSyncingCmms] = useState(false);
  const [cmmsSyncFeedback, setCmmsSyncFeedback] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/cmms/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: CmmsConnectorStatus | null) => {
        if (active && data) setCmmsStatus(data);
      })
      .catch(() => {
        // ignore if offline
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSyncLiveCmms = async () => {
    setSyncingCmms(true);
    setCmmsSyncFeedback(null);
    try {
      const res = await fetch('/api/cmms/inventory/sync', { method: 'POST' });
      const data = (await res.json()) as { ok?: boolean; items?: unknown[]; error?: string };
      if (res.ok && data.ok) {
        setCmmsSyncFeedback(`Synced ${data.items?.length ?? 0} spare part records from live CMMS.`);
      } else {
        setCmmsSyncFeedback(data.error || 'Live CMMS sync could not complete.');
      }
      const statusRes = await fetch('/api/cmms/status');
      if (statusRes.ok) {
        setCmmsStatus((await statusRes.json()) as CmmsConnectorStatus);
      }
    } catch {
      setCmmsSyncFeedback('Unable to reach server CMMS connector endpoint.');
    } finally {
      setSyncingCmms(false);
    }
  };

  const openCount = workOrders.filter((w) => w.status === 'Open').length;
  const inProgressCount = workOrders.filter((w) => w.status === 'In Progress').length;
  const resolvedCount = workOrders.filter((w) => w.status === 'Resolved').length;
  const outOfStockCount = inventory.filter((i) => i.quantity === 0).length;

  const filteredOrders =
    statusFilter === 'ALL' ? workOrders : workOrders.filter((w) => w.status === statusFilter);

  const handleAdvance = async (wo: WorkOrder) => {
    const id = wo.id || wo.orderNumber;
    setUpdatingOrderId(id);
    try {
      await onAdvanceStatus(id, wo.status);
      if (cmmsStatus?.configured) {
        const nextStatus: WorkOrderStatus =
          wo.status === 'Open' ? 'In Progress' : 'Resolved';
        await fetch(`/api/cmms/work-orders/${encodeURIComponent(wo.orderNumber)}/status`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: nextStatus }),
        }).catch(() => {
          // non-fatal background sync
        });
      }
    } finally {
      setUpdatingOrderId(null);
    }
  };

  const handleReset = async () => {
    setResetting(true);
    try {
      await onResetDemoData();
      setConfirmingReset(false);
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Header & Top Metrics */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#0F172A] dark:text-[#F8FAFC]">
            CMMS Work Orders &amp; Spare Parts
          </h1>
          <p className="text-sm text-[#475569] dark:text-[#94A3B8] mt-1">
            Live atomic maintenance ledger synchronized with voice confirmation staging.
          </p>
        </div>

        <div className="flex items-center gap-3">
          {confirmingReset ? (
            <div className="flex items-center gap-2 bg-white dark:bg-[#111827] border border-[#D97706]/50 rounded-lg px-3 py-1.5">
              <span className="text-xs text-[#D97706] font-medium">Reset 4-machine demo state?</span>
              <button
                type="button"
                disabled={resetting}
                onClick={handleReset}
                className="h-9 px-3 rounded-md bg-[#D97706] hover:bg-[#B45309] text-white text-xs font-medium transition-colors cursor-pointer"
              >
                {resetting ? 'Resetting…' : 'Confirm Reset'}
              </button>
              <button
                type="button"
                disabled={resetting}
                onClick={() => setConfirmingReset(false)}
                className="h-9 px-3 rounded-md border border-[#E2E8F0] dark:border-[#1E293B] text-xs font-medium text-[#475569] dark:text-[#CBD5E1] cursor-pointer"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmingReset(true)}
              className="h-11 px-4 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-white dark:bg-[#111827] hover:bg-[#F8FAFC] dark:hover:bg-[#1E293B]/60 text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC] inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-4 h-4 text-[#475569] dark:text-[#94A3B8]" />
              Reset Demo Plant Data
            </button>
          )}
        </div>
      </div>

      {/* Live External CMMS Bridge Strip */}
      <div className="bg-white dark:bg-[#111827] border border-[#E2E8F0] dark:border-[#1E293B] rounded-xl px-5 py-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <Link2
            className={`w-4 h-4 mt-0.5 shrink-0 ${
              cmmsStatus?.configured ? 'text-[#059669]' : 'text-[#64748B] dark:text-[#94A3B8]'
            }`}
          />
          <div>
            <div className="flex items-center gap-2 text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]">
              <span>
                {cmmsStatus?.configured
                  ? `Live CMMS Bridge Active (${cmmsStatus.provider.toUpperCase()} · ${cmmsStatus.endpointHost})`
                  : 'Firestore Standalone Mode (Live CMMS Adapter Ready)'}
              </span>
            </div>
            <p className="text-xs text-[#64748B] dark:text-[#94A3B8] mt-0.5">
              {cmmsStatus?.configured
                ? cmmsStatus.lastSyncMessage ||
                  'Confirmed work orders push automatically with Idempotency-Key protection.'
                : 'Supports SAP PM, IBM Maximo, MaintainX, UpKeep, and Generic REST via server env CMMS_BASE_URL + CMMS_API_TOKEN.'}
            </p>
            {cmmsSyncFeedback && (
              <p className="text-xs font-mono text-[#1D4ED8] dark:text-[#60A5FA] mt-1">
                {cmmsSyncFeedback}
              </p>
            )}
          </div>
        </div>
        {cmmsStatus?.configured && (
          <button
            type="button"
            disabled={syncingCmms}
            onClick={() => void handleSyncLiveCmms()}
            className="h-9 px-3.5 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B1120] hover:bg-[#E2E8F0]/60 dark:hover:bg-[#1E293B] text-xs font-medium text-[#0F172A] dark:text-[#F8FAFC] inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncingCmms ? 'animate-spin' : ''}`} />
            <span>{syncingCmms ? 'Syncing…' : 'Sync Live Stock'}</span>
          </button>
        )}
      </div>

      {/* Flat Hairline KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 bg-white dark:bg-[#111827] border border-[#E2E8F0] dark:border-[#1E293B] rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-[#E2E8F0] dark:divide-[#1E293B]">
        <div className="p-5">
          <span className="text-xs uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
            Open Orders
          </span>
          <p className="text-3xl font-semibold font-mono tabular-nums mt-1 text-[#0F172A] dark:text-[#F8FAFC]">
            {openCount}
          </p>
        </div>
        <div className="p-5">
          <span className="text-xs uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
            In Progress
          </span>
          <p className="text-3xl font-semibold font-mono tabular-nums mt-1 text-[#1D4ED8] dark:text-[#60A5FA]">
            {inProgressCount}
          </p>
        </div>
        <div className="p-5">
          <span className="text-xs uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
            Resolved
          </span>
          <p className="text-3xl font-semibold font-mono tabular-nums mt-1 text-[#059669]">
            {resolvedCount}
          </p>
        </div>
        <div className="p-5">
          <span className="text-xs uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
            Out-of-Stock SKUs
          </span>
          <p
            className={`text-3xl font-semibold font-mono tabular-nums mt-1 ${
              outOfStockCount > 0 ? 'text-[#DC2626]' : 'text-[#059669]'
            }`}
          >
            {outOfStockCount}
          </p>
        </div>
      </div>

      {/* Work Orders Table */}
      <section className="bg-white dark:bg-[#111827] border border-[#E2E8F0] dark:border-[#1E293B] rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E2E8F0] dark:border-[#1E293B] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <ClipboardList className="w-5 h-5 text-[#1D4ED8] dark:text-[#60A5FA]" />
            <h2 className="text-base font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
              Maintenance Work Orders &amp; Reorder Requests
            </h2>
          </div>
          <div className="flex items-center gap-1 border border-[#E2E8F0] dark:border-[#1E293B] rounded-lg p-1 bg-[#F8FAFC] dark:bg-[#0B1120]">
            {(['ALL', 'Open', 'In Progress', 'Resolved'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setStatusFilter(tab)}
                className={`px-3 h-8 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  statusFilter === tab
                    ? 'bg-white dark:bg-[#1E293B] text-[#0F172A] dark:text-white shadow-xs'
                    : 'text-[#64748B] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-white'
                }`}
              >
                {tab === 'ALL' ? 'All' : tab}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E2E8F0] dark:border-[#1E293B] text-[11px] font-mono uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8] bg-[#F8FAFC]/70 dark:bg-[#0B1120]/50">
                <th className="py-3 px-6">Order #</th>
                <th className="py-3 px-4">Asset · Fault</th>
                <th className="py-3 px-4">Part SKU · Bin</th>
                <th className="py-3 px-4">Type · Priority</th>
                <th className="py-3 px-4">Citation</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-6 text-right">Workflow Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#1E293B] text-sm">
              {filteredOrders.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 px-6 text-center text-[#64748B] dark:text-[#94A3B8]">
                    No work orders match this filter.
                  </td>
                </tr>
              ) : (
                filteredOrders.map((wo) => {
                  const id = wo.id || wo.orderNumber;
                  const isBusy = updatingOrderId === id;
                  return (
                    <tr
                      key={id}
                      className="hover:bg-[#F8FAFC] dark:hover:bg-[#1E293B]/30 transition-colors"
                    >
                      <td className="py-4 px-6 font-mono font-medium text-[#0F172A] dark:text-[#F8FAFC] whitespace-nowrap">
                        {wo.orderNumber}
                      </td>
                      <td className="py-4 px-4 whitespace-nowrap">
                        <div className="font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                          {wo.machineName}
                        </div>
                        <div className="text-xs font-mono text-[#64748B] dark:text-[#94A3B8] mt-0.5">
                          Fault {wo.faultCode}
                        </div>
                      </td>
                      <td className="py-4 px-4">
                        <div className="font-mono text-xs text-[#0F172A] dark:text-[#E2E8F0]">
                          {wo.partSku} · Qty {wo.qty}
                        </div>
                        <div className="text-xs text-[#64748B] dark:text-[#94A3B8] mt-0.5">
                          {wo.partName} · {wo.binLocation}
                        </div>
                      </td>
                      <td className="py-4 px-4 whitespace-nowrap">
                        <div
                          className={`text-xs font-medium ${
                            wo.orderType === 'reorder_request'
                              ? 'text-[#DC2626]'
                              : 'text-[#0F172A] dark:text-[#E2E8F0]'
                          }`}
                        >
                          {wo.orderType === 'reorder_request' ? 'Urgent Reorder' : 'Maintenance WO'}
                        </div>
                        <div className="text-xs font-mono text-[#64748B] dark:text-[#94A3B8] mt-0.5">
                          {wo.priority}
                        </div>
                      </td>
                      <td className="py-4 px-4 font-mono text-xs text-[#475569] dark:text-[#94A3B8] whitespace-nowrap">
                        {wo.sourceDocId} · {wo.sourcePageRef}
                      </td>
                      <td className="py-4 px-4 whitespace-nowrap">
                        <span
                          className={`text-xs font-mono font-medium ${
                            wo.status === 'Resolved'
                              ? 'text-[#059669]'
                              : wo.status === 'In Progress'
                                ? 'text-[#1D4ED8] dark:text-[#60A5FA]'
                                : 'text-[#D97706]'
                          }`}
                        >
                          {wo.status}
                        </span>
                      </td>
                      <td className="py-4 px-6 text-right whitespace-nowrap">
                        {wo.status === 'Open' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleAdvance(wo)}
                            className="h-10 px-3.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                          >
                            <span>{isBusy ? 'Updating…' : 'Start Work'}</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {wo.status === 'In Progress' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleAdvance(wo)}
                            className="h-10 px-3.5 rounded-lg bg-[#059669] hover:bg-[#047857] disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>{isBusy ? 'Saving…' : 'Mark Resolved'}</span>
                          </button>
                        )}
                        {wo.status === 'Resolved' && (
                          <span className="inline-flex items-center gap-1.5 text-xs font-mono text-[#64748B] dark:text-[#94A3B8]">
                            <Lock className="w-3.5 h-3.5" />
                            Locked
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Spare Parts Inventory Ledger */}
      <section className="bg-white dark:bg-[#111827] border border-[#E2E8F0] dark:border-[#1E293B] rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E2E8F0] dark:border-[#1E293B] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Package className="w-5 h-5 text-[#1D4ED8] dark:text-[#60A5FA]" />
            <h2 className="text-base font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
              Plant Stores Spare Parts Inventory
            </h2>
          </div>
          <span className="text-xs font-mono text-[#64748B] dark:text-[#94A3B8]">
            {isPreviewMode ? 'Local Preview Ledger' : 'Live Firestore Ledger'} · {inventory.length} SKUs
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E2E8F0] dark:border-[#1E293B] text-[11px] font-mono uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8] bg-[#F8FAFC]/70 dark:bg-[#0B1120]/50">
                <th className="py-3 px-6">SKU</th>
                <th className="py-3 px-4">Part Name</th>
                <th className="py-3 px-4">Assigned Asset</th>
                <th className="py-3 px-4">Bin</th>
                <th className="py-3 px-4 text-right">On Hand</th>
                <th className="py-3 px-4 text-right">Reorder At</th>
                <th className="py-3 px-4 text-right">Unit Cost (INR)</th>
                <th className="py-3 px-6 text-right">Availability</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#1E293B] text-sm">
              {inventory.map((item) => (
                <tr
                  key={item.sku}
                  className={
                    item.quantity === 0
                      ? 'bg-[#DC2626]/[0.04] dark:bg-[#DC2626]/[0.08]'
                      : 'hover:bg-[#F8FAFC] dark:hover:bg-[#1E293B]/30'
                  }
                >
                  <td className="py-4 px-6 font-mono font-medium text-[#0F172A] dark:text-[#F8FAFC] whitespace-nowrap">
                    {item.sku}
                  </td>
                  <td className="py-4 px-4 font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                    {item.name}
                  </td>
                  <td className="py-4 px-4 text-[#475569] dark:text-[#94A3B8]">
                    {item.machineName}
                  </td>
                  <td className="py-4 px-4 font-mono text-xs text-[#475569] dark:text-[#94A3B8]">
                    {item.binLocation}
                  </td>
                  <td
                    className={`py-4 px-4 text-right font-mono font-semibold tabular-nums ${
                      item.quantity === 0
                        ? 'text-[#DC2626]'
                        : item.quantity <= item.reorderLevel
                          ? 'text-[#D97706]'
                          : 'text-[#0F172A] dark:text-[#F8FAFC]'
                    }`}
                  >
                    {item.quantity}
                  </td>
                  <td className="py-4 px-4 text-right font-mono text-xs text-[#64748B] dark:text-[#94A3B8] tabular-nums">
                    {item.reorderLevel}
                  </td>
                  <td className="py-4 px-4 text-right font-mono text-xs text-[#475569] dark:text-[#CBD5E1] tabular-nums">
                    ₹{item.unitCostInr.toLocaleString('en-IN')}
                  </td>
                  <td className="py-4 px-6 text-right whitespace-nowrap">
                    {item.quantity === 0 ? (
                      <span className="inline-flex items-center gap-1.5 text-xs font-mono font-medium text-[#DC2626]">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        Out of Stock (Reorder Only)
                      </span>
                    ) : item.quantity <= item.reorderLevel ? (
                      <span className="text-xs font-mono font-medium text-[#D97706]">Low Stock</span>
                    ) : (
                      <span className="text-xs font-mono font-medium text-[#059669]">In Stock</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
