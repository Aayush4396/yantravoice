import React, { useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  AudioWaveform,
  Mic,
  ClipboardList,
  BookOpen,
  Calculator,
  Moon,
  Sun,
  LogOut,
  AlertTriangle,
} from 'lucide-react';
import {
  INITIAL_INVENTORY_SEED,
  INITIAL_WORK_ORDERS_SEED,
} from '../server/corpus.ts';
import {
  advanceWorkOrderStatus,
  auth,
  commitWorkOrderTransaction,
  ensureWorkspaceSeeded,
  isFirebaseConfigured,
  resetDemoPlantData,
  saveInteractionLog,
  signOutTerminal,
  subscribeInteractionLogs,
  subscribeInventory,
  subscribeWorkOrders,
} from './firebase.ts';
import { computeInventoryStatus } from './shared/sanitize.ts';
import type {
  InteractionLog,
  InventoryItem,
  WorkOrder,
  WorkOrderDraft,
  WorkOrderStatus,
} from './shared/types.ts';
import { SignInView } from './components/SignInView.tsx';
import { VoiceDeskView } from './components/VoiceDeskView.tsx';
import { CmmsInventoryView } from './components/CmmsInventoryView.tsx';
import { KnowledgeBaseView } from './components/KnowledgeBaseView.tsx';
import { RoiSimulatorView } from './components/RoiSimulatorView.tsx';

type NavTab = 'voice' | 'cmms' | 'kb' | 'roi';

function buildLocalPreviewInventory(): InventoryItem[] {
  return INITIAL_INVENTORY_SEED.map((item) => ({
    ...item,
    userId: 'preview-terminal',
    status: computeInventoryStatus(item.quantity, item.reorderLevel),
  }));
}

function buildLocalPreviewWorkOrders(): WorkOrder[] {
  return INITIAL_WORK_ORDERS_SEED.map((wo) => ({
    ...wo,
    id: wo.orderNumber,
    userId: 'preview-terminal',
  }));
}

export function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [previewMode, setPreviewMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('preview') === '1';
  });
  const [activeTab, setActiveTab] = useState<NavTab>('voice');
  const [darkMode, setDarkMode] = useState<boolean>(false);

  const [inventory, setInventory] = useState<InventoryItem[]>(buildLocalPreviewInventory);
  const [workOrders, setWorkOrders] = useState<WorkOrder[]>(buildLocalPreviewWorkOrders);
  const [interactionLogs, setInteractionLogs] = useState<InteractionLog[]>([]);
  const [syncError, setSyncError] = useState<string | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [darkMode]);

  useEffect(() => {
    if (!auth) {
      setAuthReady(true);
      return;
    }
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
      if (firebaseUser) {
        setPreviewMode(false);
      }
    });
    return unsub;
  }, []);

  // Attach real-time Firestore listeners only when authenticated
  useEffect(() => {
    if (!authReady || !user) return;
    let active = true;
    let unsubInv: (() => void) | null = null;
    let unsubWo: (() => void) | null = null;
    let unsubLogs: (() => void) | null = null;

    setSyncError(null);

    ensureWorkspaceSeeded(user.uid)
      .then(() => {
        if (!active) return;
        unsubInv = subscribeInventory(
          user.uid,
          (items) => setInventory(items),
          (err) => setSyncError(err.message)
        );
        unsubWo = subscribeWorkOrders(
          user.uid,
          (orders) => setWorkOrders(orders),
          (err) => setSyncError(err.message)
        );
        unsubLogs = subscribeInteractionLogs(
          user.uid,
          (logs) => setInteractionLogs(logs),
          (err) => setSyncError(err.message)
        );
      })
      .catch((err) => {
        if (!active) return;
        setSyncError(err instanceof Error ? err.message : String(err));
      });

    return () => {
      active = false;
      unsubInv?.();
      unsubWo?.();
      unsubLogs?.();
    };
  }, [authReady, user]);

  const handleCommitWorkOrder = async (
    draft: WorkOrderDraft,
    orderNumber: string
  ): Promise<{ orderNumber: string; remainingStock: number }> => {
    if (user) {
      return commitWorkOrderTransaction(user.uid, draft, orderNumber);
    }

    // Local preview mode fallback (explicitly non-persisted)
    let remainingStock = draft.availableStock;
    if (draft.orderType === 'maintenance') {
      setInventory((prev) =>
        prev.map((item) => {
          if (item.sku !== draft.partSku) return item;
          const nextQty = Math.max(0, item.quantity - draft.qty);
          remainingStock = nextQty;
          return {
            ...item,
            quantity: nextQty,
            status: computeInventoryStatus(nextQty, item.reorderLevel),
          };
        })
      );
    }
    const localWo: WorkOrder = {
      id: orderNumber,
      userId: 'preview-terminal',
      orderNumber,
      draftId: draft.draftId,
      machineId: draft.machineId,
      machineName: draft.machineName,
      faultCode: draft.faultCode,
      partSku: draft.partSku,
      partName: draft.partName,
      binLocation: draft.binLocation,
      qty: draft.qty,
      priority: draft.priority,
      status: 'Open',
      orderType: draft.orderType,
      sourceDocId: draft.sourceDocId,
      sourcePageRef: draft.sourcePageRef,
      notes: draft.notes,
    };
    setWorkOrders((prev) => [localWo, ...prev]);
    return { orderNumber, remainingStock };
  };

  const handleAdvanceStatus = async (orderId: string, currentStatus: WorkOrderStatus) => {
    if (user) {
      await advanceWorkOrderStatus(user.uid, orderId, currentStatus);
      return;
    }
    const next: WorkOrderStatus =
      currentStatus === 'Open'
        ? 'In Progress'
        : currentStatus === 'In Progress'
          ? 'Resolved'
          : 'Resolved';
    setWorkOrders((prev) =>
      prev.map((wo) => ((wo.id || wo.orderNumber) === orderId ? { ...wo, status: next } : wo))
    );
  };

  const handleResetDemoData = async () => {
    if (user) {
      await resetDemoPlantData(user.uid);
      return;
    }
    setInventory(buildLocalPreviewInventory());
    setWorkOrders(buildLocalPreviewWorkOrders());
    setInteractionLogs([]);
  };

  const handleLogInteraction = async (
    log: Omit<InteractionLog, 'id' | 'userId' | 'createdAt' | 'updatedAt'>
  ) => {
    if (user) {
      await saveInteractionLog(user.uid, log);
      return;
    }
    setInteractionLogs((prev) => [
      { ...log, id: log.sessionId, userId: 'preview-terminal' },
      ...prev,
    ]);
  };

  const handleSignOut = async () => {
    if (user) {
      await signOutTerminal();
    }
    setPreviewMode(false);
    setActiveTab('voice');
  };

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] dark:bg-[#0B1120] text-sm font-mono text-[#64748B]">
        Initializing YantraVoice Plant Terminal…
      </div>
    );
  }

  if (!user && !previewMode) {
    return (
      <SignInView
        darkMode={darkMode}
        onToggleDark={() => setDarkMode((d) => !d)}
        onEnterPreview={() => setPreviewMode(true)}
      />
    );
  }

  const navItems: Array<{ key: NavTab; label: string; icon: React.ReactNode }> = [
    { key: 'voice', label: 'Voice Desk', icon: <Mic className="w-4 h-4" /> },
    { key: 'cmms', label: 'CMMS & Inventory', icon: <ClipboardList className="w-4 h-4" /> },
    { key: 'kb', label: 'Knowledge Base', icon: <BookOpen className="w-4 h-4" /> },
    { key: 'roi', label: 'ROI Simulator', icon: <Calculator className="w-4 h-4" /> },
  ];

  return (
    <div className="min-h-screen bg-[#F8FAFC] dark:bg-[#0B1120] text-[#0F172A] dark:text-[#F8FAFC] flex flex-col">
      {/* Minimalist Top Plant Terminal Header */}
      <header className="sticky top-0 z-20 bg-white/95 dark:bg-[#111827]/95 backdrop-blur-xs border-b border-[#E2E8F0] dark:border-[#1E293B]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 shrink-0">
            <div className="w-9 h-9 rounded-lg bg-[#1D4ED8] text-white flex items-center justify-center">
              <AudioWaveform className="w-5 h-5" />
            </div>
            <div>
              <span className="font-semibold text-base tracking-tight block leading-none">
                YantraVoice
              </span>
              <span className="text-[11px] font-mono text-[#64748B] dark:text-[#94A3B8]">
                HMI-BAY-01 · {user ? 'FIRESTORE LIVE' : isFirebaseConfigured ? 'READ-ONLY PREVIEW' : 'LOCAL TERMINAL'}
              </span>
            </div>
          </div>

          <nav aria-label="Primary terminal navigation" className="hidden md:flex items-center gap-1">
            {navItems.map((item) => {
              const active = activeTab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setActiveTab(item.key)}
                  className={`h-11 px-4 rounded-lg text-sm font-medium inline-flex items-center gap-2 transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#1D4ED8] text-white'
                      : 'text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-white hover:bg-[#F8FAFC] dark:hover:bg-[#1E293B]/50'
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2">
            <span className="hidden lg:inline text-xs font-mono text-[#64748B] dark:text-[#94A3B8] mr-1">
              {user ? user.displayName || user.email : 'Preview Operator'}
            </span>
            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              aria-label="Toggle dark mode"
              className="h-10 w-10 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] flex items-center justify-center text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-white cursor-pointer"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="h-10 px-3 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] text-xs font-medium text-[#475569] dark:text-[#CBD5E1] hover:text-[#0F172A] dark:hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{user ? 'Sign Out' : 'Exit Preview'}</span>
            </button>
          </div>
        </div>

        {/* Tablet/Compact Navigation Row */}
        <div className="md:hidden border-t border-[#E2E8F0] dark:border-[#1E293B] px-3 py-2 flex items-center gap-1 overflow-x-auto">
          {navItems.map((item) => {
            const active = activeTab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setActiveTab(item.key)}
                className={`h-10 px-3.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 shrink-0 cursor-pointer ${
                  active
                    ? 'bg-[#1D4ED8] text-white'
                    : 'text-[#475569] dark:text-[#94A3B8]'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </header>

      {/* Optional Preview / Firestore Sync Banner */}
      {!user && previewMode && (
        <div className="bg-[#1D4ED8]/[0.06] dark:bg-[#1D4ED8]/15 border-b border-[#1D4ED8]/20">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-2 text-xs font-mono text-[#1D4ED8] dark:text-[#93C5FD] flex flex-wrap items-center justify-between gap-2">
            <span>
              {isFirebaseConfigured
                ? 'Terminal Preview Mode · Hybrid KB search & 30-query eval are live; sign in with Google to persist CMMS writes to Firestore.'
                : 'Local Terminal Mode · Live Voice, 85 dB clips, Hybrid KB & 30-query eval are active (in-memory CMMS ledger; add VITE_FIREBASE_* to sync Firestore).'}
            </span>
            {isFirebaseConfigured && (
              <button
                type="button"
                onClick={() => setPreviewMode(false)}
                className="underline font-semibold cursor-pointer"
              >
                Switch to Google Sign-In
              </button>
            )}
          </div>
        </div>
      )}

      {syncError && (
        <div className="bg-[#DC2626]/10 border-b border-[#DC2626]/30">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-2.5 text-xs text-[#DC2626] flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span className="font-mono break-all">Firestore sync notice: {syncError}</span>
          </div>
        </div>
      )}

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8">
        <div className={activeTab === 'voice' ? '' : 'hidden'}>
          <VoiceDeskView
            inventory={inventory}
            isPreviewMode={!user}
            onCommitWorkOrder={handleCommitWorkOrder}
            onLogInteraction={handleLogInteraction}
          />
        </div>
        {activeTab === 'cmms' && (
          <CmmsInventoryView
            workOrders={workOrders}
            inventory={inventory}
            isPreviewMode={!user}
            onAdvanceStatus={handleAdvanceStatus}
            onResetDemoData={handleResetDemoData}
          />
        )}
        {activeTab === 'kb' && <KnowledgeBaseView />}
        {activeTab === 'roi' && <RoiSimulatorView interactionLogs={interactionLogs} />}
      </main>
    </div>
  );
}

export default App;
