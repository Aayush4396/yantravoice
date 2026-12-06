# YantraVoice Pilot Validation Package

**Path:** `docs/pilot-validation/`  
**Validation Timestamp:** `2026-12-01T04:14:47.646Z`  
**Scope:** End-to-end validation of the three pilot readiness criteria requested by the engineering & plant operations review team:
1. **30-Query Multilingual Eval Harness & 85 dB Machine Noise Validation**
2. **Tamil/Tanglish (`ta-IN`) & Marathi/Minglish (`mr-IN`) Code-Switching Audio & ASR/RAG Verification**
3. **Live External CMMS Endpoints Integration (SAP PM, IBM Maximo, MaintainX, UpKeep, Generic REST)**

---

## Executive Validation Scorecard (Measured Live)

| Validation Track | Metric | Measured Result | Target / Gate | Status |
| :--- | :--- | :--- | :--- | :--- |
| **30-Query Multilingual Eval** | Top-1 Citation Hit Rate (`gemini-embedding-2` hybrid) | **100.0% (30 / 30)** | ≥ 90% | PASS |
| **30-Query Multilingual Eval** | Out-of-Corpus `NO_SOURCE_FOUND` Refusal | **100.0% (3 / 3)** | 100% | PASS |
| **30-Query Multilingual Eval** | LOTO Safety Step Verification | **100.0% (2 / 2)** | 100% | PASS |
| **30-Query Multilingual Eval** | Retrieval Tool Latency (`p50` / `p95` / `avg`) | **356 ms / 474 ms / 364.4 ms** | < 1000 ms | PASS |
| **85 dB Machine Noise (+6 dB Headset SNR)** | Tamil & Marathi Audio End-to-End Retrieval | **100.0% (8 / 8)** | ≥ 90% | PASS |
| **85 dB Machine Noise (+6 dB Headset SNR)** | Tamil/Tanglish (`ta-IN`) Accuracy | **100.0% (4 / 4)** | ≥ 90% | PASS |
| **85 dB Machine Noise (+6 dB Headset SNR)** | Marathi/Minglish (`mr-IN`) Accuracy | **100.0% (4 / 4)** | ≥ 90% | PASS |
| **85 dB Machine Noise (+6 dB Headset SNR)** | Noisy Out-of-Corpus Refusal / LOTO Safety | **100.0% / 100.0%** | 100% | PASS |
| **85 dB Machine Noise (0 dB Open-Mic Stress)** | Extreme 85 dB Equal-Energy Stress Accuracy | **100.0% (8 / 8)** | Stress test | PASS |
| **Live CMMS Endpoints & Guards** | Unit & Integration Tests (`node:test`) | **24 / 24 passing** | 100% | PASS |

---

## Folder Contents & Artifact Index

```text
docs/pilot-validation/
├── README.md                                  # This executive summary & artifact map
├── YantraVoice-Deck.pdf                       # 10-slide YantraVoice presentation deck (16:9 PDF)
├── YantraVoice-Phase1-Prototype-Brief.pdf     # Finalized 4-page executive prototype brief PDF
├── YantraVoice-Phase1-Demo.mp4                # 1m 42s narrated 720p HD product demo walkthrough
├── 01-eval-harness-85db-noise.md              # 30-query harness + 85 dB industrial noise DSP & results
├── 02-tamil-marathi-code-switching.md         # Tamil/Marathi scripts, noisy ASR transcripts & audio manifest
├── 03-live-cmms-endpoints-integration.md      # Live CMMS REST bridge, Threat Model, Secret Manager & tests
├── data/
│   ├── eval_30_queries_results.json           # Full measured 30-query JSON output (30/30 passed)
│   ├── eval_85db_noisy_audio_results.json     # Full measured +6 dB & 0 dB SNR noisy audio JSON report
│   ├── tamil_marathi_test_corpus.json         # Structured 8-case Tamil & Marathi test corpus definition
│   └── cmms_api_contracts.json                # Request/response schemas for SAP PM, Maximo, MaintainX, UpKeep, REST
└── audio/                                     # 17 real 16 kHz mono 16-bit PCM WAV files (playable & streamable)
    ├── plant_floor_85db_noise_bed.wav         # 10 s calibrated 85 dB SPL industrial plant noise bed
    ├── ta_press3_e47_clean.wav                # Tamil/Tanglish: Hydraulic Press 3 E-47 (clean)
    ├── ta_press3_e47_85db_snr6.wav            # Tamil/Tanglish: Hydraulic Press 3 E-47 (85 dB noise, +6 dB SNR)
    ├── ta_cnc_alm304_clean.wav                # Tamil/Tanglish: CNC Spindle 2 ALM-304 LOTO (clean)
    ├── ta_cnc_alm304_85db_snr6.wav            # Tamil/Tanglish: CNC Spindle 2 ALM-304 LOTO (85 dB noise, +6 dB SNR)
    ├── ta_conveyor_vfd12_clean.wav            # Tamil/Tanglish: Conveyor Line B VFD-12 SKU-BRG-08 (clean)
    ├── ta_conveyor_vfd12_85db_snr6.wav        # Tamil/Tanglish: Conveyor Line B VFD-12 SKU-BRG-08 (85 dB noise, +6 dB SNR)
    ├── ta_outofcorpus_forklift_clean.wav      # Tamil/Tanglish: Out-of-corpus Forklift E-999 (clean)
    ├── ta_outofcorpus_forklift_85db_snr6.wav  # Tamil/Tanglish: Out-of-corpus Forklift E-999 (85 dB noise, +6 dB SNR)
    ├── mr_press3_e47_clean.wav                # Marathi/Minglish: Hydraulic Press 3 E-47 (clean)
    ├── mr_press3_e47_85db_snr6.wav            # Marathi/Minglish: Hydraulic Press 3 E-47 (85 dB noise, +6 dB SNR)
    ├── mr_cnc_alm304_clean.wav                # Marathi/Minglish: CNC Spindle 2 ALM-304 (clean)
    ├── mr_cnc_alm304_85db_snr6.wav            # Marathi/Minglish: CNC Spindle 2 ALM-304 (85 dB noise, +6 dB SNR)
    ├── mr_conveyor_vfd12_clean.wav            # Marathi/Minglish: Conveyor Line B VFD-12 SKU-BRG-08 (clean)
    ├── mr_conveyor_vfd12_85db_snr6.wav        # Marathi/Minglish: Conveyor Line B VFD-12 SKU-BRG-08 (85 dB noise, +6 dB SNR)
    ├── mr_compressor_err88_loto_clean.wav     # Marathi/Minglish: Air Compressor 1 ERR-88 LOTO (clean)
    └── mr_compressor_err88_loto_85db_snr6.wav # Marathi/Minglish: Air Compressor 1 ERR-88 LOTO (85 dB noise, +6 dB SNR)
```

---

## Reproducing All Checks Locally

```bash
# 1. Run all 24 unit & security tests (retrieval, CMMS guard, live CMMS SSRF/retry, DSP/SNR, Firestore rules)
npx tsx --test server/core.test.ts src/shared/logic.test.ts firestore.rules.test.ts

# 2. Re-run the live 30-query multilingual evaluation harness
curl -sS -X POST http://localhost:3000/api/eval/run | jq '{mode, hitRatePct, noSourceAccuracyPct, lotoAccuracyPct, p50ToolMs, p95ToolMs}'

# 3. Re-run the full 85 dB noisy Tamil/Marathi audio pipeline (regenerates JSON reports & WAV clips)
curl -sS -X POST http://localhost:3000/api/eval/run-noisy-audio | jq '{summary, eval30Summary}'

# 4. Inspect live CMMS connector status & pilot audio manifest
curl -sS http://localhost:3000/api/cmms/status | jq .
curl -sS http://localhost:3000/api/pilot-audio | jq '{folder, count}'
```

> **Live UI Testing Tip:** Open the **Voice Desk** tab, expand **PCM Clip Runner**, click **Load 85 dB TA/MR Clips**, start a voice session, and click **Stream 1× Live** on any `_85db_snr6.wav` clip to test real-time 85 dB Tamil/Marathi voice streaming against the live Gemini Live API session.
