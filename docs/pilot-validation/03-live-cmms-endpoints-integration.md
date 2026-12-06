# Live CMMS Endpoints & ERP Integration Guide

**Application:** YantraVoice (Phase 1 — Shop-Floor Voice Maintenance Copilot)  
**Connector Module:** `server/cmmsConnector.ts`  
**API Contracts JSON:** [`data/cmms_api_contracts.json`](./data/cmms_api_contracts.json)

---

## 1. Architecture Overview

YantraVoice operates in two cleanly separated persistence modes with **zero browser-side secrets**:

1. **Firestore Standalone Mode (`mode: "firestore_standalone"`)** — Default when `CMMS_BASE_URL` is unset. All staged drafts, work orders, reorder requests, and spare parts inventory updates commit atomically inside Cloud Firestore transactions with strict 120-second `draftId` write guards.
2. **Live CMMS Dual-Write Mode (`mode: "live_cmms"`)** — Activated automatically when `CMMS_BASE_URL` and `CMMS_API_TOKEN` are configured in the server environment (or Google Cloud Secret Manager on Cloud Run). Confirmed work orders are committed atomically to Firestore AND dispatched server-side to the plant's external CMMS/ERP REST API using `draftId` as an `Idempotency-Key` header.

```
[Plant Terminal Headset]
        │  1. Voice / Tap Confirm (draftId, 120s TTL)
        ▼
[Express + WS Server (`server/liveBridge.ts`)]
        │  2. CmmsDraftGuard checks single-use draftId & callId
        │  3. Atomic Firestore transaction (stock decrement + WO write)
        │  4. LiveCmmsConnector (`server/cmmsConnector.ts`)
        │     ├── Validates host against private/metadata IP blocklist & CMMS_ALLOWED_HOSTS
        │     ├── Maps WorkOrderDraft -> Provider Schema (SAP PM / Maximo / MaintainX / UpKeep / REST)
        │     ├── Attaches server-side Bearer token + Idempotency-Key: <draftId>
        │     └── Retries transient 429 / 502 / 503 / 504 with bounded AbortController timeout
        ▼
[External Plant CMMS / ERP REST Gateway]
```

---

## 2. Threat Summary Table (5 Threat Zones)

| Threat Zone | Risk Scenario | Countermeasure Implemented |
| :--- | :--- | :--- |
| **1. Input Surfaces** | Malformed work order fields, oversized strings, negative quantities, or invalid status strings sent to `/api/cmms/*`. | Strict server-side sanitization (`sanitizeId`, `sanitizeSku`, `sanitizeUpperCode`, `sanitizeBinLocation`, `clampInt(qty, 1, 10)`) and enum validation (`Open \| In Progress \| Resolved`) prior to outbound dispatch. |
| **2. Planning & Reasoning** | Model hallucinating a commit or double-firing `commit_work_order` due to shop-floor noise or network retry. | Two-step confirmation (`stage_work_order` -> verbal/tap confirm -> `commit_work_order`), 120-second single-use `draftId` TTL, and `callId` + `draftId` deduplication inside `CmmsDraftGuard` paired with outbound `Idempotency-Key: <draftId>`. |
| **3. Tool Execution** | Outbound server requests redirected to cloud metadata (`169.254.169.254`, `metadata.google.internal`) or internal RFC1918/loopback services. | `validateCmmsBaseUrl()` + `isBlockedInternalHost()` block loopback (`127.0.0.0/8`, `::1`), RFC1918 (`10/8`, `172.16/12`, `192.168/16`), link-local (`169.254/16`), CGNAT (`100.64/10`), and non-HTTPS URLs in production, plus optional `CMMS_ALLOWED_HOSTS` exact host allowlist. |
| **4. Memory & State** | External CMMS outage causing lost shop-floor work orders or negative inventory counts. | Firestore atomic transaction commits first and preserves non-negative stock invariants (`>= 0`); out-of-stock SKUs (`SKU-BRG-08`) automatically route to `reorder_request` (`PR01` / `MXPR`). External push failures emit an explicit warning without dropping the Firestore ledger record. |
| **5. Inter-System Communication** | Credential leakage to browser clients, logs, or Git repositories. | `CMMS_API_TOKEN` is read strictly from server `process.env` (never returned by `/api/cmms/status`, never prefixed with `VITE_`, and never accepted in URLs). Credentials embedded in `CMMS_BASE_URL` are rejected. |

---

## 3. YantraVoice Server CMMS REST Endpoints

All endpoints are mounted on the unified Express server (`server.ts`) behind top-level JSON parsing middleware:

| Method & Path | Purpose | Validation & Behavior |
| :--- | :--- | :--- |
| `GET /api/cmms/status` | Returns connector readiness (`configured`, `mode`, `provider`, `endpointHost`, `authConfigured`, `lastSyncStatus`, `lastSyncMessage`). | Never returns `CMMS_API_TOKEN` or full auth headers. |
| `POST /api/cmms/inventory/sync` | Pulls live spare parts counts & bin locations from the external CMMS (`GET /api/v1/spare-parts`, `/oslc/os/mxinvbalance`, or `/v1/inventory`). | Returns `409` cleanly in standalone mode; normalizes up to 500 SKUs on live sync. |
| `POST /api/cmms/work-orders` | Dispatches a confirmed maintenance order or urgent reorder request to the configured external CMMS. | Requires `draftId`, `orderNumber`, `faultCode`, `partSku`. Sends `Idempotency-Key: <draftId>`. |
| `PATCH /api/cmms/work-orders/:orderNumber/status` | Propagates `Open -> In Progress -> Resolved` transitions when operators advance tickets in the CMMS tab. | Rejects any status outside `Open`, `In Progress`, `Resolved` with HTTP `400`. |

---

## 4. Supported External CMMS Providers & Payload Mapping

Full JSON schemas and sample payloads are stored in [`data/cmms_api_contracts.json`](./data/cmms_api_contracts.json).

| `CMMS_PROVIDER` | Target System | Work Order Endpoint | Reorder Endpoint | Inventory Endpoint |
| :--- | :--- | :--- | :--- | :--- |
| `sap_pm` | SAP S/4HANA PM / OData Gateway | `POST /api/v1/maintenance-orders` (`PM01`) | `POST /api/v1/purchase-requisitions` (`PR01`) | `GET /api/v1/spare-parts` |
| `maximo` | IBM Maximo OSLC API | `POST /oslc/os/mxwo` (`CM`) | `POST /oslc/os/mxpr` (`PR`) | `GET /oslc/os/mxinvbalance` |
| `maintainx` | MaintainX REST v1 | `POST /v1/workorders` | `POST /v1/workorders` (`SparePartReorder`) | `GET /v1/inventory` |
| `upkeep` | UpKeep REST v1 | `POST /v1/workorders` | `POST /v1/workorders` (`SparePartReorder`) | `GET /v1/inventory` |
| `generic_rest` | Custom Plant ERP / REST Bridge | `POST /v1/work-orders` | `POST /v1/reorder-requests` | `GET /v1/inventory` |

---

## 5. Configuration & Google Cloud Secret Manager Deployment

### 5.1 Environment Variables (Server-Side Only)

Add these values to your server runtime (never commit real tokens to Git; placeholders are documented in `.env.example`):

```bash
CMMS_PROVIDER="sap_pm"                           # generic_rest | sap_pm | maximo | maintainx | upkeep
CMMS_BASE_URL="https://cmms-api.yourplant.com"   # Must be HTTPS in production; no internal/metadata IPs
CMMS_API_TOKEN="<stored-in-secret-manager>"      # Injected server-side only
CMMS_AUTH_HEADER="Authorization"                 # Defaults to Bearer <token>; or use "apikey" / "MAXAUTH"
CMMS_ALLOWED_HOSTS="cmms-api.yourplant.com"      # Comma-separated exact host allowlist
CMMS_TIMEOUT_MS="8000"                           # Bounded 1000..30000 ms
```

### 5.2 Store `CMMS_API_TOKEN` in Google Cloud Secret Manager (Cloud Run)

```bash
# 1. Create and populate the CMMS token secret
gcloud secrets create CMMS_API_TOKEN --replication-policy="automatic"
echo -n "YOUR_LIVE_CMMS_BEARER_TOKEN" | gcloud secrets versions add CMMS_API_TOKEN --data-file=-

# 2. Grant the Cloud Run runtime service account access
gcloud secrets add-iam-policy-binding CMMS_API_TOKEN \
  --member="serviceAccount:YOUR_PROJECT_NUMBER-compute@developer.gserviceaccount.com" \
  --role="roles/secretmanager.secretAccessor"

# 3. Deploy Cloud Run with both GEMINI_API_KEY and CMMS_API_TOKEN bound from Secret Manager
gcloud run deploy yantravoice \
  --source . \
  --region asia-south1 \
  --set-env-vars="CMMS_PROVIDER=sap_pm,CMMS_BASE_URL=https://cmms-api.yourplant.com,CMMS_ALLOWED_HOSTS=cmms-api.yourplant.com" \
  --set-secrets="GEMINI_API_KEY=GEMINI_API_KEY:latest,CMMS_API_TOKEN=CMMS_API_TOKEN:latest"
```

---

## 6. Automated Unit Test Coverage (`server/core.test.ts`)

The connector is covered by deterministic `node:test` suites (`npx tsx --test server/core.test.ts`):
- **Destination safety check:** Rejects `127.0.0.1`, `169.254.169.254`, `metadata.google.internal`, `10.20.30.40`, `192.168.1.50`, and non-allowlisted hosts; accepts explicitly allowlisted public HTTPS hosts.
- **Provider schema mapping:** Verifies exact field mappings for `sap_pm` (`OrderNumber`, `MaterialNumber`, `Priority`), `maximo` (`wonum`, `itemnum`), `maintainx` (`idempotencyKey`), and `generic_rest` (`draftId`).
- **Idempotency & transient retry:** Verifies `Idempotency-Key: <draftId>` and `Authorization: Bearer ...` headers are sent and that a transient `HTTP 503` automatically retries once and succeeds on attempt 2.

---

## 7. Functional Walkthrough & Verification Test Cases

| Step | Action | Expected Result |
| :--- | :--- | :--- |
| **TC-CMMS-01** | Call `GET /api/cmms/status` without `CMMS_BASE_URL` set. | Returns HTTP `200` with `configured: false`, `mode: "firestore_standalone"`, and no token fields. |
| **TC-CMMS-02** | Open the **CMMS & Inventory** tab in YantraVoice UI. | Top connector banner accurately shows **Built-In Plant Ledger (ERP Integration Ready)** with supported ERP/CMMS providers. |
| **TC-CMMS-03** | Call `POST /api/cmms/inventory/sync` while unconfigured. | Returns HTTP `409` with clear setup message instead of silent failure or fake inventory. |
| **TC-CMMS-04** | Call `POST /api/cmms/work-orders` missing `draftId`. | Returns HTTP `400` rejecting malformed payload before reaching connector. |
| **TC-CMMS-05** | Set `CMMS_BASE_URL`, `CMMS_PROVIDER`, `CMMS_ALLOWED_HOSTS`, and `CMMS_API_TOKEN` pointing to a staging CMMS endpoint, then confirm a staged voice work order (`DRF-...`). | Firestore commits atomically AND server dispatches `POST` to external CMMS with `Idempotency-Key: DRF-...`; UI shows sync confirmation notice with external order ID. |
| **TC-CMMS-06** | Click **Start Work** (`Open -> In Progress`) or **Mark Resolved** (`In Progress -> Resolved`) on a work order row. | Firestore updates status and fires `PATCH /api/cmms/work-orders/:orderNumber/status` to mirror lifecycle state in external CMMS. |
| **TC-CMMS-07** | Attempt to configure `CMMS_BASE_URL=http://169.254.169.254/latest/meta-data`. | `validateCmmsBaseUrl` blocks the host immediately; `/api/cmms/status` reports `configured: false` with blocked-host reason. |
