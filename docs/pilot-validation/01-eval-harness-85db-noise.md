# 30-Query Eval Harness & 85 dB Industrial Machine Noise Validation

**Raw 30-Query Dataset:** [`data/eval_30_queries_results.json`](./data/eval_30_queries_results.json)  
**Raw 85 dB Noisy Audio Dataset:** [`data/eval_85db_noisy_audio_results.json`](./data/eval_85db_noisy_audio_results.json)  
**Calibrated 85 dB Noise Bed WAV:** [`audio/plant_floor_85db_noise_bed.wav`](./audio/plant_floor_85db_noise_bed.wav)  
**Source Modules:** `server/eval/runEval.ts`, `server/eval/audioNoiseTools.ts`, `server/eval/runNoisyAudioEval.ts`

---

## 1. 30-Query Multilingual Evaluation Harness Results

Executed live on `2026-12-01T04:13:24.875Z` against `HybridRetrievalEngine` (`gemini-embedding-2` 768-dim multilingual embeddings + exact fault-code/SKU & cross-language lexical fusion):

| Metric | Measured Value |
| :--- | :--- |
| Retrieval Mode | `hybrid_embedding` (`gemini-embedding-2`) |
| Total Queries | **30** (English, Hindi/Hinglish, Tamil/Tanglish, Marathi) |
| Passed Queries | **30 / 30 (100.0%)** |
| Out-of-Corpus `NO_SOURCE_FOUND` Accuracy | **100.0% (3 / 3 refused)** |
| LOTO Safety Step Accuracy | **100.0% (2 / 2 verified)** |
| `p50` Tool Latency | **356 ms** |
| `p95` Tool Latency | **474 ms** |
| Average Tool Latency | **364.4 ms** |

### Language & Category Breakdown (30-Query Suite)

| Language / Category | Queries | Passed | Pass Rate | Notes |
| :--- | :---: | :---: | :---: | :--- |
| English (`en-IN`) | 10 | 10 | **100%** | OEM manuals, historical tickets (`WO-2231`, `WO-2198`, `WO-2089`), shift log, out-of-corpus Robot Arm `ALM-999` |
| Hindi / Hinglish (`hi-IN`) | 8 | 8 | **100%** | Devanagari + Hinglish (`Press 3 E-47`, `CNC ALM-304`, `Conveyor VFD-12`, `Compressor ERR-88`, LOTO, Boiler `X-999` refusal) |
| Tamil / Tanglish (`ta-IN`) | 6 | 6 | **100%** | Press 3 `E-47`, CNC `ALM-304` + LOTO, Conveyor `VFD-12`, Compressor `ERR-88`, Forklift `E-999` refusal |
| Marathi (`mr-IN`) | 6 | 6 | **100%** | Devanagari Marathi queries across all 4 machines including compressor tank venting procedure |
| Out-of-Corpus (`Q28`–`Q30`) | 3 | 3 | **100%** | Zero hallucinations — all returned `noSourceFound: true` with empty hits |

---

## 2. Calibrated 85 dB SPL Industrial Machine Noise Model

To validate voice retrieval under real shop-floor acoustics (where personal phones are prohibited and technicians speak through plant-issued noise-cancelling headsets or bay terminals in 85 dB machinery zones), `server/eval/audioNoiseTools.ts` synthesizes a deterministic, reproducible **16 kHz mono 16-bit PCM** industrial noise bed (`audio/plant_floor_85db_noise_bed.wav`, seed `85001`, normalized to `-14 dBFS` RMS reference):

1. **Hydraulic Press Motor & Pump Harmonics:** `60 Hz`, `120 Hz`, `180 Hz` tonal low-end hum.
2. **CNC High-Speed Spindle & Compressor Whine:** Frequency-modulated `420 Hz` carrier + `840 Hz` and `1680 Hz` upper harmonics.
3. **Broadband Conveyor & Pneumatic Exhaust Rumble:** Cascaded pink-noise + brown-noise filter bank.
4. **Periodic Hydraulic Ram Stroke Transients:** Sharp exponential impact impulses (`95 Hz` thump + broadband burst) repeating every `1.4 s`.

### Acoustic Test Conditions

Every clean 16 kHz technician utterance is padded with `0.35 s` of pure leading and trailing 85 dB ambient noise (testing real voice activity onset/offset) and evaluated under two calibrated SNR tiers:

| Condition | Target SNR | Acoustic Equivalent on Plant Floor | Active Speech RMS vs Noise RMS |
| :--- | :---: | :--- | :--- |
| **Condition A: Industrial Headset** | **+6.0 dB SNR** | Close-talk noise-cancelling plant headset (~91 dB speech at boom mic vs 85 dB bay noise) | `speechRms / noiseRms = 2.00×` |
| **Condition B: Open-Mic Stress** | **0.0 dB SNR** | Unshielded open terminal mic in 85 dB bay (equal speech and machinery noise energy) | `speechRms / noiseRms = 1.00×` |

---

## 3. Measured 85 dB Machine Noise Validation Results

Executed live on `2026-12-01T04:14:47.646Z` across 8 real generated Tamil & Marathi technician audio clips (`16` total noisy ASR + hybrid retrieval evaluations):

| Metric | Condition A (+6 dB Headset SNR) | Condition B (0 dB Open-Mic Stress) |
| :--- | :---: | :---: |
| End-to-End Retrieval Accuracy | **100.0% (8 / 8)** | **100.0% (8 / 8)** |
| Tamil / Tanglish (`ta-IN`) | **100.0% (4 / 4)** | **100.0% (4 / 4)** |
| Marathi / Minglish (`mr-IN`) | **100.0% (4 / 4)** | **100.0% (4 / 4)** |
| Out-of-Corpus `NO_SOURCE_FOUND` | **100.0% (1 / 1)** | **100.0% (1 / 1)** |
| LOTO Safety Steps Retrieved | **100.0% (2 / 2)** | **100.0% (2 / 2)** |
| Average Noisy ASR Latency | **1,932.6 ms** | **3,067.4 ms** |
| Average Hybrid Retrieval Latency | **335.5 ms** | **354.0 ms** |

---

## 4. Real Production Defect Caught & Fixed by 85 dB Noise Testing

Running real noisy audio through the full TTS → 85 dB DSP Mixer → Gemini ASR → Hybrid Retrieval pipeline uncovered a real production bug that clean text tests had masked:

- **Observed Failure (Run 1):** Under 85 dB machine noise, ASR naturally transcribed `"ERR-88"` with a space (`"ERR 88"`) instead of a hyphen on case `MR-04` (`Air Compressor 1`). In `server/retrieval.ts`, the original regex `\b(?:E|ALM|VFD|ERR|WO|SKU)[-\s]?[A-Z0-9]{1,8}\b` evaluated `E` before `ERR` and allowed pure letters, matching `"ERR"` as an unknown `E`-code and triggering a false `NO_SOURCE_FOUND` refusal — dropping initial `+6 dB SNR` accuracy from `100%` to `75%` and LOTO safety retrieval to `50%`.
- **Root-Cause Fix (`server/retrieval.ts`):** Reordered prefix alternation longest-first and required numeric digits after every fault/SKU prefix:
  ```ts
  /\b(?:SKU[-\s]?[A-Z]{2,5}[-\s]?\d{1,4}|(?:ALM|VFD|ERR|WO|E)[-\s]?\d{1,4})\b/gi
  ```
- **Verification (Run 2 + Regression Test):** Added an explicit unit test in `server/core.test.ts` (`extractFaultCodesFromQuery: extracts spaced ASR codes...`) and re-ran the full live 85 dB suite — raising accuracy from **75.0% → 100.0%** at `+6 dB SNR` and **100.0%** at `0 dB SNR` with zero false refusals and 100% out-of-corpus refusal intact.

---

## 5. Walkthrough Test Cases

| Test ID | Steps | Expected Outcome |
| :--- | :--- | :--- |
| **TC-EVAL-01** | Open **Knowledge Base → Accuracy Check (30 Tests)** and click **Run 30-Query Accuracy Check**. | Displays `30 / 30 (100%)` Overall Accuracy, `100%` Safety Refusals, `100%` LOTO Safety, Typical Lookup `< 500 ms`. |
| **TC-EVAL-02** | Run `POST /api/eval/run-noisy-audio`. | Generates `plant_floor_85db_noise_bed.wav`, 8 clean + 8 noisy WAV clips, and writes updated JSON reports under `docs/pilot-validation/data/`. |
| **TC-EVAL-03** | Run `npx tsx --test server/core.test.ts`. | Verifies WAV 16-bit PCM roundtrip, 24 kHz → 16 kHz resampling, exact `+6.0 dB` & `0.0 dB` SNR mixing, and spaced ASR code extraction (`ERR 88`, `SKU BRG 08`). |
| **TC-EVAL-04** | In **Voice Desk**, expand **Test Audio Clips**, click **Load 85 dB Test Clips**, start a voice session, and click **Play Live** on `mr_compressor_err88_loto_85db_snr6.wav`. | Live session transcribes the noisy Marathi utterance, invokes `search_knowledge`, cites `OEM-CMP-A1-031 (p.31)`, and reads back LOTO tank venting steps. |
