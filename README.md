# YantraVoice — Plant Maintenance Voice Copilot (Phase 1)

YantraVoice is a real-time, voice-to-voice industrial maintenance knowledge and CMMS decision copilot engineered for **plant-issued ruggedized bay terminals and industrial noise-cancelling headsets** (personal mobile phones are prohibited on the shop floor).

## Architecture Overview
- **Live Voice Engine**: Server-side WebSocket bridge (`/ws/live`) connecting 16 kHz mono PCM16 headset audio to `gemini-3.8-live` and playing 24 kHz PCM responses gaplessly with instant barge-in flushing (`interrupted`), `contextWindowCompression` (`slidingWindow`), and `sessionResumption` rollover across `goAway` boundaries.
- **Dual-Mode Gemini Authentication**:
  - **AI Studio Preview**: Server-side `process.env.GEMINI_API_KEY` (never exposed to the browser).
  - **Google Cloud Run / Agent Platform Production**: Set `GOOGLE_GENAI_USE_VERTEXAI=true`, `GOOGLE_CLOUD_PROJECT`, `GEMINI_LIVE_LOCATION=asia-south1`, and `GEMINI_GLOBAL_LOCATION=global` with Cloud Run Service Account ADC (`roles/aiplatform.user`).
- **Cross-Language Hybrid Retrieval**: Exact fault-code & asset extraction + 768-dim `gemini-embedding-2` cosine similarity + LRU query cache + strict `NO_SOURCE_FOUND` refusal + retrieved-only LOTO safety enforcement.
- **Two-Step CMMS Safety & Owner-Bound Persistence**: Server-authoritative `stage_work_order` (120s expiring single-use `draftId`, out-of-stock shortfall detection for `SKU-BRG-08`) -> Spoken & visual read-back Confirmation Card -> Idempotent `commit_work_order` atomic Firestore transaction (`runTransaction`).

---

## 1. Prerequisites & Google Cloud Setup

Install the Google Cloud CLI (`gcloud`) and Firebase CLI, then enable required APIs:

```bash
gcloud config set project YOUR_PROJECT_ID

gcloud services enable \
  run.googleapis.com \
  aiplatform.googleapis.com \
  secretmanager.googleapis.com \
  firestore.googleapis.com \
  cloudbuild.googleapis.com
```

### IAM Roles for Cloud Run Service Account (Vertex AI ADC)

```bash
# Grant Vertex AI User role for keyless ADC on Cloud Run
gcloud projects add-iam-policy-binding YOUR_PROJECT_ID \
  --member="serviceAccount:YOUR_PROJECT_NUMBER-compute@developer.gserviceaccount.com" \
  --role="roles/aiplatform.user"
```

---

## 2. Secret Management Setup (Google Cloud Secret Manager)

If running with a `GEMINI_API_KEY` secret (instead of Vertex AI ADC) or storing non-Google third-party integration keys, never hardcode credentials:

```bash
# Create and populate the secret
gcloud secrets create GEMINI_API_KEY --replication-policy="automatic"
echo -n "YOUR_API_KEY" | gcloud secrets versions add GEMINI_API_KEY --data-file=-

# Grant the default Cloud Run service account access to read the secret
gcloud secrets add-iam-policy-binding GEMINI_API_KEY \
  --member="serviceAccount:YOUR_PROJECT_NUMBER-compute@developer.gserviceaccount.com" \
  --role="roles/secretmanager.secretAccessor"
```

---

## 3. Cloud Firestore & Owner-Bound Security Rules

Provision Firestore and deploy `firestore.rules` (enforcing strict owner isolation, `email_verified == true`, temporal `request.time` integrity, terminal state locking, and non-negative inventory checks). Core owner-isolation pattern for operator interaction logs:

```javascript
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /users/{userId}/interactions/{interactionId} {
      allow read, write: if request.auth != null && request.auth.uid == userId;
    }
  }
}
```

The production `firestore.rules` file in this repository further hardens `/users/{userId}`, `/inventory/{sku}`, `/drafts/{draftId}`, `/workOrders/{orderId}`, and `/interactions/{interactionId}` with schema allowlists, `isValidId()`, `affectedKeys().hasOnly(...)`, `exists()`/`getAfter()` stock invariants, and ESLint verification (`npx eslint firestore.rules`).

---

## 4. Build, Test & Deploy to Google Cloud Run

### Local Verification & Evaluation Harness

```bash
npm install
npx tsx --test server/core.test.ts src/shared/logic.test.ts firestore.rules.test.ts
npm run eval
npm run build
npm run dev
```

### Deploy to Cloud Run

```bash
gcloud run deploy yantravoice \
  --source . \
  --region asia-south1 \
  --allow-unauthenticated \
  --port 3000 \
  --set-env-vars "NODE_ENV=production,GOOGLE_GENAI_USE_VERTEXAI=true,GOOGLE_CLOUD_PROJECT=YOUR_PROJECT_ID,GEMINI_LIVE_LOCATION=asia-south1,GEMINI_GLOBAL_LOCATION=global"
```

Or with Secret Manager API key binding:

```bash
gcloud run deploy yantravoice \
  --source . \
  --region asia-south1 \
  --allow-unauthenticated \
  --port 3000 \
  --set-secrets "GEMINI_API_KEY=GEMINI_API_KEY:latest"
```

### Required Campaign Verification Label

```bash
gcloud run services update yantravoice \
  --update-labels=dev-tutorial=cloud-run-ai-challenge \
  --region=asia-south1
```

---

## 5. Manual 15+ Minute Soak Test Guide (Session Rollover)
1. Sign in with Google on the plant terminal and click **Start Voice Session**.
2. Ask a diagnostic question on **Hydraulic Press 3 (E-47)** so active machine context and citations are populated.
3. Click **Test goAway Rollover** (or maintain the session past the ~10-minute WebSocket boundary) and confirm:
   - The telemetry strip increments `Resumes 1` without ending the voice session.
   - Follow-up turns continue seamlessly with preserved context.
4. Confirm the session auto-closes cleanly after 3 minutes of total inactivity (idle timeout) or 30 minutes maximum duration.

---

## 6. Functional Walkthrough & User Interaction Test Cases

Every visible screen and user interaction is covered below for manual QA or automated test scripting:

### A. Terminal Authentication & Theme (`SignInView`)
1. **Sign in with Google**: Click `Sign in with Google` -> Google popup opens -> on success, workspace `/users/{uid}` is created, 6 SKUs + 4 historical WOs are seeded automatically, and Voice Desk opens.
2. **Sign-in Error Handling**: Close Google popup before finishing -> verify accessible red alert banner displays without crashing.
3. **Read-Only Terminal Preview**: Click `Inspect Terminal Preview (Read-Only)` -> opens terminal workspace with local preview banner (`Switch to Google Sign-In`).
4. **Dark / Light Mode Toggle**: Click Sun/Moon icon in header -> canvas switches cleanly between `#F8FAFC` light and `#0B1120` dark surfaces with preserved contrast.

### B. Active Voice Desk (`VoiceDeskView`)
5. **Start & End Live Voice Session**: Click `Start Voice Session` -> WebSocket connects to `/ws/live`, status switches to `LIVE · 16kHz IN / 24kHz OUT`, waveform responds to speech; click `End Voice Session` -> stops mic, closes socket, persists telemetry log to Firestore/local ledger.
6. **Language Tier Selector**: Before starting session, open `Language` dropdown -> verify `Tier A — Validated Launch Set` (Auto, Hindi/Hinglish, Tamil/Tanglish, Marathi, English) and `Tier B — Native Model Support (Unvalidated)` are clearly separated.
7. **Mute Mic Toggle**: While live, click `Mute Mic` -> stops forwarding mic PCM frames while keeping playback active; click again to unmute.
8. **Shop-Floor Noise Simulator (Demo Aid)**: Toggle `Noise Sim (Demo Aid)` -> plays filtered machinery ambience; adjust slider -> volume scales smoothly; toggle off -> stops audio cleanly.
9. **PCM Clip Runner & Browser Recorder**: Click `PCM Clip Runner` -> click `Record 16kHz Clip` / `Stop Recording` or `Upload .wav / .pcm` -> clip appears in list with duration -> click `Stream 1× Live` while session is active -> streams 16 kHz PCM chunks at real-time pace with progress %.
10. **Live Quick Scenarios & Keyboard Turn**: While live, click `Press 3 E-47 (Hinglish)` (or type in the operator prompt bar and click `Send`) -> `search_knowledge` executes, Citations & Retrieved-Only LOTO steps render, `TTFA ms` and `Tool ms` update with real measurements, and `stage_work_order` renders the Pending Confirmation Card.
11. **Barge-In Interruption**: Speak while copilot is talking -> `interrupted` event flushes queued 24 kHz output audio immediately and updates `Barge-In ms`.
12. **Two-Step CMMS Confirmation (In-Stock Maintenance WO)**: When Confirmation Card shows `Hydraulic Press 3 · E-47 · SKU-HYD-47`, click `Confirm & Create Work Order` (or confirm verbally) -> atomic transaction creates `WO-230X` (`Open`) and decrements `SKU-HYD-47` stock from `4` to `3`.
13. **Two-Step CMMS Cancel Draft**: Stage a draft and click `Cancel Draft` -> card closes, draft is marked cancelled on server, stock remains unchanged.
14. **Out-of-Stock Shortfall Path (`Conveyor Line B · VFD-12`)**: Trigger `Conveyor VFD-12 (Out-of-Stock)` -> Confirmation Card displays red `Stock Shortfall — Confirm Urgent Reorder Request` for `SKU-BRG-08` (0 on hand) -> confirming creates a `reorder_request` without decrementing stock below 0.
15. **Out-of-Corpus Refusal (`Boiler 5 X-999`)**: Trigger `Boiler 5 X-999 (Out-of-Corpus)` -> Citations panel displays amber `NO_SOURCE_FOUND — Escalate to Shift Supervisor` and copilot refuses to fabricate repair/LOTO steps.
16. **Simulated `goAway` Rollover**: While live, click `Test goAway Rollover` -> server reconnects with session resumption handle (or compact state restore), increments `Resumes`, and keeps the session open.
17. **Persistence Failure & Retry Save**: If a Firestore write fails (e.g., offline), verify red `Database Persistence Error — Input Preserved` banner appears with `Retry Save` and the pending draft is NOT cleared.

### C. CMMS Work Orders & Spare Parts (`CmmsInventoryView`)
18. **Status Filter Tabs**: Click `All`, `Open`, `In Progress`, `Resolved` -> table filters accurately.
19. **Strict Work Order Progression**: On an `Open` work order, click `Start Work` -> transitions to `In Progress`; click `Mark Resolved` -> transitions to `Resolved` and locks (`Locked`, terminal state enforced by `firestore.rules`).
20. **Inventory Out-of-Stock Highlight**: Verify `SKU-BRG-08` (`BIN-D04`) is clearly highlighted at `0` units (`Out of Stock (Reorder Only)`).
21. **Reset Demo Plant Data**: Click `Reset Demo Plant Data` -> inline confirmation appears (`Confirm Reset` / `Cancel`) -> confirming resets all 6 SKUs (`SKU-HYD-47: 4`, `SKU-BRG-08: 0`) and 4 historical WOs.

### D. Grounded Knowledge Base & 30-Query Eval (`KnowledgeBaseView`)
22. **Live Cross-Language Hybrid Search**: Enter or click a multilingual sample query -> click `Run Hybrid Search` -> verify measured `Tool ms`, `Embed ms`, `Cache`, ranked citations with `docId`/`pageRef`/`score`, and `NO_SOURCE_FOUND` for Boiler 5 X-999.
23. **Source Filters & Document Reader**: Toggle `All`, `OEM Manual`, `Past Ticket`, `Shift Log` and select any document -> verify full excerpt, linked SKUs, and verbatim `Verified Retrieved-Only LOTO Safety Steps`.
24. **30-Query Evaluation Harness**: Switch to `30-Query Eval Harness` -> click `Run 30-Query Eval Suite` -> verify Hit Rate >= 95%, `NO_SOURCE_FOUND` 100%, LOTO Safety 100%, p50/p95 Tool ms, and per-query table across `hi-IN`, `ta-IN`, `mr-IN`, and `en-IN`.

### E. Variable ROI Simulator (`RoiSimulatorView`)
25. **Fault-Complexity Presets**: Switch between `Routine Alarm`, `Mechanical Fault`, and `Complex Intermittent` -> verify min/max diagnosis ranges, monthly hours saved, INR value, and break-even faults recalculate immediately.
26. **Editable Assumptions**: Modify hourly downtime cost (INR), monthly faults, or Live API audio token rates -> verify voice cost/fault and midpoint net benefit update live.
27. **Recorded Session Telemetry**: Verify completed voice sessions appear in `Recorded Voice Session Telemetry` with measured `TTFA`, `Tool ms`, `Barge-In`, cost USD, and outcome.
