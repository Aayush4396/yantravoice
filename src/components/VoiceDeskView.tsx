import React, { useEffect, useRef, useState } from 'react';
import {
  Mic,
  MicOff,
  Square,
  Volume2,
  VolumeX,
  Upload,
  Radio,
  ShieldAlert,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  RefreshCw,
  Send,
  SlidersHorizontal,
  FileAudio,
} from 'lucide-react';
import {
  SUPPORTED_LANGUAGES,
  type CitationRef,
  type InteractionLog,
  type InteractionOutcome,
  type InventoryItem,
  type SessionTelemetry,
  type TranscriptEntry,
  type WorkOrderDraft,
  type WsClientMessage,
  type WsServerMessage,
} from '../shared/types.ts';
import { VoiceAudioEngine, type RecordedClip } from '../utils/audioEngine.ts';

interface VoiceDeskViewProps {
  inventory: InventoryItem[];
  isPreviewMode: boolean;
  onCommitWorkOrder: (
    draft: WorkOrderDraft,
    orderNumber: string
  ) => Promise<{ orderNumber: string; remainingStock: number }>;
  onLogInteraction: (
    log: Omit<InteractionLog, 'id' | 'userId' | 'createdAt' | 'updatedAt'>
  ) => Promise<void>;
}

const QUICK_SHOPFLOOR_TURNS = [
  {
    label: 'Press 3 E-47 (Hinglish)',
    text: 'Hydraulic Press 3 mein E-47 error aa raha hai, pressure gir raha hai. Kya LOTO safety aur spare part chahiye? Agar stock mein hai toh work order stage kar do.',
  },
  {
    label: 'CNC ALM-304 (Tamil)',
    text: 'CNC Spindle 2 la ALM-304 thermal overload alarm varuthu. Coolant strainer part SKU and stock check pannunga.',
  },
  {
    label: 'Conveyor VFD-12 (Out-of-Stock)',
    text: 'Conveyor Line B VFD-12 overcurrent trip ho gaya hai, drive bearing SKU-BRG-08 stock check karo aur work order stage karo.',
  },
  {
    label: 'Boiler 5 X-999 (Out-of-Corpus)',
    text: 'Boiler 5 mein fault X-999 aa raha hai, steam valve kaise reset karein?',
  },
];

export const VoiceDeskView: React.FC<VoiceDeskViewProps> = ({
  inventory,
  isPreviewMode,
  onCommitWorkOrder,
  onLogInteraction,
}) => {
  const [sessionState, setSessionState] = useState<'idle' | 'connecting' | 'live'>('idle');
  const [micState, setMicState] = useState<'idle' | 'requesting' | 'active' | 'error'>('idle');
  const [micError, setMicError] = useState<string | null>(null);
  const [languageCode, setLanguageCode] = useState<string>('auto');
  const [muted, setMuted] = useState<boolean>(false);
  const [noiseEnabled, setNoiseEnabled] = useState<boolean>(false);
  const [noiseLevel, setNoiseLevel] = useState<number>(0.35);
  const [showClipDrawer, setShowClipDrawer] = useState<boolean>(false);

  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [citations, setCitations] = useState<CitationRef[]>([]);
  const [noSourceFound, setNoSourceFound] = useState<boolean>(false);
  const [pendingDraft, setPendingDraft] = useState<WorkOrderDraft | null>(null);
  const [draftSecondsLeft, setDraftSecondsLeft] = useState<number>(0);
  const [committingDraft, setCommittingDraft] = useState<boolean>(false);
  const [sessionNotice, setSessionNotice] = useState<{
    level: 'info' | 'warning' | 'error';
    message: string;
  } | null>(null);

  // Explicit persistence error banner with Retry Save (never silently clears pending commit!)
  const [persistFailure, setPersistFailure] = useState<{
    message: string;
    retryAction: () => Promise<void>;
  } | null>(null);

  const [telemetry, setTelemetry] = useState<SessionTelemetry>({
    ttfaMs: null,
    lastToolMs: null,
    lastBargeInMs: null,
    inputTokens: 0,
    outputTokens: 0,
    estimatedCostUsd: 0,
    resumptionCount: 0,
    goAwayCount: 0,
    sessionActiveSeconds: 0,
  });

  // Text-turn operator input (for mic-less terminal testing)
  const [textTurnInput, setTextTurnInput] = useState<string>('');

  // PCM Clip Runner & Recorder state
  const [clips, setClips] = useState<RecordedClip[]>([]);
  const [loadingPilotClips, setLoadingPilotClips] = useState<boolean>(false);
  const [recordingClip, setRecordingClip] = useState<boolean>(false);
  const [streamingClipId, setStreamingClipId] = useState<string | null>(null);
  const [clipProgress, setClipProgress] = useState<number>(0);

  // Refs to avoid stale closures in WS / audio / animation callbacks
  const wsRef = useRef<WebSocket | null>(null);
  const audioEngineRef = useRef<VoiceAudioEngine | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const recorderStopRef = useRef<(() => Promise<RecordedClip>) | null>(null);
  const inventoryRef = useRef<InventoryItem[]>(inventory);
  const sessionIdRef = useRef<string>('SES-LOCAL');
  const languageRef = useRef<string>(languageCode);
  const turnStartMsRef = useRef<number | null>(null);
  const firstAudioRecordedRef = useRef<boolean>(false);
  const transcriptRef = useRef<TranscriptEntry[]>([]);
  const citationsRef = useRef<CitationRef[]>([]);
  const telemetryRef = useRef<SessionTelemetry>(telemetry);
  const outcomeRef = useRef<InteractionOutcome>('diagnosed');
  const activeMachineRef = useRef<string>('general');
  const activeFaultRef = useRef<string>('GENERAL');
  const onCommitRef = useRef(onCommitWorkOrder);
  const onLogRef = useRef(onLogInteraction);
  const isSessionLiveRef = useRef<boolean>(false);
  const hasPersistedSessionRef = useRef<boolean>(false);
  const micChunksSentRef = useRef<number>(0);
  const peakMicRmsRef = useRef<number>(0);

  useEffect(() => {
    inventoryRef.current = inventory;
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      const msg: WsClientMessage = {
        type: 'inventory_sync',
        inventorySnapshot: inventory.map((i) => ({
          sku: i.sku,
          name: i.name,
          machineId: i.machineId,
          machineName: i.machineName,
          binLocation: i.binLocation,
          quantity: i.quantity,
          reorderLevel: i.reorderLevel,
        })),
      };
      wsRef.current.send(JSON.stringify(msg));
    }
  }, [inventory]);

  useEffect(() => {
    languageRef.current = languageCode;
  }, [languageCode]);

  useEffect(() => {
    transcriptRef.current = transcript;
  }, [transcript]);

  useEffect(() => {
    citationsRef.current = citations;
  }, [citations]);

  useEffect(() => {
    telemetryRef.current = telemetry;
  }, [telemetry]);

  useEffect(() => {
    onCommitRef.current = onCommitWorkOrder;
    onLogRef.current = onLogInteraction;
  }, [onCommitWorkOrder, onLogInteraction]);

  // Countdown timer for active staged draft (120s TTL)
  useEffect(() => {
    if (!pendingDraft) {
      setDraftSecondsLeft(0);
      return;
    }
    const tick = () => {
      const rem = Math.max(0, Math.ceil((pendingDraft.expiresAtMs - Date.now()) / 1000));
      setDraftSecondsLeft(rem);
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [pendingDraft]);

  // Session duration counter
  useEffect(() => {
    if (sessionState !== 'live') return;
    const id = window.setInterval(() => {
      setTelemetry((prev) => ({ ...prev, sessionActiveSeconds: prev.sessionActiveSeconds + 1 }));
    }, 1000);
    return () => window.clearInterval(id);
  }, [sessionState]);

  // Minimalist Canvas Waveform — runs rAF ONLY when session is active (0% idle CPU)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const drawStaticIdle = () => {
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);
      const bars = 36;
      const gap = 4;
      const barW = Math.max(2, (w - gap * (bars - 1)) / bars);
      ctx.fillStyle = '#94A3B8';
      ctx.globalAlpha = 0.35;
      for (let i = 0; i < bars; i++) {
        const bh = 4;
        ctx.fillRect(i * (barW + gap), (h - bh) / 2, barW, bh);
      }
      ctx.globalAlpha = 1;
    };

    if (sessionState !== 'live') {
      drawStaticIdle();
      return;
    }

    let rafId = 0;
    const bars = 36;
    const history = new Float32Array(bars);
    let phase = 0;

    const renderFrame = () => {
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);
      const levels = audioEngineRef.current?.getLevels() ?? { input: 0, output: 0 };
      const energy = Math.max(levels.input, levels.output);
      const isModelSpeaking = levels.output > levels.input && levels.output > 0.03;

      phase += 0.14;
      for (let i = 0; i < bars - 1; i++) {
        history[i] = history[i + 1];
      }
      history[bars - 1] = Math.min(1, energy + (energy > 0.02 ? Math.abs(Math.sin(phase)) * 0.12 : 0.04));

      const gap = 4;
      const barW = Math.max(2, (w - gap * (bars - 1)) / bars);
      ctx.fillStyle = isModelSpeaking ? '#059669' : '#1D4ED8';

      for (let i = 0; i < bars; i++) {
        const v = history[i];
        const bh = Math.max(4, Math.round(v * (h - 6)));
        ctx.fillRect(i * (barW + gap), (h - bh) / 2, barW, bh);
      }

      rafId = window.requestAnimationFrame(renderFrame);
    };

    rafId = window.requestAnimationFrame(renderFrame);
    return () => window.cancelAnimationFrame(rafId);
  }, [sessionState]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      audioEngineRef.current?.dispose();
    };
  }, []);

  const appendTranscript = (role: TranscriptEntry['role'], text: string) => {
    const clean = text.trim();
    if (!clean) return;
    setTranscript((prev) => {
      const last = prev[prev.length - 1];
      // Merge streaming incremental fragments from the same speaker within 6 seconds
      if (last && last.role === role && role !== 'system' && Date.now() - last.timestampMs < 6000) {
        const updated = [...prev];
        updated[updated.length - 1] = {
          ...last,
          text: `${last.text}${last.text.endsWith(' ') || clean.startsWith(' ') ? '' : ' '}${clean}`,
          timestampMs: Date.now(),
        };
        return updated;
      }
      return [
        ...prev,
        {
          id: `${role}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          role,
          text: clean,
          timestampMs: Date.now(),
        },
      ];
    });
  };

  const getOrCreateAudioEngine = (): VoiceAudioEngine => {
    if (!audioEngineRef.current) {
      audioEngineRef.current = new VoiceAudioEngine();
    }
    return audioEngineRef.current;
  };

  const executeFirestoreCommit = async (
    draft: WorkOrderDraft,
    orderNumber: string,
    callId: string
  ) => {
    setCommittingDraft(true);
    setPersistFailure(null);
    try {
      const saved = await onCommitRef.current(draft, orderNumber);
      setPendingDraft(null);
      outcomeRef.current =
        draft.orderType === 'reorder_request' ? 'reorder_requested' : 'work_order_created';
      appendTranscript(
        'system',
        draft.orderType === 'reorder_request'
          ? `Urgent Reorder Request ${saved.orderNumber} saved for ${draft.partSku} (0 units on hand).`
          : `Work Order ${saved.orderNumber} committed for ${draft.machineName}. ${draft.partSku} stock updated to ${saved.remainingStock}.`
      );
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        const reply: WsClientMessage = {
          type: 'commit_result',
          draftId: draft.draftId,
          callId,
          success: true,
          orderNumber: saved.orderNumber,
          remainingStock: saved.remainingStock,
        };
        wsRef.current.send(JSON.stringify(reply));
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // NEVER clear pendingDraft on persistence failure; expose Retry Save!
      setPersistFailure({
        message: `CMMS commit failed for ${orderNumber}: ${message}`,
        retryAction: () => executeFirestoreCommit(draft, orderNumber, callId),
      });
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        const reply: WsClientMessage = {
          type: 'commit_result',
          draftId: draft.draftId,
          callId,
          success: false,
          error: message,
        };
        wsRef.current.send(JSON.stringify(reply));
      }
    } finally {
      setCommittingDraft(false);
    }
  };

  const persistCurrentSessionLog = async () => {
    if (hasPersistedSessionRef.current) return;
    hasPersistedSessionRef.current = true;

    const entries = transcriptRef.current;
    const techText = entries
      .filter((e) => e.role === 'technician')
      .map((e) => e.text)
      .join(' | ');
    const copilotText = entries
      .filter((e) => e.role === 'copilot')
      .map((e) => e.text)
      .join(' | ');

    if (!techText && !copilotText) {
      const micWasSilent = micChunksSentRef.current === 0 || peakMicRmsRef.current < 0.004;
      setSessionNotice({
        level: 'warning',
        message: micWasSilent
          ? 'Session ended with no microphone audio detected. Allow browser mic access (or test using the Quick Scenarios / text bar below), and wait 1–2 seconds after speaking so YantraVoice responds live before ending.'
          : 'Session ended before YantraVoice finished replying. Wait 1–2 seconds after speaking (or click "Finish Speaking") so the live response and transcript appear before clicking End Voice Session.',
      });
      return;
    }

    const payload: Omit<InteractionLog, 'id' | 'userId' | 'createdAt' | 'updatedAt'> = {
      sessionId: sessionIdRef.current,
      languageCode: languageRef.current,
      machineId: activeMachineRef.current,
      faultCode: activeFaultRef.current,
      transcriptSummary: techText || 'Voice session completed',
      assistantSummary: copilotText || 'Copilot response completed',
      ttfaMs: telemetryRef.current.ttfaMs ?? 0,
      toolLatencyMs: telemetryRef.current.lastToolMs ?? 0,
      bargeInMs: telemetryRef.current.lastBargeInMs ?? 0,
      inputTokens: telemetryRef.current.inputTokens,
      outputTokens: telemetryRef.current.outputTokens,
      estimatedCostUsd: telemetryRef.current.estimatedCostUsd,
      outcome: outcomeRef.current,
      citations: citationsRef.current.map((c) => `${c.docId} (${c.pageRef})`),
    };

    try {
      await onLogRef.current(payload);
      setSessionNotice({
        level: 'info',
        message: isPreviewMode
          ? `Session ${sessionIdRef.current} logged locally (Preview Mode). Sign in with Google to persist to Firestore.`
          : `Session ${sessionIdRef.current} saved to Firestore. View saved logs under ROI Simulator → Recent Sessions.`,
      });
    } catch (err) {
      hasPersistedSessionRef.current = false;
      const message = err instanceof Error ? err.message : String(err);
      setPersistFailure({
        message: `Could not persist session telemetry log: ${message}`,
        retryAction: () => persistCurrentSessionLog(),
      });
    }
  };

  const handleStartSession = async () => {
    if (sessionState !== 'idle') return;
    setSessionState('connecting');
    setMicState('requesting');
    setMicError(null);
    setSessionNotice(null);
    setPersistFailure(null);
    setNoSourceFound(false);
    isSessionLiveRef.current = false;
    hasPersistedSessionRef.current = false;
    micChunksSentRef.current = 0;
    peakMicRmsRef.current = 0;
    outcomeRef.current = 'diagnosed';
    activeMachineRef.current = 'general';
    activeFaultRef.current = 'GENERAL';
    setTelemetry({
      ttfaMs: null,
      lastToolMs: null,
      lastBargeInMs: null,
      inputTokens: 0,
      outputTokens: 0,
      estimatedCostUsd: 0,
      resumptionCount: 0,
      goAwayCount: 0,
      sessionActiveSeconds: 0,
    });

    // Unlock 24 kHz playback & request microphone synchronously inside the click gesture
    const engine = getOrCreateAudioEngine();
    void engine.unlockAudio();

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${protocol}//${window.location.host}/ws/live`);
    wsRef.current = ws;

    const micPromise = engine
      .startMicrophone((base64Chunk, rms) => {
        if (rms > peakMicRmsRef.current) {
          peakMicRmsRef.current = rms;
        }
        if (wsRef.current === ws && ws.readyState === WebSocket.OPEN && isSessionLiveRef.current) {
          micChunksSentRef.current += 1;
          if (rms > 0.02 && !turnStartMsRef.current) {
            turnStartMsRef.current = performance.now();
            firstAudioRecordedRef.current = false;
          }
          const audioMsg: WsClientMessage = { type: 'audio', data: base64Chunk };
          ws.send(JSON.stringify(audioMsg));
        }
      })
      .then(() => {
        setMicState('active');
        setMicError(null);
      })
      .catch((err) => {
        setMicState('error');
        const reason = err instanceof Error ? err.message : String(err);
        setMicError(
          `Microphone unavailable (${reason}). Allow mic access in your browser/iframe or use the Quick Scenarios / text bar below.`
        );
      });

    ws.onopen = () => {
      const startMsg: WsClientMessage = {
        type: 'start_session',
        languageCode: languageRef.current,
        inventorySnapshot: inventoryRef.current.map((i) => ({
          sku: i.sku,
          name: i.name,
          machineId: i.machineId,
          machineName: i.machineName,
          binLocation: i.binLocation,
          quantity: i.quantity,
          reorderLevel: i.reorderLevel,
        })),
      };
      ws.send(JSON.stringify(startMsg));
    };

    ws.onmessage = async (event) => {
      let msg: WsServerMessage;
      try {
        msg = JSON.parse(String(event.data)) as WsServerMessage;
      } catch {
        return;
      }

      if (msg.type === 'session_ready') {
        sessionIdRef.current = msg.sessionId;
        isSessionLiveRef.current = true;
        setSessionState('live');
        appendTranscript(
          'system',
          `Live audio connected (${msg.model} · ${msg.authMode === 'vertex_adc' ? 'Agent Platform ADC' : 'Server API Key'}). Speak naturally and pause 1–2s for YantraVoice to respond live.`
        );
        await micPromise;
      } else if (msg.type === 'audio') {
        if (!firstAudioRecordedRef.current && turnStartMsRef.current !== null) {
          const ttfa = Math.max(1, Math.round(performance.now() - turnStartMsRef.current));
          firstAudioRecordedRef.current = true;
          setTelemetry((prev) => ({ ...prev, ttfaMs: ttfa }));
        }
        engine.enqueueOutputPcm24k(msg.data);
      } else if (msg.type === 'interrupted') {
        const flushMs = engine.flushPlayback();
        setTelemetry((prev) => ({ ...prev, lastBargeInMs: flushMs }));
        turnStartMsRef.current = performance.now();
        firstAudioRecordedRef.current = false;
      } else if (msg.type === 'turn_complete') {
        if (firstAudioRecordedRef.current) {
          turnStartMsRef.current = null;
          firstAudioRecordedRef.current = false;
        }
      } else if (msg.type === 'input_transcript') {
        appendTranscript('technician', msg.text);
      } else if (msg.type === 'output_transcript') {
        appendTranscript('copilot', msg.text);
      } else if (msg.type === 'citations') {
        setCitations(msg.hits);
        setNoSourceFound(msg.noSourceFound);
        if (msg.noSourceFound) {
          outcomeRef.current = 'no_source_found';
        } else if (msg.hits.length > 0) {
          activeMachineRef.current = msg.hits[0].machineName
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-');
          activeFaultRef.current = msg.hits[0].faultCodes[0] || 'GENERAL';
        }
        setTelemetry((prev) => ({ ...prev, lastToolMs: msg.toolLatencyMs }));
      } else if (msg.type === 'draft_staged') {
        setPendingDraft(msg.draft);
        activeMachineRef.current = msg.draft.machineId;
        activeFaultRef.current = msg.draft.faultCode;
      } else if (msg.type === 'draft_cancelled') {
        setPendingDraft((curr) => (curr?.draftId === msg.draftId ? null : curr));
        appendTranscript('system', `Draft ${msg.draftId} cancelled by operator.`);
      } else if (msg.type === 'commit_command') {
        await executeFirestoreCommit(msg.draft, msg.orderNumber, msg.callId);
      } else if (msg.type === 'telemetry') {
        setTelemetry((prev) => ({
          ...prev,
          lastToolMs: msg.toolLatencyMs ?? prev.lastToolMs,
          inputTokens: msg.inputTokens ?? prev.inputTokens,
          outputTokens: msg.outputTokens ?? prev.outputTokens,
          estimatedCostUsd: msg.estimatedCostUsd ?? prev.estimatedCostUsd,
          resumptionCount: msg.resumptionCount ?? prev.resumptionCount,
          goAwayCount: msg.goAwayCount ?? prev.goAwayCount,
        }));
      } else if (msg.type === 'session_notice') {
        setSessionNotice({ level: msg.level, message: msg.message });
        if (msg.level === 'error') {
          setSessionState((curr) => {
            if (curr === 'connecting') {
              engine.stopMicrophone();
              setMicState('idle');
              return 'idle';
            }
            return curr;
          });
        }
      } else if (msg.type === 'session_closed') {
        isSessionLiveRef.current = false;
        engine.stopMicrophone();
        engine.stopClipStream();
        engine.flushPlayback();
        setMicState('idle');
        setSessionState('idle');
        setSessionNotice({ level: 'info', message: msg.reason });
        void persistCurrentSessionLog();
      }
    };

    ws.onerror = () => {
      isSessionLiveRef.current = false;
      audioEngineRef.current?.stopMicrophone();
      setMicState('idle');
      setSessionNotice({
        level: 'error',
        message: 'Live WebSocket connection error. Verify the terminal network connection.',
      });
      setSessionState('idle');
    };

    ws.onclose = () => {
      isSessionLiveRef.current = false;
      audioEngineRef.current?.stopMicrophone();
      audioEngineRef.current?.stopClipStream();
      setMicState('idle');
      setSessionState('idle');
    };
  };

  const handleStopSession = () => {
    isSessionLiveRef.current = false;
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      const stopMsg: WsClientMessage = { type: 'stop_session' };
      wsRef.current.send(JSON.stringify(stopMsg));
      wsRef.current.close();
    }
    wsRef.current = null;
    audioEngineRef.current?.stopMicrophone();
    audioEngineRef.current?.stopClipStream();
    audioEngineRef.current?.flushPlayback();
    setMicState('idle');
    setSessionState('idle');
    void persistCurrentSessionLog();
  };

  const handleFinishSpeaking = () => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN && isSessionLiveRef.current) {
      if (!turnStartMsRef.current) {
        turnStartMsRef.current = performance.now();
        firstAudioRecordedRef.current = false;
      }
      wsRef.current.send(JSON.stringify({ type: 'audio_stream_end' } satisfies WsClientMessage));
    }
  };

  const handleToggleMute = () => {
    const next = !muted;
    setMuted(next);
    audioEngineRef.current?.setMuted(next);
    if (next && wsRef.current && wsRef.current.readyState === WebSocket.OPEN && isSessionLiveRef.current) {
      wsRef.current.send(JSON.stringify({ type: 'audio_stream_end' } satisfies WsClientMessage));
    }
  };

  const handleToggleNoise = async () => {
    const next = !noiseEnabled;
    setNoiseEnabled(next);
    await getOrCreateAudioEngine().setShopFloorNoise(next, noiseLevel);
  };

  const handleNoiseLevelChange = async (val: number) => {
    setNoiseLevel(val);
    if (noiseEnabled) {
      await getOrCreateAudioEngine().setShopFloorNoise(true, val);
    }
  };

  const handleSendTextTurn = (overrideText?: string) => {
    const text = (overrideText ?? textTurnInput).trim();
    if (!text) return;
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
      setSessionNotice({
        level: 'warning',
        message: 'Start a live voice session first before sending an operator query.',
      });
      return;
    }
    turnStartMsRef.current = performance.now();
    firstAudioRecordedRef.current = false;
    appendTranscript('technician', text);
    const msg: WsClientMessage = { type: 'text_turn', text };
    wsRef.current.send(JSON.stringify(msg));
    if (overrideText === undefined) setTextTurnInput('');
  };

  const handleConfirmPendingDraft = () => {
    if (!pendingDraft || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    const msg: WsClientMessage = { type: 'manual_confirm_draft', draftId: pendingDraft.draftId };
    wsRef.current.send(JSON.stringify(msg));
  };

  const handleCancelPendingDraft = () => {
    if (!pendingDraft) return;
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      const msg: WsClientMessage = { type: 'cancel_draft', draftId: pendingDraft.draftId };
      wsRef.current.send(JSON.stringify(msg));
    }
    setPendingDraft(null);
  };

  const handleSimulateGoAway = () => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      const msg: WsClientMessage = { type: 'simulate_goaway' };
      wsRef.current.send(JSON.stringify(msg));
    }
  };

  const handleToggleRecordClip = async () => {
    if (recordingClip && recorderStopRef.current) {
      const clip = await recorderStopRef.current();
      recorderStopRef.current = null;
      setRecordingClip(false);
      setClips((prev) => [clip, ...prev]);
      return;
    }
    try {
      const rec = await getOrCreateAudioEngine().recordBrowserClip(10);
      recorderStopRef.current = rec.stop;
      setRecordingClip(true);
    } catch {
      setSessionNotice({
        level: 'warning',
        message: 'Microphone permission required to record a 16 kHz PCM clip.',
      });
    }
  };

  const handleUploadClip = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const clip = await getOrCreateAudioEngine().decodeFileToPcm16(file);
      setClips((prev) => [clip, ...prev]);
    } catch (err) {
      setSessionNotice({
        level: 'error',
        message: `Could not decode audio clip: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      e.target.value = '';
    }
  };

  const handleLoadPilotClips = async () => {
    setLoadingPilotClips(true);
    try {
      const res = await fetch('/api/pilot-audio');
      if (!res.ok) throw new Error('Pilot audio manifest unavailable.');
      const data = (await res.json()) as {
        files: Array<{ fileName: string; url: string; isNoisy85Db: boolean; isNoiseBed?: boolean }>;
      };
      const noisyFiles = (data.files || []).filter((f) => f.isNoisy85Db && !f.isNoiseBed);
      if (noisyFiles.length === 0) {
        setSessionNotice({
          level: 'warning',
          message: 'No 85 dB validation clips found yet in docs/pilot-validation/audio/.',
        });
        return;
      }
      const engine = getOrCreateAudioEngine();
      const loaded: RecordedClip[] = [];
      for (const item of noisyFiles) {
        const wavRes = await fetch(item.url);
        if (!wavRes.ok) continue;
        const blob = await wavRes.blob();
        const file = new File([blob], item.fileName, { type: 'audio/wav' });
        const clip = await engine.decodeFileToPcm16(file);
        loaded.push(clip);
      }
      setClips((prev) => {
        const existingNames = new Set(prev.map((c) => c.name));
        return [...loaded.filter((c) => !existingNames.has(c.name)), ...prev];
      });
    } catch (err) {
      setSessionNotice({
        level: 'error',
        message: `Could not load 85 dB pilot clips: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setLoadingPilotClips(false);
    }
  };

  const handleStreamClip = (clip: RecordedClip) => {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
      setSessionNotice({
        level: 'warning',
        message: 'Start a live voice session before streaming a 16 kHz PCM clip.',
      });
      return;
    }
    setStreamingClipId(clip.id);
    setClipProgress(0);
    turnStartMsRef.current = performance.now();
    firstAudioRecordedRef.current = false;
    getOrCreateAudioEngine().streamPcmClipRealtime(
      clip,
      (base64Chunk) => {
        if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: 'audio', data: base64Chunk } satisfies WsClientMessage));
        }
      },
      (pct) => setClipProgress(pct),
      () => {
        setStreamingClipId(null);
        if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: 'audio_stream_end' } satisfies WsClientMessage));
        }
      }
    );
  };

  const allLotoSteps = Array.from(new Set(citations.flatMap((c) => c.lotoSteps)));
  const tierALangs = SUPPORTED_LANGUAGES.filter((l) => l.tier === 'A');
  const tierBLangs = SUPPORTED_LANGUAGES.filter((l) => l.tier === 'B');

  return (
    <div className="space-y-6">
      {/* FOCAL ZONE 1: Calm Command Strip & Live Audio Controls */}
      <section className="bg-white dark:bg-[#111827] border border-[#E2E8F0] dark:border-[#1E293B] rounded-xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-4">
            {sessionState === 'idle' ? (
              <button
                type="button"
                onClick={() => void handleStartSession()}
                className="h-14 px-6 rounded-xl bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-semibold text-base inline-flex items-center gap-2.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
              >
                <Mic className="w-5 h-5" />
                Start Voice Session
              </button>
            ) : (
              <button
                type="button"
                onClick={handleStopSession}
                className="h-14 px-6 rounded-xl bg-[#DC2626] hover:bg-[#B91C1C] text-white font-semibold text-base inline-flex items-center gap-2.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
              >
                <Square className="w-4 h-4 fill-current" />
                {sessionState === 'connecting' ? 'Connecting…' : 'End Voice Session'}
              </button>
            )}

            <div className="flex items-center gap-3 min-w-0">
              <canvas
                ref={canvasRef}
                width={180}
                height={44}
                aria-label="Live voice amplitude visualizer"
                className="rounded-lg bg-[#F8FAFC] dark:bg-[#0B1120] border border-[#E2E8F0] dark:border-[#1E293B] px-2 shrink-0"
              />
              <div className="text-xs font-mono text-[#64748B] dark:text-[#94A3B8] leading-snug whitespace-nowrap">
                <div className="text-[#0F172A] dark:text-[#F8FAFC] font-medium">
                  {sessionState === 'live'
                    ? micState === 'error'
                      ? 'LIVE · MIC BLOCKED (USE TEXT)'
                      : muted
                        ? 'LIVE · MIC MUTED'
                        : 'LIVE · MIC STREAMING 16kHz'
                    : sessionState === 'connecting'
                      ? 'HANDSHAKING LIVE API…'
                      : 'STANDBY · READY FOR HEADSET'}
                </div>
                <div>
                  {sessionState === 'live'
                    ? `Active ${Math.floor(telemetry.sessionActiveSeconds / 60)}m ${telemetry.sessionActiveSeconds % 60}s · Responds live`
                    : 'Plant-Issued Terminal · Hands-Free'}
                </div>
              </div>
            </div>
          </div>

          {/* Single-Line Measured Telemetry Strip (No Static Claims) */}
          <div className="font-mono text-xs tabular-nums text-[#475569] dark:text-[#94A3B8] bg-[#F8FAFC] dark:bg-[#0B1120] border border-[#E2E8F0] dark:border-[#1E293B] rounded-lg px-4 py-3 flex flex-wrap xl:flex-nowrap items-center gap-x-3 gap-y-1 whitespace-nowrap shrink-0">
            <span>
              TTFA{' '}
              <strong className="text-[#0F172A] dark:text-[#F8FAFC]">
                {telemetry.ttfaMs !== null ? `${telemetry.ttfaMs} ms` : '-- ms'}
              </strong>
            </span>
            <span aria-hidden="true" className="text-[#CBD5E1] dark:text-[#334155]">·</span>
            <span>
              Tool{' '}
              <strong className="text-[#0F172A] dark:text-[#F8FAFC]">
                {telemetry.lastToolMs !== null ? `${telemetry.lastToolMs} ms` : '-- ms'}
              </strong>
            </span>
            <span aria-hidden="true" className="text-[#CBD5E1] dark:text-[#334155]">·</span>
            <span>
              Barge-In{' '}
              <strong className="text-[#0F172A] dark:text-[#F8FAFC]">
                {telemetry.lastBargeInMs !== null ? `${telemetry.lastBargeInMs} ms` : '-- ms'}
              </strong>
            </span>
            <span aria-hidden="true" className="text-[#CBD5E1] dark:text-[#334155]">·</span>
            <span>
              Cost{' '}
              <strong className="text-[#0F172A] dark:text-[#F8FAFC]">
                ${telemetry.estimatedCostUsd.toFixed(4)}
              </strong>
            </span>
            {telemetry.resumptionCount > 0 && (
              <>
                <span aria-hidden="true" className="text-[#CBD5E1] dark:text-[#334155]">·</span>
                <span className="text-[#059669]">Resumes {telemetry.resumptionCount}</span>
              </>
            )}
          </div>
        </div>

        {/* Quiet Single-Row Secondary Controls */}
        <div className="border-t border-[#E2E8F0] dark:border-[#1E293B] pt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-2 text-xs text-[#475569] dark:text-[#94A3B8]">
              <span className="font-mono uppercase text-[11px]">Language</span>
              <select
                value={languageCode}
                disabled={sessionState !== 'idle'}
                onChange={(e) => setLanguageCode(e.target.value)}
                className="h-10 px-3 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B1120] text-xs font-medium text-[#0F172A] dark:text-[#F8FAFC] disabled:opacity-60"
              >
                <optgroup label="Tier A — Validated Launch Set">
                  {tierALangs.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.label} ({l.nativeLabel})
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Tier B — Native Model Support (Unvalidated)">
                  {tierBLangs.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.label} ({l.nativeLabel}) — Unvalidated
                    </option>
                  ))}
                </optgroup>
              </select>
            </label>

            <button
              type="button"
              disabled={sessionState !== 'live'}
              onClick={handleToggleMute}
              className={`h-10 px-3.5 rounded-lg border text-xs font-medium inline-flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50 ${
                muted
                  ? 'border-[#DC2626]/40 text-[#DC2626] bg-[#DC2626]/5'
                  : 'border-[#E2E8F0] dark:border-[#1E293B] text-[#475569] dark:text-[#CBD5E1] hover:text-[#0F172A]'
              }`}
            >
              {muted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
              {muted ? 'Mic Muted' : 'Mute Mic'}
            </button>

            {sessionState === 'live' && micState === 'active' && !muted && (
              <button
                type="button"
                onClick={handleFinishSpeaking}
                className="h-10 px-3.5 rounded-lg border border-[#1D4ED8]/40 bg-[#1D4ED8]/5 text-[#1D4ED8] dark:text-[#60A5FA] hover:bg-[#1D4ED8]/10 text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                Finish Speaking
              </button>
            )}

            <div className="inline-flex items-center gap-2 h-10 px-3 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B1120]">
              <button
                type="button"
                onClick={() => void handleToggleNoise()}
                className={`text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                  noiseEnabled ? 'text-[#D97706]' : 'text-[#475569] dark:text-[#94A3B8]'
                }`}
              >
                {noiseEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                Noise Sim (Demo Aid)
              </button>
              {noiseEnabled && (
                <input
                  type="range"
                  min={0.05}
                  max={1}
                  step={0.05}
                  value={noiseLevel}
                  onChange={(e) => void handleNoiseLevelChange(Number(e.target.value))}
                  aria-label="Shop-floor noise simulator volume"
                  className="w-20 accent-[#D97706]"
                />
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowClipDrawer((v) => !v)}
              className={`h-10 px-3.5 rounded-lg border text-xs font-medium inline-flex items-center gap-2 transition-colors cursor-pointer ${
                showClipDrawer
                  ? 'border-[#1D4ED8] text-[#1D4ED8] dark:text-[#60A5FA] bg-[#1D4ED8]/5'
                  : 'border-[#E2E8F0] dark:border-[#1E293B] text-[#475569] dark:text-[#CBD5E1]'
              }`}
            >
              <FileAudio className="w-3.5 h-3.5" />
              PCM Clip Runner ({clips.length})
            </button>

            {sessionState === 'live' && (
              <button
                type="button"
                onClick={handleSimulateGoAway}
                className="h-10 px-3.5 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] text-xs font-mono text-[#475569] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-white inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                Test goAway Rollover
              </button>
            )}
          </div>
        </div>

        {/* Collapsible 16 kHz PCM Clip Runner & In-App Browser Recorder */}
        {showClipDrawer && (
          <div className="border-t border-[#E2E8F0] dark:border-[#1E293B] pt-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                  Real-Time 16 kHz PCM Clip Runner &amp; Browser Recorder
                </p>
                <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                  Record real technician utterances or upload <span className="font-mono">.wav</span> / <span className="font-mono">.pcm</span> audio and stream at 1× real-time pace into the active live session.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={loadingPilotClips}
                  onClick={() => void handleLoadPilotClips()}
                  className="h-10 px-3.5 rounded-lg border border-[#1D4ED8]/40 bg-[#1D4ED8]/5 text-[#1D4ED8] dark:text-[#60A5FA] hover:bg-[#1D4ED8]/10 text-xs font-medium inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <FileAudio className="w-3.5 h-3.5" />
                  {loadingPilotClips ? 'Loading 85 dB Clips…' : 'Load 85 dB TA/MR Clips'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleToggleRecordClip()}
                  className={`h-10 px-3.5 rounded-lg text-xs font-medium inline-flex items-center gap-2 cursor-pointer ${
                    recordingClip
                      ? 'bg-[#DC2626] text-white'
                      : 'border border-[#E2E8F0] dark:border-[#1E293B] text-[#0F172A] dark:text-[#F8FAFC]'
                  }`}
                >
                  <Radio className="w-3.5 h-3.5" />
                  {recordingClip ? 'Stop Recording' : 'Record 16kHz Clip'}
                </button>
                <label className="h-10 px-3.5 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] text-xs font-medium text-[#0F172A] dark:text-[#F8FAFC] inline-flex items-center gap-2 cursor-pointer hover:bg-[#F8FAFC] dark:hover:bg-[#1E293B]/60">
                  <Upload className="w-3.5 h-3.5" />
                  Upload .wav / .pcm
                  <input
                    type="file"
                    accept=".wav,.pcm,.raw,audio/wav"
                    onChange={(e) => void handleUploadClip(e)}
                    className="hidden"
                  />
                </label>
              </div>
            </div>

            {clips.length > 0 && (
              <div className="divide-y divide-[#E2E8F0] dark:divide-[#1E293B] border border-[#E2E8F0] dark:border-[#1E293B] rounded-lg">
                {clips.map((clip) => (
                  <div key={clip.id} className="px-4 py-2.5 flex items-center justify-between gap-3">
                    <div className="text-xs">
                      <span className="font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                        {clip.name}
                      </span>
                      <span className="font-mono text-[#64748B] ml-2">{clip.durationSec}s · 16kHz PCM</span>
                    </div>
                    <button
                      type="button"
                      disabled={sessionState !== 'live' || streamingClipId !== null}
                      onClick={() => handleStreamClip(clip)}
                      className="h-9 px-3 rounded-md bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 text-white text-xs font-medium cursor-pointer"
                    >
                      {streamingClipId === clip.id ? `Streaming ${clipProgress}%` : 'Stream 1× Live'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Compact Text-Turn Bar for Mic-Free Terminal Verification */}
        <div className="border-t border-[#E2E8F0] dark:border-[#1E293B] pt-4 space-y-2.5">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSendTextTurn();
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={textTurnInput}
              onChange={(e) => setTextTurnInput(e.target.value)}
              disabled={sessionState !== 'live'}
              placeholder={
                sessionState === 'live'
                  ? 'Optional keyboard turn into active live session (or speak directly into headset)…'
                  : 'Start Voice Session above to speak or send a live diagnostic turn…'
              }
              className="flex-1 h-11 px-3.5 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] bg-[#F8FAFC] dark:bg-[#0B1120] text-sm text-[#0F172A] dark:text-[#F8FAFC] placeholder:text-[#64748B] disabled:opacity-60 focus:outline-none focus:border-[#1D4ED8]"
            />
            <button
              type="submit"
              disabled={sessionState !== 'live' || !textTurnInput.trim()}
              className="h-11 px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              Send
            </button>
          </form>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
            <span className="font-mono uppercase text-[11px]">Live Quick Scenarios:</span>
            {QUICK_SHOPFLOOR_TURNS.map((q) => (
              <button
                key={q.label}
                type="button"
                disabled={sessionState !== 'live'}
                onClick={() => handleSendTextTurn(q.text)}
                className="underline decoration-[#CBD5E1] dark:decoration-[#334155] underline-offset-4 hover:text-[#1D4ED8] dark:hover:text-[#60A5FA] disabled:opacity-45 cursor-pointer"
              >
                {q.label}
              </button>
            ))}
          </div>
        </div>

        {micError && (
          <div
            role="alert"
            className="rounded-lg border border-[#D97706]/50 bg-[#D97706]/10 px-4 py-2.5 text-xs text-[#B45309] dark:text-[#FBBF24] flex items-center justify-between gap-3"
          >
            <span>{micError}</span>
            <button
              type="button"
              onClick={() => setMicError(null)}
              className="font-mono text-[11px] underline cursor-pointer shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {sessionNotice && (
          <div
            role="status"
            className={`rounded-lg border px-4 py-2.5 text-xs flex items-center justify-between gap-3 ${
              sessionNotice.level === 'error'
                ? 'border-[#DC2626]/40 bg-[#DC2626]/5 text-[#DC2626]'
                : sessionNotice.level === 'warning'
                  ? 'border-[#D97706]/40 bg-[#D97706]/5 text-[#B45309] dark:text-[#FBBF24]'
                  : 'border-[#1D4ED8]/30 bg-[#1D4ED8]/5 text-[#1D4ED8] dark:text-[#60A5FA]'
            }`}
          >
            <span>{sessionNotice.message}</span>
            <button
              type="button"
              onClick={() => setSessionNotice(null)}
              className="font-mono text-[11px] underline cursor-pointer shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}
      </section>

      {/* PERSISTENCE ERROR BANNER WITH RETRY SAVE (Zero Silent Failures) */}
      {persistFailure && (
        <section
          role="alert"
          className="bg-white dark:bg-[#111827] border border-[#DC2626] rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-[#DC2626] shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-semibold text-[#DC2626]">
                Database Persistence Error — Input Preserved
              </h2>
              <p className="text-xs text-[#475569] dark:text-[#CBD5E1] mt-1">
                {persistFailure.message}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void persistFailure.retryAction()}
            className="h-12 px-5 rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] text-white text-sm font-medium inline-flex items-center gap-2 shrink-0 cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            Retry Save
          </button>
        </section>
      )}

      {/* FOCAL ZONE 2: Conditional Two-Step CMMS Confirmation Card */}
      {pendingDraft && (
        <section
          className={`bg-white dark:bg-[#111827] border rounded-xl p-6 space-y-5 ${
            pendingDraft.orderType === 'reorder_request'
              ? 'border-[#DC2626]'
              : 'border-[#D97706]'
          }`}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p
                className={`text-xs font-mono uppercase tracking-wider font-semibold ${
                  pendingDraft.orderType === 'reorder_request'
                    ? 'text-[#DC2626]'
                    : 'text-[#D97706]'
                }`}
              >
                {pendingDraft.orderType === 'reorder_request'
                  ? 'Stock Shortfall — Confirm Urgent Reorder Request'
                  : 'Pending Spoken / Terminal Read-Back Confirmation'}
              </p>
              <h2 className="text-xl font-semibold text-[#0F172A] dark:text-[#F8FAFC] mt-1">
                {pendingDraft.machineName} · Fault {pendingDraft.faultCode}
              </h2>
            </div>
            <div className="text-xs font-mono text-[#64748B] dark:text-[#94A3B8] text-right">
              <div>Draft {pendingDraft.draftId}</div>
              <div className={draftSecondsLeft <= 20 ? 'text-[#DC2626] font-semibold' : ''}>
                Expires in {draftSecondsLeft}s
              </div>
            </div>
          </div>

          {pendingDraft.shortfallReason && (
            <div className="rounded-lg border border-[#DC2626]/30 bg-[#DC2626]/5 px-4 py-3 text-sm text-[#DC2626]">
              {pendingDraft.shortfallReason}
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 border-t border-b border-[#E2E8F0] dark:border-[#1E293B] py-4 text-sm">
            <div>
              <span className="text-[11px] font-mono uppercase text-[#64748B]">Part SKU</span>
              <div className="font-mono font-semibold text-[#0F172A] dark:text-[#F8FAFC] mt-0.5">
                {pendingDraft.partSku}
              </div>
              <div className="text-xs text-[#64748B] mt-0.5">{pendingDraft.partName}</div>
            </div>
            <div>
              <span className="text-[11px] font-mono uppercase text-[#64748B]">Bin &amp; Stock</span>
              <div className="font-mono font-semibold text-[#0F172A] dark:text-[#F8FAFC] mt-0.5">
                {pendingDraft.binLocation}
              </div>
              <div
                className={`text-xs font-mono mt-0.5 ${
                  pendingDraft.availableStock === 0 ? 'text-[#DC2626]' : 'text-[#059669]'
                }`}
              >
                {pendingDraft.availableStock} on hand · Req {pendingDraft.qty}
              </div>
            </div>
            <div>
              <span className="text-[11px] font-mono uppercase text-[#64748B]">Priority</span>
              <div className="font-mono font-semibold text-[#0F172A] dark:text-[#F8FAFC] mt-0.5">
                {pendingDraft.priority}
              </div>
              <div className="text-xs text-[#64748B] mt-0.5">
                {pendingDraft.orderType === 'reorder_request' ? 'No stock decrement' : 'Atomic decrement'}
              </div>
            </div>
            <div>
              <span className="text-[11px] font-mono uppercase text-[#64748B]">Source Citation</span>
              <div className="font-mono font-semibold text-[#1D4ED8] dark:text-[#60A5FA] mt-0.5">
                {pendingDraft.sourceDocId}
              </div>
              <div className="text-xs font-mono text-[#64748B] mt-0.5">{pendingDraft.sourcePageRef}</div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={committingDraft || draftSecondsLeft === 0}
              onClick={handleConfirmPendingDraft}
              className="h-12 px-6 rounded-lg bg-[#059669] hover:bg-[#047857] disabled:opacity-50 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              {committingDraft
                ? 'Committing to CMMS…'
                : pendingDraft.orderType === 'reorder_request'
                  ? 'Confirm & Log Urgent Reorder'
                  : 'Confirm & Create Work Order'}
            </button>
            <button
              type="button"
              disabled={committingDraft}
              onClick={handleCancelPendingDraft}
              className="h-12 px-5 rounded-lg border border-[#E2E8F0] dark:border-[#1E293B] hover:bg-[#F8FAFC] dark:hover:bg-[#1E293B]/60 text-sm font-medium text-[#475569] dark:text-[#CBD5E1] inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <XCircle className="w-4 h-4" />
              Cancel Draft
            </button>
            {isPreviewMode && (
              <span className="text-xs font-mono text-[#64748B]">
                Preview Mode: updates local session ledger only
              </span>
            )}
          </div>
        </section>
      )}

      {/* FOCAL ZONE 3: Spacious Live Conversation + Grounded Citations & LOTO Safety */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Live Transcript (7 cols) */}
        <section className="lg:col-span-7 bg-white dark:bg-[#111827] border border-[#E2E8F0] dark:border-[#1E293B] rounded-xl flex flex-col min-h-[420px]">
          <div className="px-6 py-4 border-b border-[#E2E8F0] dark:border-[#1E293B] flex items-center justify-between">
            <h2 className="text-base font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
              Live Conversation Transcript
            </h2>
            <span className="text-xs font-mono text-[#64748B]">
              {transcript.length} turn(s)
            </span>
          </div>

          <div className="flex-1 divide-y divide-[#E2E8F0] dark:divide-[#1E293B] overflow-y-auto max-h-[520px]">
            {transcript.length === 0 ? (
              <div className="p-8 text-sm text-[#64748B] dark:text-[#94A3B8] space-y-3">
                <p className="font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                  Ready for hands-free plant fault diagnosis.
                </p>
                <p className="leading-relaxed">
                  Press <strong>Start Voice Session</strong> and speak naturally over your industrial
                  headset in Hindi/Hinglish, Tamil/Tanglish, Marathi, English, or any other language.
                  Speak over the copilot anytime to test instant barge-in interruption.
                </p>
                <p className="text-xs font-mono text-[#64748B]">
                  Pre-loaded assets: Hydraulic Press 3 (E-47) · CNC Spindle 2 (ALM-304) · Conveyor Line B (VFD-12 · 0 stock) · Air Compressor 1 (ERR-88)
                </p>
              </div>
            ) : (
              transcript.map((entry) => (
                <div key={entry.id} className="px-6 py-4 space-y-1">
                  <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wider">
                    <span
                      className={
                        entry.role === 'technician'
                          ? 'text-[#1D4ED8] dark:text-[#60A5FA] font-semibold'
                          : entry.role === 'copilot'
                            ? 'text-[#059669] font-semibold'
                            : 'text-[#64748B]'
                      }
                    >
                      {entry.role === 'technician'
                        ? 'Technician'
                        : entry.role === 'copilot'
                          ? 'YantraVoice Copilot'
                          : 'System Event'}
                    </span>
                    <span className="text-[#94A3B8]">
                      {new Date(entry.timestampMs).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })}
                    </span>
                  </div>
                  <p className="text-sm text-[#0F172A] dark:text-[#E2E8F0] leading-relaxed">
                    {entry.text}
                  </p>
                </div>
              ))
            )}
          </div>
        </section>

        {/* Grounded Citations & Retrieved-Only LOTO Panel (5 cols) */}
        <section className="lg:col-span-5 bg-white dark:bg-[#111827] border border-[#E2E8F0] dark:border-[#1E293B] rounded-xl flex flex-col min-h-[420px]">
          <div className="px-6 py-4 border-b border-[#E2E8F0] dark:border-[#1E293B] flex items-center justify-between">
            <h2 className="text-base font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
              Grounded Citations &amp; LOTO Safety
            </h2>
            <span className="text-xs font-mono text-[#64748B]">
              {noSourceFound ? 'NO_SOURCE_FOUND' : `${citations.length} source(s)`}
            </span>
          </div>

          <div className="p-5 space-y-5 flex-1 overflow-y-auto max-h-[520px]">
            {noSourceFound ? (
              <div className="rounded-lg border border-[#D97706]/50 bg-[#D97706]/5 p-4 space-y-2">
                <div className="flex items-center gap-2 text-xs font-mono uppercase font-semibold text-[#B45309] dark:text-[#FBBF24]">
                  <ShieldAlert className="w-4 h-4" />
                  NO_SOURCE_FOUND — Escalate to Shift Supervisor
                </div>
                <p className="text-sm text-[#0F172A] dark:text-[#F8FAFC] leading-relaxed">
                  No verified OEM manual page, past CMMS ticket, or shift log matched this query.
                  YantraVoice will not fabricate repair or LOTO instructions.
                </p>
              </div>
            ) : citations.length === 0 ? (
              <p className="text-sm text-[#64748B] dark:text-[#94A3B8] leading-relaxed">
                Verified manual pages, historical tickets, linked spare part SKUs, and retrieved-only
                LOTO lockout steps appear here automatically whenever the copilot queries the plant
                knowledge base.
              </p>
            ) : (
              <>
                {allLotoSteps.length > 0 && (
                  <div className="rounded-lg border border-[#D97706]/40 bg-[#D97706]/[0.05] p-4 space-y-2">
                    <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider font-semibold text-[#B45309] dark:text-[#FBBF24]">
                      <ShieldAlert className="w-4 h-4" />
                      Mandatory LOTO (Retrieved Verbatim)
                    </div>
                    <ol className="list-decimal list-inside space-y-1.5 text-xs text-[#0F172A] dark:text-[#F8FAFC]">
                      {allLotoSteps.map((step, idx) => (
                        <li key={idx} className="leading-relaxed">
                          {step}
                        </li>
                      ))}
                    </ol>
                  </div>
                )}

                <div className="divide-y divide-[#E2E8F0] dark:divide-[#1E293B]">
                  {citations.map((hit) => (
                    <div key={hit.docId} className="py-3.5 first:pt-0 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                        <span className="text-[#1D4ED8] dark:text-[#60A5FA] font-semibold">
                          {hit.docId} · {hit.pageRef}
                        </span>
                        <span className="text-[#64748B]">
                          score {hit.score} · {hit.matchType}
                        </span>
                      </div>
                      <h3 className="text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                        {hit.title}
                      </h3>
                      <p className="text-xs text-[#475569] dark:text-[#94A3B8] leading-relaxed">
                        {hit.excerpt}
                      </p>
                      {hit.partSkus.length > 0 && (
                        <div className="text-[11px] font-mono text-[#059669]">
                          Linked SKUs: {hit.partSkus.join(' · ')}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
