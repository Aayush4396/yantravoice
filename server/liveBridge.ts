import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';
import {
  Behavior,
  FunctionResponseScheduling,
  Modality,
  Type,
  type FunctionDeclaration,
  type LiveServerMessage,
  type Session,
} from '@google/genai';
import type { WebSocket } from 'ws';
import type { WsClientMessage, WsServerMessage } from '../src/shared/types.ts';
import { estimateLiveSessionCostUsd } from '../src/shared/roi.ts';
import {
  getClientBundlesInPriorityOrder,
  getLiveModelCandidates,
  isGeminiConfigured,
  isVertexApiDisabledOrAuthError,
  type GeminiClientBundle,
} from './genaiClient.ts';
import { HybridRetrievalEngine } from './retrieval.ts';
import { CmmsDraftGuard } from './cmmsGuard.ts';
import { liveCmmsConnector } from './cmmsConnector.ts';
import { LiveSessionLifecycle } from './sessionManager.ts';

const YANTRA_VOICE_TOOLS: FunctionDeclaration[] = [
  {
    name: 'search_knowledge',
    description:
      'Search verified plant OEM manuals, historical CMMS tickets, and shift handover logs using hybrid exact-code and cross-language semantic retrieval. Always call this before diagnosing any fault, part SKU, or LOTO safety step.',
    behavior: Behavior.NON_BLOCKING,
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description:
            'Maintenance query including machine name, fault code (e.g. E-47, ALM-304, VFD-12, ERR-88), or symptoms.',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'check_inventory',
    description:
      'Check live spare parts inventory count and bin location in the plant stores ledger for a SKU or machine.',
    behavior: Behavior.NON_BLOCKING,
    parameters: {
      type: Type.OBJECT,
      properties: {
        skuOrMachine: {
          type: Type.STRING,
          description: 'Spare part SKU (e.g. SKU-HYD-47, SKU-BRG-08) or machine name.',
        },
      },
      required: ['skuOrMachine'],
    },
  },
  {
    name: 'stage_work_order',
    description:
      'Stage a single-use expiring CMMS Work Order (or Urgent Reorder Request if stock is 0) for technician read-back confirmation. NEVER commit without staging and verbal/button confirmation first.',
    behavior: Behavior.NON_BLOCKING,
    parameters: {
      type: Type.OBJECT,
      properties: {
        machineId: { type: Type.STRING, description: 'Machine ID (e.g. hydraulic-press-3)' },
        machineName: { type: Type.STRING, description: 'Machine name (e.g. Hydraulic Press 3)' },
        faultCode: { type: Type.STRING, description: 'Fault code (e.g. E-47, ALM-304, VFD-12, ERR-88)' },
        partSku: { type: Type.STRING, description: 'Verified spare part SKU (e.g. SKU-HYD-47)' },
        qty: { type: Type.INTEGER, description: 'Quantity of spare part needed (1-10)' },
        priority: {
          type: Type.STRING,
          description: 'Priority level: Normal, High, or Critical',
        },
        sourceDocId: { type: Type.STRING, description: 'Cited document ID from search_knowledge' },
        sourcePageRef: { type: Type.STRING, description: 'Cited page reference from search_knowledge' },
        notes: { type: Type.STRING, description: 'Concise fault diagnosis notes' },
      },
      required: ['faultCode', 'partSku'],
    },
  },
  {
    name: 'commit_work_order',
    description:
      'Atomically commit a previously staged work order draft AFTER the technician has explicitly confirmed the read-back details. Requires the exact draftId returned by stage_work_order.',
    behavior: Behavior.NON_BLOCKING,
    parameters: {
      type: Type.OBJECT,
      properties: {
        draftId: {
          type: Type.STRING,
          description: 'The exact draftId returned by stage_work_order.',
        },
      },
      required: ['draftId'],
    },
  },
];

function buildSystemInstruction(languageCode: string): string {
  const langLine =
    languageCode === 'auto'
      ? 'Automatically match the technician’s spoken language or code-switched dialect (such as Hindi/Hinglish, Tamil/Tanglish, Marathi, Indian English, or any other language they speak).'
      : `Respond in language preference "${languageCode}", while naturally accommodating code-switched technical terms (fault codes, SKUs, bin numbers) spoken by the technician.`;

  return [
    'You are YantraVoice, a calm, concise, hands-free factory-floor maintenance voice copilot running on a plant-issued industrial terminal and headset (personal mobile phones are prohibited on the shop floor).',
    langLine,
    'OPERATING RULES (STRICT):',
    '1. ALWAYS call search_knowledge before stating any machine diagnosis, part SKU, torque/pressure value, or LOTO safety step.',
    '2. STRICT GROUNDING: If search_knowledge returns noSourceFound=true, NEVER guess, improvise, or give generic troubleshooting. Clearly state that no verified plant manual or ticket was found for that asset/fault and advise escalating to the Shift Supervisor.',
    '3. RETRIEVED-ONLY SAFETY / LOTO RULE: Only state LOTO (lockout-tagout, depressurization, capacitor discharge, or thermal cooldown) instructions that appear verbatim in the lotoSteps array returned by search_knowledge. Never fabricate safety steps from memory. Always read retrieved LOTO steps BEFORE repair steps.',
    '4. ALWAYS cite the verified docId and pageRef naturally in your spoken response (e.g., "OEM Manual page 112" or "ticket WO-2231").',
    '5. TWO-STEP CMMS SAFETY: Always call check_inventory before confirming part availability. Then call stage_work_order to create a pending confirmation draft. Read back the machine, fault code, part SKU, bin location, quantity (or OUT OF STOCK reorder status), and draftId, and wait for explicit technician confirmation before calling commit_work_order.',
    '6. Keep every spoken response crisp, clear, and concise (under 45 seconds) so a technician wearing PPE in a high-noise plant bay can act immediately.',
  ].join('\n');
}

function safeSend(ws: WebSocket, payload: WsServerMessage): void {
  if (ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

interface PendingCommitCallback {
  resolve: (result: {
    success: boolean;
    orderNumber?: string;
    remainingStock?: number;
    error?: string;
  }) => void;
  timer: NodeJS.Timeout;
}

export function attachLiveWebSocket(ws: WebSocket, retrieval: HybridRetrievalEngine): void {
  let session: Session | null = null;
  let preferredBundle: GeminiClientBundle | null = null;
  let lifecycle: LiveSessionLifecycle | null = null;
  let cmmsGuard = new CmmsDraftGuard();
  let isConnecting = false;
  let isClosed = false;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let watchdogTimer: NodeJS.Timeout | null = null;
  const pendingCommits = new Map<string, PendingCommitCallback>();

  const cleanupTimers = () => {
    if (watchdogTimer) {
      clearInterval(watchdogTimer);
      watchdogTimer = null;
    }
    for (const [key, pending] of pendingCommits.entries()) {
      clearTimeout(pending.timer);
      pending.resolve({ success: false, error: 'Session closed before commit settled.' });
      pendingCommits.delete(key);
    }
  };

  const closeGeminiSession = () => {
    if (session) {
      try {
        session.close();
      } catch {
        // ignore close race
      }
      session = null;
    }
  };

  const sendToolResp = (
    activeSession: Session | null,
    id: string,
    name: string,
    response: Record<string, unknown>,
    scheduling: FunctionResponseScheduling = FunctionResponseScheduling.WHEN_IDLE
  ) => {
    if (!activeSession) return;
    try {
      activeSession.sendToolResponse({
        functionResponses: [
          {
            id,
            name,
            response,
            scheduling,
          },
        ],
      });
    } catch (err) {
      safeSend(ws, {
        type: 'session_notice',
        level: 'warning',
        message: `Tool response delivery warning for ${name}: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  };

  const executeCommitThroughClient = async (
    draftId: string,
    callId: string
  ): Promise<{
    success: boolean;
    orderNumber?: string;
    remainingStock?: number;
    orderType?: 'maintenance' | 'reorder_request';
    partSku?: string;
    error?: string;
  }> => {
    const prep = cmmsGuard.prepareCommit(draftId, callId);
    if (prep.status === 'already_committed') {
      return {
        success: true,
        orderNumber: prep.orderNumber,
        remainingStock: prep.remainingStock,
      };
    }
    if (prep.status === 'rejected' || !prep.draft || !prep.orderNumber) {
      return { success: false, error: prep.reason || 'Commit rejected by CMMS guard.' };
    }

    const commitKey = `${draftId}:${callId}`;
    const resultPromise = new Promise<{
      success: boolean;
      orderNumber?: string;
      remainingStock?: number;
      error?: string;
    }>((resolve) => {
      const timer = setTimeout(() => {
        pendingCommits.delete(commitKey);
        resolve({
          success: false,
          error: 'Timed out waiting for Firestore transaction confirmation from terminal.',
        });
      }, 15_000);
      pendingCommits.set(commitKey, { resolve, timer });
    });

    safeSend(ws, {
      type: 'commit_command',
      draft: prep.draft,
      orderNumber: prep.orderNumber,
      callId,
    });

    const outcome = await resultPromise;
    if (outcome.success) {
      const finalOrder = outcome.orderNumber || prep.orderNumber;
      const finalStock =
        typeof outcome.remainingStock === 'number'
          ? outcome.remainingStock
          : prep.draft.orderType === 'maintenance'
            ? Math.max(0, prep.draft.availableStock - prep.draft.qty)
            : prep.draft.availableStock;
      cmmsGuard.recordCommitSuccess(draftId, callId, finalOrder, finalStock);
      lifecycle?.recordDraft(null);
      safeSend(ws, {
        type: 'work_order_committed',
        draftId,
        orderNumber: finalOrder,
        orderType: prep.draft.orderType,
        partSku: prep.draft.partSku,
        remainingStock: finalStock,
      });

      // Dual-write to external live CMMS (SAP PM / Maximo / MaintainX / UpKeep / Generic REST) if configured
      if (liveCmmsConnector.getStatus().configured) {
        const cmmsSync = await liveCmmsConnector.pushWorkOrder(prep.draft, finalOrder);
        if (cmmsSync.synced) {
          safeSend(ws, {
            type: 'session_notice',
            level: 'info',
            message: `Synced ${cmmsSync.externalOrderId || finalOrder} to live CMMS (${cmmsSync.provider}, ${cmmsSync.latencyMs ?? 0}ms).`,
          });
        } else {
          safeSend(ws, {
            type: 'session_notice',
            level: 'warning',
            message: `Saved ${finalOrder} in Firestore, but live CMMS push (${cmmsSync.provider}) failed: ${cmmsSync.error || 'unknown error'}`,
          });
        }
      }

      return {
        success: true,
        orderNumber: finalOrder,
        remainingStock: finalStock,
        orderType: prep.draft.orderType,
        partSku: prep.draft.partSku,
      };
    }
    return outcome;
  };

  const handleToolCalls = async (activeSession: Session, message: LiveServerMessage) => {
    const calls = message.toolCall?.functionCalls ?? [];
    for (const call of calls) {
      const callId = call.id || `call-${crypto.randomBytes(4).toString('hex')}`;
      const callName = call.name || '';
      const args = (call.args && typeof call.args === 'object' ? call.args : {}) as Record<
        string,
        unknown
      >;
      const toolStart = performance.now();

      try {
        if (callName === 'search_knowledge') {
          const query = typeof args.query === 'string' ? args.query : '';
          const searchResult = await retrieval.search(query, 4);
          lifecycle?.recordCitations(searchResult.hits);

          safeSend(ws, {
            type: 'citations',
            hits: searchResult.hits,
            noSourceFound: searchResult.noSourceFound,
            toolLatencyMs: searchResult.toolLatencyMs,
          });
          safeSend(ws, {
            type: 'telemetry',
            toolLatencyMs: searchResult.toolLatencyMs,
          });

          sendToolResp(activeSession, callId, callName, {
            noSourceFound: searchResult.noSourceFound,
            reason: searchResult.reason ?? null,
            toolLatencyMs: searchResult.toolLatencyMs,
            hits: searchResult.hits.map((h) => ({
              docId: h.docId,
              title: h.title,
              sourceType: h.sourceType,
              pageRef: h.pageRef,
              machineName: h.machineName,
              faultCodes: h.faultCodes,
              partSkus: h.partSkus,
              lotoSteps: h.lotoSteps,
              excerpt: h.excerpt,
              score: h.score,
            })),
          });
        } else if (callName === 'check_inventory') {
          const skuOrMachine =
            typeof args.skuOrMachine === 'string' ? args.skuOrMachine : '';
          const invResult = cmmsGuard.checkInventory(skuOrMachine);
          const toolMs = Math.max(1, Math.round(performance.now() - toolStart));
          safeSend(ws, { type: 'telemetry', toolLatencyMs: toolMs });

          sendToolResp(activeSession, callId, callName, {
            found: invResult.found,
            item: invResult.item ?? null,
            note: invResult.found
              ? invResult.item!.quantity === 0
                ? 'OUT_OF_STOCK: 0 units available. Do not promise stock; offer an Urgent Reorder Request.'
                : `IN_STOCK: ${invResult.item!.quantity} units available in ${invResult.item!.binLocation}.`
              : 'SKU not found in plant stores ledger.',
          });
        } else if (callName === 'stage_work_order') {
          const staged = cmmsGuard.stageWorkOrder({
            callId,
            machineId: typeof args.machineId === 'string' ? args.machineId : undefined,
            machineName: typeof args.machineName === 'string' ? args.machineName : undefined,
            faultCode: typeof args.faultCode === 'string' ? args.faultCode : 'GEN-00',
            partSku: typeof args.partSku === 'string' ? args.partSku : '',
            qty: typeof args.qty === 'number' ? args.qty : 1,
            priority: typeof args.priority === 'string' ? args.priority : 'High',
            sourceDocId: typeof args.sourceDocId === 'string' ? args.sourceDocId : 'PLANT-KB',
            sourcePageRef: typeof args.sourcePageRef === 'string' ? args.sourcePageRef : 'p.1',
            notes: typeof args.notes === 'string' ? args.notes : undefined,
          });
          const toolMs = Math.max(1, Math.round(performance.now() - toolStart));
          safeSend(ws, { type: 'telemetry', toolLatencyMs: toolMs });

          if (staged.ok && staged.draft) {
            lifecycle?.recordDraft(staged.draft);
            safeSend(ws, { type: 'draft_staged', draft: staged.draft });
            sendToolResp(activeSession, callId, callName, {
              ok: true,
              draftId: staged.draft.draftId,
              orderType: staged.draft.orderType,
              availableStock: staged.draft.availableStock,
              binLocation: staged.draft.binLocation,
              shortfallReason: staged.draft.shortfallReason ?? null,
              readBackInstruction: staged.readBackPrompt,
            });
          } else {
            sendToolResp(activeSession, callId, callName, {
              ok: false,
              error: staged.error || 'Failed to stage draft.',
            });
          }
        } else if (callName === 'commit_work_order') {
          const draftId = typeof args.draftId === 'string' ? args.draftId : '';
          const outcome = await executeCommitThroughClient(draftId, callId);
          const toolMs = Math.max(1, Math.round(performance.now() - toolStart));
          safeSend(ws, { type: 'telemetry', toolLatencyMs: toolMs });

          sendToolResp(activeSession, callId, callName, {
            ok: outcome.success,
            orderNumber: outcome.orderNumber ?? null,
            remainingStock: outcome.remainingStock ?? null,
            orderType: outcome.orderType ?? null,
            error: outcome.error ?? null,
          });
        } else {
          sendToolResp(activeSession, callId, callName, {
            ok: false,
            error: `Unsupported tool: ${callName}`,
          });
        }
      } catch (err) {
        sendToolResp(activeSession, callId, callName, {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  };

  const connectLiveSession = async (isReconnect = false) => {
    if (isConnecting || isClosed || !lifecycle) return;
    if (!isGeminiConfigured()) {
      safeSend(ws, {
        type: 'session_notice',
        level: 'error',
        message: 'Server Gemini credentials are not configured. Set GEMINI_API_KEY or Vertex AI ADC.',
      });
      return;
    }

    isConnecting = true;
    closeGeminiSession();

    const state = lifecycle.getState();
    const resumptionHandle = isReconnect ? state.resumptionHandle ?? undefined : undefined;
    const candidateBundles = preferredBundle
      ? [preferredBundle]
      : getClientBundlesInPriorityOrder();

    let lastError: unknown = null;
    let vertexFallbackReason: string | null = null;

    try {
      for (let bIdx = 0; bIdx < candidateBundles.length; bIdx += 1) {
        const bundle = candidateBundles[bIdx];
        const modelCandidates = getLiveModelCandidates(bundle.liveModel);

        for (const liveModel of modelCandidates) {
          let isCurrentCandidateActive = false;

          try {
            const liveSession = await bundle.liveClient.live.connect({
              model: liveModel,
              config: {
                responseModalities: [Modality.AUDIO],
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: { voiceName: 'Kore' },
                  },
                },
                systemInstruction: buildSystemInstruction(state.languageCode),
                tools: [{ functionDeclarations: YANTRA_VOICE_TOOLS }],
                inputAudioTranscription: {},
                outputAudioTranscription: {},
                contextWindowCompression: { slidingWindow: {} },
                sessionResumption: resumptionHandle ? { handle: resumptionHandle } : {},
              },
              callbacks: {
                onmessage: (message: LiveServerMessage) => {
                  if (isClosed) return;
                  lifecycle?.touch();

                  // Persist latest session resumption handle for seamless 10-min rollover
                  const handleUpdate = (
                    message as unknown as {
                      sessionResumptionUpdate?: { newHandle?: string; resumable?: boolean };
                    }
                  ).sessionResumptionUpdate;
                  if (handleUpdate?.newHandle) {
                    lifecycle?.updateResumptionHandle(handleUpdate.newHandle);
                  }

                  // Handle graceful ~10-min WebSocket rollover (`goAway`)
                  const goAway = (message as unknown as { goAway?: { timeLeft?: string } }).goAway;
                  if (goAway) {
                    lifecycle?.recordGoAway();
                    safeSend(ws, {
                      type: 'telemetry',
                      goAwayCount: lifecycle?.getState().goAwayCount ?? 1,
                    });
                    safeSend(ws, {
                      type: 'session_notice',
                      level: 'info',
                      message:
                        'Live connection rollover requested by server (goAway). Resuming seamlessly…',
                    });
                    void connectLiveSession(true);
                    return;
                  }

                  // Usage / token telemetry
                  const usage = (
                    message as unknown as {
                      usageMetadata?: {
                        promptTokenCount?: number;
                        responseTokenCount?: number;
                      };
                    }
                  ).usageMetadata;
                  if (usage) {
                    if (typeof usage.promptTokenCount === 'number') {
                      totalInputTokens = Math.max(totalInputTokens, usage.promptTokenCount);
                    }
                    if (typeof usage.responseTokenCount === 'number') {
                      totalOutputTokens = Math.max(totalOutputTokens, usage.responseTokenCount);
                    }
                    safeSend(ws, {
                      type: 'telemetry',
                      inputTokens: totalInputTokens,
                      outputTokens: totalOutputTokens,
                      estimatedCostUsd: estimateLiveSessionCostUsd(
                        totalInputTokens,
                        totalOutputTokens
                      ),
                    });
                  }

                  // Server content: 24 kHz PCM audio, transcriptions, barge-in interruption
                  const content = message.serverContent;
                  if (content?.interrupted) {
                    safeSend(ws, { type: 'interrupted', serverTsMs: Date.now() });
                  }
                  if (content?.inputTranscription?.text) {
                    safeSend(ws, {
                      type: 'input_transcript',
                      text: content.inputTranscription.text,
                    });
                  }
                  if (content?.outputTranscription?.text) {
                    safeSend(ws, {
                      type: 'output_transcript',
                      text: content.outputTranscription.text,
                    });
                  }
                  for (const part of content?.modelTurn?.parts ?? []) {
                    if (part.inlineData?.data) {
                      safeSend(ws, { type: 'audio', data: part.inlineData.data });
                    }
                  }
                  if (content?.turnComplete) {
                    safeSend(ws, { type: 'turn_complete' });
                  }

                  // Non-blocking tool calls
                  if (message.toolCall?.functionCalls?.length) {
                    void handleToolCalls(liveSession, message);
                  }
                },
                onerror: (err: unknown) => {
                  if (isClosed || !isCurrentCandidateActive) return;
                  const errObj = err as { message?: string; error?: { message?: string } } | null;
                  const msg =
                    err instanceof Error
                      ? err.message
                      : errObj?.message || errObj?.error?.message || 'Live transport error';
                  safeSend(ws, {
                    type: 'session_notice',
                    level: 'warning',
                    message: `Live audio transport notice: ${msg}`,
                  });
                },
                onclose: () => {
                  if (isClosed || isConnecting || !isCurrentCandidateActive) return;
                  // Unexpected drop: attempt graceful resumption if session is still active
                  if (lifecycle && !lifecycle.checkTimeout().expired && session === liveSession) {
                    safeSend(ws, {
                      type: 'session_notice',
                      level: 'info',
                      message:
                        'Live connection closed unexpectedly. Reconnecting with session state…',
                    });
                    void connectLiveSession(true);
                  }
                },
              },
            });

            isCurrentCandidateActive = true;
            session = liveSession;
            preferredBundle = bundle;

            if (isReconnect) {
              lifecycle.recordReconnection(Boolean(resumptionHandle));
              safeSend(ws, {
                type: 'telemetry',
                resumptionCount: lifecycle.getState().resumptionCount,
                goAwayCount: lifecycle.getState().goAwayCount,
              });
              // If handle wasn't available, inject compact state summary so context survives cleanly
              if (!resumptionHandle) {
                liveSession.sendClientContent({
                  turns: [
                    {
                      role: 'user',
                      parts: [{ text: lifecycle.buildFallbackRecoveryPrompt() }],
                    },
                  ],
                  turnComplete: false,
                });
              }
              safeSend(ws, {
                type: 'session_notice',
                level: 'info',
                message: resumptionHandle
                  ? `Session resumed seamlessly with server handle (#${lifecycle.getState().resumptionCount}).`
                  : `Session reconnected with compact state restore (#${lifecycle.getState().resumptionCount}).`,
              });
            } else {
              safeSend(ws, {
                type: 'session_ready',
                sessionId: state.sessionId,
                model: liveModel,
                authMode: bundle.authMode,
              });
              if (vertexFallbackReason && bundle.authMode === 'api_key') {
                safeSend(ws, {
                  type: 'session_notice',
                  level: 'info',
                  message: `Connected via Gemini API key (${liveModel}) after Vertex AI fallback: ${vertexFallbackReason}`,
                });
              }
            }
            return;
          } catch (err) {
            lastError = err;
            if (bundle.authMode === 'vertex_adc' && isVertexApiDisabledOrAuthError(err)) {
              vertexFallbackReason =
                err instanceof Error ? err.message : String(err ?? 'Vertex AI unavailable');
              break; // Skip remaining Vertex models and fall back to next credential bundle
            }
          }
        }
      }

      // All candidate bundles and models failed
      if (isReconnect && resumptionHandle) {
        lifecycle.updateResumptionHandle(null);
        isConnecting = false;
        await connectLiveSession(true);
        return;
      }

      const rawMessage = lastError instanceof Error ? lastError.message : String(lastError ?? 'Unknown error');
      const project = process.env.GOOGLE_CLOUD_PROJECT;
      const actionableMessage = isVertexApiDisabledOrAuthError(lastError)
        ? `Vertex AI / Agent Platform API is not enabled${project ? ` on project "${project}"` : ''}. Enable Vertex AI API in Google Cloud Console, or set GOOGLE_GENAI_USE_VERTEXAI=false in Settings > Secrets to use GEMINI_API_KEY. (${rawMessage})`
        : `Unable to establish Gemini Live session: ${rawMessage}`;

      safeSend(ws, {
        type: 'session_notice',
        level: 'error',
        message: actionableMessage,
      });
    } finally {
      isConnecting = false;
    }
  };

  ws.on('message', async (raw) => {
    let msg: WsClientMessage;
    try {
      msg = JSON.parse(raw.toString()) as WsClientMessage;
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return;

    if (msg.type === 'start_session') {
      const sessionId = `SES-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
      const lang = typeof msg.languageCode === 'string' ? msg.languageCode : 'auto';
      lifecycle = new LiveSessionLifecycle(sessionId, lang);
      cmmsGuard = new CmmsDraftGuard(
        Array.isArray(msg.inventorySnapshot) && msg.inventorySnapshot.length > 0
          ? msg.inventorySnapshot
          : undefined
      );
      totalInputTokens = 0;
      totalOutputTokens = 0;

      cleanupTimers();
      watchdogTimer = setInterval(() => {
        if (!lifecycle || isClosed) return;
        const status = lifecycle.checkTimeout();
        if (status.expired) {
          closeGeminiSession();
          safeSend(ws, {
            type: 'session_closed',
            reason: status.reason || 'Session timeout reached.',
          });
          cleanupTimers();
        }
      }, 15_000);

      await connectLiveSession(false);
    } else if (msg.type === 'audio') {
      if (session && typeof msg.data === 'string' && msg.data.length > 0) {
        lifecycle?.touch();
        try {
          session.sendRealtimeInput({
            audio: { data: msg.data, mimeType: 'audio/pcm;rate=16000' },
          });
        } catch {
          // ignore transient send errors during reconnect
        }
      }
    } else if (msg.type === 'audio_stream_end') {
      if (session) {
        lifecycle?.touch();
        try {
          session.sendRealtimeInput({ audioStreamEnd: true });
        } catch {
          // ignore transient send errors during reconnect
        }
      }
    } else if (msg.type === 'text_turn') {
      if (session && typeof msg.text === 'string' && msg.text.trim().length > 0) {
        lifecycle?.touch();
        try {
          session.sendClientContent({
            turns: [{ role: 'user', parts: [{ text: msg.text.trim() }] }],
            turnComplete: true,
          });
        } catch (err) {
          safeSend(ws, {
            type: 'session_notice',
            level: 'warning',
            message: `Could not send text turn: ${err instanceof Error ? err.message : String(err)}`,
          });
        }
      }
    } else if (msg.type === 'inventory_sync') {
      if (Array.isArray(msg.inventorySnapshot)) {
        cmmsGuard.syncInventory(msg.inventorySnapshot);
      }
    } else if (msg.type === 'commit_result') {
      const key = `${msg.draftId}:${msg.callId}`;
      const pending = pendingCommits.get(key);
      if (pending) {
        clearTimeout(pending.timer);
        pendingCommits.delete(key);
        pending.resolve({
          success: Boolean(msg.success),
          orderNumber: msg.orderNumber,
          remainingStock: msg.remainingStock,
          error: msg.error,
        });
      }
    } else if (msg.type === 'cancel_draft') {
      if (typeof msg.draftId === 'string') {
        cmmsGuard.cancelDraft(msg.draftId);
        lifecycle?.recordDraft(null);
        safeSend(ws, { type: 'draft_cancelled', draftId: msg.draftId });
        if (session) {
          try {
            session.sendClientContent({
              turns: [
                {
                  role: 'user',
                  parts: [
                    {
                      text: `[OPERATOR ACTION] Technician cancelled draft ${msg.draftId} on the terminal screen. Acknowledge briefly.`,
                    },
                  ],
                },
              ],
              turnComplete: true,
            });
          } catch {
            // ignore
          }
        }
      }
    } else if (msg.type === 'manual_confirm_draft') {
      if (typeof msg.draftId === 'string') {
        const callId = `ui-confirm-${crypto.randomBytes(3).toString('hex')}`;
        const outcome = await executeCommitThroughClient(msg.draftId, callId);
        if (outcome.success && session) {
          try {
            session.sendClientContent({
              turns: [
                {
                  role: 'user',
                  parts: [
                    {
                      text: `[OPERATOR ACTION] Technician tapped Confirm on terminal for draft ${msg.draftId}. Work order ${outcome.orderNumber} has been committed (remaining stock: ${outcome.remainingStock}). Confirm briefly by voice.`,
                    },
                  ],
                },
              ],
              turnComplete: true,
            });
          } catch {
            // ignore
          }
        } else if (!outcome.success) {
          safeSend(ws, {
            type: 'session_notice',
            level: 'error',
            message: outcome.error || 'Could not commit work order draft.',
          });
        }
      }
    } else if (msg.type === 'simulate_goaway') {
      if (lifecycle) {
        lifecycle.recordGoAway();
        safeSend(ws, {
          type: 'telemetry',
          goAwayCount: lifecycle.getState().goAwayCount,
        });
        safeSend(ws, {
          type: 'session_notice',
          level: 'info',
          message: 'Simulated 10-minute goAway rollover triggered. Reconnecting live session…',
        });
        await connectLiveSession(true);
      }
    } else if (msg.type === 'stop_session') {
      cleanupTimers();
      closeGeminiSession();
      safeSend(ws, { type: 'session_closed', reason: 'Ended by technician.' });
    }
  });

  ws.on('close', () => {
    isClosed = true;
    cleanupTimers();
    closeGeminiSession();
  });
}
