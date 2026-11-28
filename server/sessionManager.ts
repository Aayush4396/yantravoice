import type { CitationRef, WorkOrderDraft } from '../src/shared/types.ts';

export interface LiveSessionState {
  sessionId: string;
  languageCode: string;
  resumptionHandle: string | null;
  resumptionCount: number;
  goAwayCount: number;
  startedAtMs: number;
  lastActivityAtMs: number;
  activeMachine: string | null;
  activeFaultCode: string | null;
  recentCitations: string[];
  pendingDraftSummary: string | null;
}

export const IDLE_TIMEOUT_MS = 180_000; // 3 minutes idle auto-end
export const MAX_SESSION_MS = 1_800_000; // 30 minutes max continuous session cap

/**
 * Pure state machine managing Gemini Live 10-minute WebSocket rollover (`goAway`),
 * `sessionResumptionUpdate.newHandle` persistence, compact state-summary fallback
 * re-injection if handle expires, and idle/max-duration caps.
 */
export class LiveSessionLifecycle {
  private state: LiveSessionState;

  constructor(sessionId: string, languageCode: string, nowMs = Date.now()) {
    this.state = {
      sessionId,
      languageCode,
      resumptionHandle: null,
      resumptionCount: 0,
      goAwayCount: 0,
      startedAtMs: nowMs,
      lastActivityAtMs: nowMs,
      activeMachine: null,
      activeFaultCode: null,
      recentCitations: [],
      pendingDraftSummary: null,
    };
  }

  getState(): Readonly<LiveSessionState> {
    return this.state;
  }

  touch(nowMs = Date.now()): void {
    this.state.lastActivityAtMs = nowMs;
  }

  updateResumptionHandle(handle: string | undefined | null): void {
    if (typeof handle === 'string' && handle.trim().length > 0) {
      this.state.resumptionHandle = handle.trim();
    }
  }

  recordGoAway(): void {
    this.state.goAwayCount += 1;
  }

  recordReconnection(usedHandle: boolean): void {
    this.state.resumptionCount += 1;
    if (!usedHandle) {
      this.state.resumptionHandle = null;
    }
  }

  recordCitations(hits: CitationRef[]): void {
    if (hits.length === 0) return;
    const top = hits[0];
    this.state.activeMachine = top.machineName;
    this.state.activeFaultCode = top.faultCodes[0] ?? this.state.activeFaultCode;
    this.state.recentCitations = hits.slice(0, 3).map((h) => `${h.docId} (${h.pageRef})`);
  }

  recordDraft(draft: WorkOrderDraft | null): void {
    if (!draft) {
      this.state.pendingDraftSummary = null;
      return;
    }
    this.state.activeMachine = draft.machineName;
    this.state.activeFaultCode = draft.faultCode;
    this.state.pendingDraftSummary = `${draft.draftId}: ${draft.machineName} ${draft.faultCode} part ${draft.partSku} x${draft.qty} (${draft.orderType}, status=${draft.status})`;
  }

  /**
   * Checks whether session exceeded idle or max-duration guardrails.
   */
  checkTimeout(nowMs = Date.now()): { expired: boolean; reason?: string } {
    if (nowMs - this.state.startedAtMs >= MAX_SESSION_MS) {
      return {
        expired: true,
        reason: 'Reached 30-minute continuous session safety cap. Start a fresh voice session to continue.',
      };
    }
    if (nowMs - this.state.lastActivityAtMs >= IDLE_TIMEOUT_MS) {
      return {
        expired: true,
        reason: 'Session auto-ended after 3 minutes of shop-floor inactivity to conserve live audio tokens.',
      };
    }
    return { expired: false };
  }

  /**
   * Builds a compact context recovery summary used if sessionResumption handle expires
   * during a mid-shift reconnection.
   */
  buildFallbackRecoveryPrompt(): string {
    const parts: string[] = [
      '[SYSTEM CONTEXT RESTORE AFTER CONNECTION ROLLOVER — DO NOT REPEAT GREETING]',
      `Preferred language: ${this.state.languageCode}.`,
    ];
    if (this.state.activeMachine) {
      parts.push(`Active machine: ${this.state.activeMachine}.`);
    }
    if (this.state.activeFaultCode) {
      parts.push(`Active fault code: ${this.state.activeFaultCode}.`);
    }
    if (this.state.recentCitations.length > 0) {
      parts.push(`Previously cited documents: ${this.state.recentCitations.join(', ')}.`);
    }
    if (this.state.pendingDraftSummary) {
      parts.push(`Pending work order draft: ${this.state.pendingDraftSummary}.`);
    }
    parts.push('Continue seamlessly from the technician’s last turn.');
    return parts.join(' ');
  }
}
