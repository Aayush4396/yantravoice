import 'dotenv/config';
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
import { attachLiveWebSocket } from './server/liveBridge.ts';

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

async function bootstrap() {
  const app = express();

  // Top-level payload parsing mounted strictly BEFORE all API route handlers
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));

  const retrievalEngine = new HybridRetrievalEngine(PLANT_CORPUS);

  // Warm up corpus embeddings lazily in background without blocking port 3000 boot
  void retrievalEngine.ensureIndex();

  app.get('/api/health', (_req, res) => {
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
  });
}

bootstrap().catch((err) => {
  console.error('Failed to start YantraVoice server:', err);
  process.exit(1);
});
