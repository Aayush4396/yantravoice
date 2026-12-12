import 'dotenv/config';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { WebSocketServer } from 'ws';
import { createServer as createViteServer } from 'vite';
import { PLANT_CORPUS, INITIAL_INVENTORY_SEED } from './server/corpus.ts';
import {
  getGeminiAuthMode,
  hasApiKeyCredentials,
  isGeminiConfigured,
} from './server/genaiClient.ts';
import { HybridRetrievalEngine } from './server/retrieval.ts';
import { runEvaluationSuite } from './server/eval/runEval.ts';
import { runNoisyAudioValidation } from './server/eval/runNoisyAudioEval.ts';
import { attachLiveWebSocket } from './server/liveBridge.ts';
import { liveCmmsConnector } from './server/cmmsConnector.ts';
import type { WorkOrderDraft, WorkOrderStatus } from './src/shared/types.ts';
import {
  clampInt,
  sanitizeBinLocation,
  sanitizeId,
  sanitizeSku,
  sanitizeUpperCode,
  truncateString,
} from './src/shared/sanitize.ts';

function resolvePort(): number {
  const portFlagIdx = process.argv.indexOf('--port');
  if (portFlagIdx !== -1 && process.argv[portFlagIdx + 1]) {
    const parsed = Number(process.argv[portFlagIdx + 1]);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return Number(process.env.PORT) || 3000;
}

const PORT = resolvePort();
const IS_PROD = process.env.NODE_ENV === 'production';
const PILOT_AUDIO_DIR = path.resolve(process.cwd(), 'docs', 'pilot-validation', 'audio');
const VALID_WO_STATUSES = new Set<WorkOrderStatus>(['Open', 'In Progress', 'Resolved']);

async function bootstrap() {
  const app = express();

  // Top-level payload parsing mounted strictly BEFORE all API route handlers
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));

  const retrievalEngine = new HybridRetrievalEngine(PLANT_CORPUS);

  app.get('/api/health', (_req, res) => {
    const cmmsStatus = liveCmmsConnector.getStatus();
    res.json({
      ok: true,
      service: 'yantravoice',
      phase: 1,
      geminiConfigured: isGeminiConfigured(),
      geminiAuthMode: getGeminiAuthMode(),
      apiKeyFallbackAvailable: hasApiKeyCredentials(),
      liveModel: process.env.GEMINI_LIVE_MODEL || 'gemini-3.8-live',
      embeddingModel: process.env.GEMINI_EMBEDDING_MODEL || 'gemini-embedding-2',
      corpusDocs: PLANT_CORPUS.length,
      inventorySkus: INITIAL_INVENTORY_SEED.length,
      cmmsMode: cmmsStatus.mode,
      cmmsProvider: cmmsStatus.provider,
    });
  });

  app.get('/api/corpus', (_req, res) => {
    res.json({
      documents: PLANT_CORPUS,
      inventorySeed: INITIAL_INVENTORY_SEED,
    });
  });

  app.post('/api/search', async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const query = typeof body.query === 'string' ? body.query.trim() : '';
    const limit =
      typeof body.limit === 'number' && Number.isFinite(body.limit)
        ? Math.min(8, Math.max(1, Math.floor(body.limit)))
        : 4;

    if (!query) {
      res.status(400).json({ error: 'Query string is required.' });
      return;
    }

    try {
      const result = await retrievalEngine.search(query, limit);
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Hybrid retrieval failed.',
      });
    }
  });

  app.post('/api/eval/run', async (_req, res) => {
    try {
      const report = await runEvaluationSuite(retrievalEngine);
      res.json(report);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Evaluation harness failed.',
      });
    }
  });

  app.post('/api/eval/run-noisy-audio', async (_req, res) => {
    try {
      const report = await runNoisyAudioValidation(retrievalEngine);
      res.json(report);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : '85 dB noisy audio evaluation failed.',
      });
    }
  });

  // ── Live CMMS Integration Endpoints (Server-side secrets + SSRF allowlist/blocklist) ──
  app.get('/api/cmms/status', (_req, res) => {
    res.json(liveCmmsConnector.getStatus());
  });

  app.post('/api/cmms/inventory/sync', async (_req, res) => {
    const status = liveCmmsConnector.getStatus();
    if (!status.configured) {
      res.status(409).json({
        ok: false,
        mode: status.mode,
        error:
          'External CMMS endpoint is not configured. Set CMMS_BASE_URL, CMMS_PROVIDER, and CMMS_API_TOKEN on the server.',
      });
      return;
    }
    const result = await liveCmmsConnector.fetchLiveInventory();
    res.status(result.ok ? 200 : 502).json(result);
  });

  app.post('/api/cmms/work-orders', async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const draftId = typeof body.draftId === 'string' ? body.draftId.trim() : '';
    const orderNumber = typeof body.orderNumber === 'string' ? body.orderNumber.trim() : '';
    const partSku = typeof body.partSku === 'string' ? body.partSku.trim() : '';
    const faultCode = typeof body.faultCode === 'string' ? body.faultCode.trim() : '';

    if (!draftId || !orderNumber || !partSku || !faultCode) {
      res.status(400).json({
        error: 'Required fields: draftId, orderNumber, faultCode, partSku.',
      });
      return;
    }

    const priorityRaw = typeof body.priority === 'string' ? body.priority : 'High';
    const priority =
      priorityRaw === 'Critical' || priorityRaw === 'Normal' ? priorityRaw : 'High';
    const orderType =
      body.orderType === 'reorder_request' ? 'reorder_request' : 'maintenance';

    const draft: WorkOrderDraft = {
      draftId: sanitizeId(draftId, 64, 'DRF-0001'),
      callId: sanitizeId(body.callId, 64, 'rest-api'),
      orderType,
      machineId: sanitizeId(body.machineId, 64, 'plant-asset'),
      machineName: truncateString(body.machineName, 120, 'Plant Machine'),
      faultCode: sanitizeUpperCode(faultCode, 32, 'GEN-00'),
      partSku: sanitizeSku(partSku),
      partName: truncateString(body.partName, 140, 'Spare Part'),
      binLocation: sanitizeBinLocation(body.binLocation),
      qty: clampInt(Number(body.qty ?? 1), 1, 10, 1),
      availableStock: clampInt(Number(body.availableStock ?? 0), 0, 10000, 0),
      priority,
      status: 'pending_confirmation',
      sourceDocId: sanitizeUpperCode(body.sourceDocId, 64, 'PLANT-KB'),
      sourcePageRef: truncateString(body.sourcePageRef, 32, 'p.1'),
      notes: truncateString(body.notes, 500, ''),
      expiresAtMs: Date.now() + 120_000,
    };

    const result = await liveCmmsConnector.pushWorkOrder(draft, orderNumber);
    if (result.mode === 'firestore_standalone' && !result.error) {
      res.status(200).json(result);
      return;
    }
    res.status(result.synced ? 200 : 502).json(result);
  });

  app.patch('/api/cmms/work-orders/:orderNumber/status', async (req, res) => {
    const rawOrderNumber = typeof req.params.orderNumber === 'string' ? req.params.orderNumber.trim() : '';
    const safeOrderNumber = sanitizeUpperCode(rawOrderNumber, 32, '');
    if (!safeOrderNumber || !/^[A-Z0-9-]+$/.test(rawOrderNumber)) {
      res.status(400).json({ error: 'Invalid work order number.' });
      return;
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const status = typeof body.status === 'string' ? (body.status as WorkOrderStatus) : null;
    if (!status || !VALID_WO_STATUSES.has(status)) {
      res.status(400).json({ error: 'Valid status required: Open, In Progress, or Resolved.' });
      return;
    }
    const result = await liveCmmsConnector.updateWorkOrderStatus(safeOrderNumber, status);
    res.status(result.synced || result.mode === 'firestore_standalone' ? 200 : 502).json(result);
  });

  // ── Read-only Pilot Validation 85 dB WAV Audio Endpoints (Strictly Confined) ──
  app.get('/api/pilot-audio', async (_req, res) => {
    try {
      const entries = await fs.readdir(PILOT_AUDIO_DIR);
      const wavFiles = entries
        .filter((f) => f.endsWith('.wav') && /^[a-z0-9_.-]+$/i.test(f))
        .sort()
        .map((fileName) => ({
          fileName,
          url: `/pilot-audio/${encodeURIComponent(fileName)}`,
          isNoisy85Db: fileName.includes('_85db_'),
          isNoiseBed: fileName.includes('noise_bed'),
        }));
      res.json({ folder: 'docs/pilot-validation/audio', count: wavFiles.length, files: wavFiles });
    } catch {
      res.json({ folder: 'docs/pilot-validation/audio', count: 0, files: [] });
    }
  });

  app.get('/pilot-audio/:fileName', async (req, res) => {
    const safeName = path.basename(req.params.fileName || '');
    if (!safeName.endsWith('.wav') || !/^[a-z0-9_.-]+$/i.test(safeName)) {
      res.status(400).json({ error: 'Invalid audio file name.' });
      return;
    }
    const fullPath = path.resolve(PILOT_AUDIO_DIR, safeName);
    if (!fullPath.startsWith(PILOT_AUDIO_DIR + path.sep)) {
      res.status(403).json({ error: 'Forbidden path.' });
      return;
    }
    try {
      await fs.access(fullPath);
      res.setHeader('Content-Type', 'audio/wav');
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.sendFile(fullPath);
    } catch {
      res.status(404).json({ error: 'Audio clip not found.' });
    }
  });

  if (IS_PROD) {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ server: httpServer, path: '/ws/live' });

  wss.on('connection', (ws) => {
    attachLiveWebSocket(ws, retrievalEngine);
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(
      `YantraVoice server listening on http://0.0.0.0:${PORT} (mode=${IS_PROD ? 'prod' : 'dev'}, gemini=${getGeminiAuthMode()})`
    );
    // Warm up corpus embeddings only after port 3000 is open and serving requests
    setTimeout(() => {
      void retrievalEngine.ensureIndex().catch((err) => {
        console.warn('Background corpus embedding warmup skipped:', err instanceof Error ? err.message : err);
      });
    }, 1500);
  });
}

bootstrap().catch((err) => {
  console.error('Failed to start YantraVoice server:', err);
  process.exit(1);
});
