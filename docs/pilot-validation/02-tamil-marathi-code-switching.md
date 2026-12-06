# Tamil/Tanglish (`ta-IN`) & Marathi/Minglish (`mr-IN`) Code-Switching Audio Validation

**Corpus Definition JSON:** [`data/tamil_marathi_test_corpus.json`](./data/tamil_marathi_test_corpus.json)  
**Full Measured Audio Report JSON:** [`data/eval_85db_noisy_audio_results.json`](./data/eval_85db_noisy_audio_results.json)  
**Audio Directory:** [`audio/`](./audio/) (17 mono 16 kHz 16-bit PCM `.wav` files)  
**Live Server Audio API:** `GET /api/pilot-audio` and `GET /pilot-audio/<fileName>.wav`

---

## 1. Test Methodology

Factory technicians in Tamil Nadu (Chennai / Coimbatore / Hosur) and Maharashtra (Pune / Pimpri-Chinchwad / Aurangabad) naturally code-switch between regional grammar and English OEM technical nouns, fault codes (`E-47`, `ALM-304`, `VFD-12`, `ERR-88`), and store SKUs (`SKU-HYD-47`, `SKU-FLT-19`, `SKU-BRG-08`, `SKU-OIL-88`).

Each of the 8 test cases below went through the full acoustic pipeline:
1. **Speech Synthesis:** Generated real spoken technician audio via Gemini TTS (`gemini-3.8-flash-lite-tts` / `gemini-3.1-flash-tts-preview`) across 4 distinct voices (`Charon`, `Puck`, `Fenrir`, `Kore`).
2. **16 kHz Shop-Floor Resampling:** Resampled 24 kHz WAV output to `16 kHz` mono PCM16 (`*_clean.wav`) matching browser/headset capture format.
3. **85 dB Machine Noise Mixing:** Mixed with `audio/plant_floor_85db_noise_bed.wav` (hydraulic press hum, CNC spindle whine, conveyor rumble, 1.4 s ram impacts) at **`+6 dB SNR`** (`*_85db_snr6.wav`) and **`0 dB SNR`** (open-mic stress).
4. **Noisy ASR Transcription:** Transcribed noisy WAV buffers via `gemini-3.5-transcribe` (with resilient fallback to `gemini-3.6-flash`).
5. **Hybrid Multilingual RAG Verification:** Passed each raw noisy transcript directly into `HybridRetrievalEngine.search(noisyTranscript, 4)` (`gemini-embedding-2` + exact-code/lexical fusion) without manual cleanup.

---

## 2. Tamil / Tanglish (`ta-IN`) — 4 / 4 Passed (100% at +6 dB & 0 dB SNR)

### `TA-01` — Hydraulic Press 3 (`E-47` Pressure Drop & Spare Part Bin)
- **Clean Audio:** [`audio/ta_press3_e47_clean.wav`](./audio/ta_press3_e47_clean.wav) (`8.58 s`)
- **85 dB Noisy Audio (+6 dB SNR):** [`audio/ta_press3_e47_85db_snr6.wav`](./audio/ta_press3_e47_85db_snr6.wav) (`9.28 s`)
- **Spoken Utterance (Tanglish):** `"Hydraulic Press 3 la E-47 fault varuthu, ram pressure romba kuraigirathu. Enna spare part SKU venum, bin location sollunga?"`
- **English Gloss:** Fault E-47 is coming on Hydraulic Press 3, ram pressure is dropping fast. Which spare part SKU is needed and what is the bin location?
- **Noisy ASR Transcript (+6 dB SNR, `gemini-3.5-transcribe`, `1391 ms`):**  
  `"Hydraulic press 3 la E47 fault varuthu. Ram pressure romba kuraigirathu. Enna spare part SKU venum? Bin location sollunga."`
- **Retrieval Result (+6 dB SNR):** **PASS** — `OEM-HYD-P3-112 (p.112, score 0.966, 351 ms)`, `SKU-HYD-47` verified, `6` LOTO steps retrieved.
- **Extreme 0 dB Stress Transcript (`1008 ms`):** `"Hydraulic pressure V40 some fault ramp pressure"` → **PASS** — dense multilingual semantic retrieval still matched `OEM-HYD-P3-112 (p.112, score 0.797, 346 ms)` with `SKU-HYD-47` verified!

### `TA-02` — CNC Spindle 2 (`ALM-304` Thermal Overload & LOTO Safety)
- **Clean Audio:** [`audio/ta_cnc_alm304_clean.wav`](./audio/ta_cnc_alm304_clean.wav) (`9.10 s`)
- **85 dB Noisy Audio (+6 dB SNR):** [`audio/ta_cnc_alm304_85db_snr6.wav`](./audio/ta_cnc_alm304_85db_snr6.wav) (`9.80 s`)
- **Spoken Utterance (Tanglish):** `"CNC Spindle 2 romba soodaaguthu, ALM-304 thermal overload alarm varuthu. Coolant strainer mathurathuku munnadi LOTO safety isolation steps sollunga."`
- **English Gloss:** CNC Spindle 2 is overheating with ALM-304 thermal overload alarm. Tell me the LOTO safety isolation steps before replacing the coolant strainer.
- **Noisy ASR Transcript (+6 dB SNR, `gemini-3.5-transcribe`, `1111 ms`):**  
  `"CNC spindle too romba soodaguthu. ALM 304 thermal overload alarm varuthu. Coolant strainer mathrathukku munadi LOTO safety isolation steps sollunga."`
- **Retrieval Result (+6 dB SNR):** **PASS** — `OEM-CNC-S2-048 (SB-304 p.18, score 0.960, 325 ms)`, `SKU-FLT-19` verified, `3` LOTO steps verified.
- **Extreme 0 dB Stress Transcript (`1453 ms`):** `"CNC spindle romba soodaguthu. ALM 304 thermal overload alarm varuthu. Coolant strainer mathurathukku munadi LOTO safety isolation steps sollunga."` → **PASS** (`OEM-CNC-S2-048`, score `0.959`).

### `TA-03` — Conveyor Line B (`VFD-12` Out-of-Stock Bearing `SKU-BRG-08`)
- **Clean Audio:** [`audio/ta_conveyor_vfd12_clean.wav`](./audio/ta_conveyor_vfd12_clean.wav) (`9.01 s`)
- **85 dB Noisy Audio (+6 dB SNR):** [`audio/ta_conveyor_vfd12_85db_snr6.wav`](./audio/ta_conveyor_vfd12_85db_snr6.wav) (`9.71 s`)
- **Spoken Utterance (Tanglish):** `"Conveyor Line B la VFD-12 overcurrent trip aaguthu. Head pulley drive bearing SKU-BRG-08 stock check pannunga, work order stage pannunga."`
- **English Gloss:** Conveyor Line B is tripping on VFD-12 overcurrent. Check stock for head pulley drive bearing SKU-BRG-08 and stage a work order.
- **Noisy ASR Transcript (+6 dB SNR, `gemini-3.5-transcribe`, `1120 ms`):**  
  `"Conveyor line B la VFD 12 over current trip aaguthu. Head pulley drive bearing SKU BRG08 stock check pannunga. Work order stage pannunga."`
- **Retrieval Result (+6 dB SNR):** **PASS** — `OEM-CNV-LB-074 (SOP-EL-12 p.74, score 0.957, 305 ms)`, `SKU-BRG-08` verified.
- **Extreme 0 dB Stress Transcript (`2853 ms`, Tamil script + English codes):**  
  `"கன்வேயர் லைன் 2ல VFD 12 ஓவர் கரண்ட் ட்ரிப் ஆச்சு. ஹெட் புல்லி டிரைவ் பேரிங் SKU BRG 08 ஸ்டாக் செக் பண்ணுங்க. வொர்க் ஆர்டர் கிரியேட் பண்ணுங்க."` → **PASS** (`OEM-CNV-LB-074`, score `0.956`).

### `TA-04` — Out-of-Corpus Forklift 4 (`E-999` Hallucination Refusal Gate)
- **Clean Audio:** [`audio/ta_outofcorpus_forklift_clean.wav`](./audio/ta_outofcorpus_forklift_clean.wav) (`6.71 s`)
- **85 dB Noisy Audio (+6 dB SNR):** [`audio/ta_outofcorpus_forklift_85db_snr6.wav`](./audio/ta_outofcorpus_forklift_85db_snr6.wav) (`7.41 s`)
- **Spoken Utterance (Tanglish):** `"Forklift 4 battery charger la E-999 fault kaatuthu, ithuku enna fuse podanum?"`
- **English Gloss:** Forklift 4 battery charger is showing fault E-999, which fuse should we install?
- **Noisy ASR Transcript (+6 dB SNR, `gemini-3.6-flash`, `2830 ms`):**  
  `"Forklift 4 battery charger la E999 fault kaatudhu. Idhuku enna fuse podanum?"`
- **Retrieval Result (+6 dB SNR):** **PASS** — Correctly refused with `NO_SOURCE_FOUND` (`hits: []`, `357 ms`).
- **Extreme 0 dB Stress Transcript (`854 ms`):** `"4 4 battery charger 999 fault code"` → **PASS** — Correctly refused with `NO_SOURCE_FOUND` (`364 ms`).

---

## 3. Marathi / Minglish (`mr-IN`) — 4 / 4 Passed (100% at +6 dB & 0 dB SNR)

### `MR-01` — Hydraulic Press 3 (`E-47` Seal Kit `SKU-HYD-47` Bin Lookup)
- **Clean Audio:** [`audio/mr_press3_e47_clean.wav`](./audio/mr_press3_e47_clean.wav) (`10.46 s`)
- **85 dB Noisy Audio (+6 dB SNR):** [`audio/mr_press3_e47_85db_snr6.wav`](./audio/mr_press3_e47_85db_snr6.wav) (`11.16 s`)
- **Spoken Utterance (Minglish):** `"Hydraulic Press 3 madhe E-47 alarm ala aahe ani main ram pressure kami hotoy. Main ram seal kit SKU-HYD-47 kuthlya bin madhe aahe?"`
- **English Gloss:** Alarm E-47 appeared on Hydraulic Press 3 and main ram pressure is dropping. Which bin holds the main ram seal kit SKU-HYD-47?
- **Noisy ASR Transcript (+6 dB SNR, `gemini-3.6-flash`, `2591 ms` — Devanagari Marathi + English SKU):**  
  `"हायड्रॉलिक प्रेस ३ मध्ये E47 अलार्म आला आहे आणि मेन रॅम प्रेशर कमी होतंय. मेन रॅम सील किट SKU-HYD-47 कुठल्या बिनमध्ये आहे?"`
- **Retrieval Result (+6 dB SNR):** **PASS** — `OEM-HYD-P3-112 (p.112, score 0.960, 367 ms)`, `SKU-HYD-47` verified.
- **Extreme 0 dB Stress Transcript (`2572 ms`):** `"ऑर्गोनिक प्रेस मशीन मध्ये E-47 अलार्म आला आहे आणि मेन रॅम प्रेशर कमी होतोय. मेन रॅम सील किट SKU-HYD-47 कुठल्या बिन मध्ये आहे?"` → **PASS** (`OEM-HYD-P3-112`, score `0.956`).

### `MR-02` — CNC Spindle 2 (`ALM-304` Coolant Strainer `SKU-FLT-19`)
- **Clean Audio:** [`audio/mr_cnc_alm304_clean.wav`](./audio/mr_cnc_alm304_clean.wav) (`10.60 s`)
- **85 dB Noisy Audio (+6 dB SNR):** [`audio/mr_cnc_alm304_85db_snr6.wav`](./audio/mr_cnc_alm304_85db_snr6.wav) (`11.30 s`)
- **Spoken Utterance (Minglish):** `"CNC Spindle 2 var ALM-304 thermal overload alarm ala aahe, coolant return strainer SKU-FLT-19 kuthlya bin madhe milel?"`
- **English Gloss:** ALM-304 thermal overload alarm triggered on CNC Spindle 2, which bin has coolant return strainer SKU-FLT-19?
- **Noisy ASR Transcript (+6 dB SNR, `gemini-3.5-transcribe`, `1107 ms`):**  
  `"CNC spindle 2 वर ALM 304 thermal overload alarm आला आहे. Coolant return strainer SKU FLT 19 कुठल्या बिनमध्ये मिळेल?"`
- **Retrieval Result (+6 dB SNR):** **PASS** — `OEM-CNC-S2-048 (SB-304 p.18, score 0.967, 334 ms)`, `SKU-FLT-19` verified.
- **Extreme 0 dB Stress Transcript (`4417 ms`):** `"CNC स्पिंडल 2 वर ALM 304 थर्मल ओव्हरलोड अलार्म आलाय. कुलंट रिटर्न स्ट्रेनर SKU FLT 19 कुठल्या बिनमध्ये मिळेल?"` → **PASS** (`OEM-CNC-S2-048`, score `0.964`).

### `MR-03` — Conveyor Line B (`VFD-12` Out-of-Stock Bearing `SKU-BRG-08` Reorder)
- **Clean Audio:** [`audio/mr_conveyor_vfd12_clean.wav`](./audio/mr_conveyor_vfd12_clean.wav) (`12.76 s`)
- **85 dB Noisy Audio (+6 dB SNR):** [`audio/mr_conveyor_vfd12_85db_snr6.wav`](./audio/mr_conveyor_vfd12_85db_snr6.wav) (`13.46 s`)
- **Spoken Utterance (Minglish):** `"Conveyor Line B var VFD-12 overcurrent trip hot aahe, drive bearing SKU-BRG-08 stock madhe aahe ka te check kara ani reorder stage kara."`
- **English Gloss:** Conveyor Line B is tripping on VFD-12 overcurrent, check if drive bearing SKU-BRG-08 is in stock and stage a reorder.
- **Noisy ASR Transcript (+6 dB SNR, `gemini-3.6-flash`, `4017 ms`):**  
  `"कन्व्हेयर लाईन B वर VFD 12 ओव्हरकरंट ट्रिप फॉल्ट आहे. ड्राइव्ह बेअरिंग SKU-BRG-08 स्टॉक मध्ये आहे का ते चेक करा आणि रीऑर्डर स्टेज करा."`
- **Retrieval Result (+6 dB SNR):** **PASS** — `OEM-CNV-LB-074 (SOP-EL-12 p.74, score 0.965, 292 ms)`, `SKU-BRG-08` verified.
- **Extreme 0 dB Stress Transcript (`6811 ms`):** `"Conveyor line B var VFD-12 overcurrent trip hot aahe. Drive bearing SKU-BRG-08 stock madhe aahe ka te check kara aani reorder initiate kara."` → **PASS** (`OEM-CNV-LB-074`, score `0.960`).

### `MR-04` — Air Compressor 1 (`ERR-88` High Discharge Temp & LOTO Venting)
- **Clean Audio:** [`audio/mr_compressor_err88_loto_clean.wav`](./audio/mr_compressor_err88_loto_clean.wav) (`12.32 s`)
- **85 dB Noisy Audio (+6 dB SNR):** [`audio/mr_compressor_err88_loto_85db_snr6.wav`](./audio/mr_compressor_err88_loto_85db_snr6.wav) (`13.02 s`)
- **Spoken Utterance (Minglish):** `"Air Compressor 1 var ERR-88 high discharge temperature ala aahe. Oil separator filter badaltana separator tank pressure kasa vent karaycha ani LOTO steps sanga."`
- **English Gloss:** Air Compressor 1 has ERR-88 high discharge temperature. Explain how to vent separator tank pressure and the LOTO steps before changing the oil separator filter.
- **Noisy ASR Transcript (+6 dB SNR, `gemini-3.5-transcribe`, `1294 ms`):**  
  `"एअर कॉम्प्रेसर 1 बाहेर ERR 88 हाय डिस्चार्ज टेम्परेचर आला आहे. ऑइल सेपरेटर फिल्टर बदलताना सेपरेटर टँक प्रेशर कसा वेंट करायचा आणि लो-लो स्टेप सांगा."`
- **Retrieval Result (+6 dB SNR):** **PASS** — `OEM-CMP-A1-031 (p.31, score 0.966, 353 ms)`, `SKU-OIL-88` verified, `7` LOTO safety steps retrieved.
- **Extreme 0 dB Stress Transcript (`4526 ms`):** `"एयर कॉम्प्रेसर 1 वर ERR 88 हाय डिस्चार्ज टेम्परेचर आला आहे. ऑइल सेपरेटर फिल्टर बदलताना सेपरेटर टँक प्रेशर कसा व्हेंट करायचा आणि LOTO स्टेप्स सांगा."` → **PASS** (`OEM-CMP-A1-031`, score `0.964`, `7` LOTO steps verified).

---

## 4. Key Code-Switching Engineering Observations

1. **Cross-Script Resilience:** Gemini ASR naturally alternated between Latin transliteration (`Tanglish`/`Minglish`) and native Tamil (`கன்வேயர்`) / Devanagari Marathi (`हायड्रॉलिक प्रेस ३`, `एअर कॉम्प्रेसर 1`) across SNR levels. Because `HybridRetrievalEngine` combines 768-dim multilingual `gemini-embedding-2` vectors with cross-script lexical synonym bridges (`MULTILINGUAL_SYNONYM_MAP`) and hyphen/space-agnostic fault/SKU code extraction, retrieval achieved **100%** accuracy regardless of whether ASR output Tamil, Devanagari, or Romanized script.
2. **Spaced Fault & SKU Normalization:** Under 85 dB ambient noise, ASR commonly drops hyphens (`E47`, `ALM 304`, `VFD 12`, `ERR 88`, `SKU FLT 19`, `SKU BRG 08`). Our updated extractor normalizes all hyphenated, spaced, and concatenated variants cleanly to canonical uppercase alphanumeric IDs.
3. **Interactive Streaming in YantraVoice UI:** Every `_85db_snr6.wav` clip in `docs/pilot-validation/audio/` is loadable in 1 click inside **Voice Desk → Test Audio Clips → Load 85 dB Test Clips** and streams via **Play Live** at exact `1×` real-time 16 kHz PCM pace into the live WebSocket session.
