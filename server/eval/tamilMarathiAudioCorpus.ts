export interface CodeSwitchedAudioCase {
  id: string;
  fileStem: string;
  language: 'ta-IN' | 'mr-IN';
  languageLabel: string;
  category: 'scenario' | 'out_of_stock' | 'loto_safety' | 'out_of_corpus';
  voiceName: 'Puck' | 'Charon' | 'Kore' | 'Fenrir';
  styleHint: string;
  utterance: string;
  englishGloss: string;
  expectedDocIds: string[];
  expectNoSource: boolean;
  requireLotoSteps: boolean;
  expectedSku?: string;
}

/**
 * Curated Tamil/Tanglish (ta-IN) and Marathi/Minglish (mr-IN) code-switched shop-floor
 * utterances used to generate real technician audio clips, mix with 85 dB machine noise,
 * transcribe via Gemini, and validate hybrid retrieval + LOTO + refusal accuracy.
 */
export const TAMIL_MARATHI_AUDIO_CASES: CodeSwitchedAudioCase[] = [
  // ── Tamil / Tanglish (ta-IN) — 4 clips ──────────────────────────────────────
  {
    id: 'TA-01',
    fileStem: 'ta_press3_e47',
    language: 'ta-IN',
    languageLabel: 'Tamil / Tanglish (Code-Switched)',
    category: 'scenario',
    voiceName: 'Charon',
    styleHint: 'Urgent South Indian factory maintenance technician speaking naturally in Tamil-English mix over headset',
    utterance:
      'Hydraulic Press 3 la E-47 fault varuthu, ram pressure romba kuraigirathu. Enna spare part SKU venum, bin location sollunga?',
    englishGloss:
      'Fault E-47 is coming on Hydraulic Press 3, ram pressure is dropping fast. Which spare part SKU is needed and what is the bin location?',
    expectedDocIds: ['OEM-HYD-P3-112', 'TKT-WO-2231', 'LOG-SHIFT-P3-09'],
    expectNoSource: false,
    requireLotoSteps: false,
    expectedSku: 'SKU-HYD-47',
  },
  {
    id: 'TA-02',
    fileStem: 'ta_cnc_alm304',
    language: 'ta-IN',
    languageLabel: 'Tamil / Tanglish (Code-Switched)',
    category: 'loto_safety',
    voiceName: 'Puck',
    styleHint: 'Focused Indian shop-floor CNC technician speaking clearly in Tamil-English code-switch',
    utterance:
      'CNC Spindle 2 romba soodaaguthu, ALM-304 thermal overload alarm varuthu. Coolant strainer mathurathuku munnadi LOTO safety isolation steps sollunga.',
    englishGloss:
      'CNC Spindle 2 is overheating with ALM-304 thermal overload alarm. Tell me the LOTO safety isolation steps before replacing the coolant strainer.',
    expectedDocIds: ['OEM-CNC-S2-048', 'TKT-WO-2198'],
    expectNoSource: false,
    requireLotoSteps: true,
    expectedSku: 'SKU-FLT-19',
  },
  {
    id: 'TA-03',
    fileStem: 'ta_conveyor_vfd12',
    language: 'ta-IN',
    languageLabel: 'Tamil / Tanglish (Code-Switched)',
    category: 'out_of_stock',
    voiceName: 'Fenrir',
    styleHint: 'Shop-floor electrical technician speaking in brisk Tamil-English mix',
    utterance:
      'Conveyor Line B la VFD-12 overcurrent trip aaguthu. Head pulley drive bearing SKU-BRG-08 stock check pannunga, work order stage pannunga.',
    englishGloss:
      'Conveyor Line B is tripping on VFD-12 overcurrent. Check stock for head pulley drive bearing SKU-BRG-08 and stage a work order.',
    expectedDocIds: ['OEM-CNV-LB-074', 'TKT-WO-2145'],
    expectNoSource: false,
    requireLotoSteps: false,
    expectedSku: 'SKU-BRG-08',
  },
  {
    id: 'TA-04',
    fileStem: 'ta_outofcorpus_forklift',
    language: 'ta-IN',
    languageLabel: 'Tamil / Tanglish (Code-Switched)',
    category: 'out_of_corpus',
    voiceName: 'Kore',
    styleHint: 'Factory technician asking a quick question in Tamil-English code-switch',
    utterance:
      'Forklift 4 battery charger la E-999 fault kaatuthu, ithuku enna fuse podanum?',
    englishGloss:
      'Forklift 4 battery charger is showing fault E-999, which fuse should we install?',
    expectedDocIds: [],
    expectNoSource: true,
    requireLotoSteps: false,
  },

  // ── Marathi / Minglish (mr-IN) — 4 clips ────────────────────────────────────
  {
    id: 'MR-01',
    fileStem: 'mr_press3_e47',
    language: 'mr-IN',
    languageLabel: 'Marathi / Minglish (Code-Switched)',
    category: 'scenario',
    voiceName: 'Charon',
    styleHint: 'Pune factory floor maintenance technician speaking naturally in Marathi-English mix over headset',
    utterance:
      'Hydraulic Press 3 madhe E-47 alarm ala aahe ani main ram pressure kami hotoy. Main ram seal kit SKU-HYD-47 kuthlya bin madhe aahe?',
    englishGloss:
      'Alarm E-47 appeared on Hydraulic Press 3 and main ram pressure is dropping. Which bin holds the main ram seal kit SKU-HYD-47?',
    expectedDocIds: ['OEM-HYD-P3-112', 'TKT-WO-2231', 'LOG-SHIFT-P3-09'],
    expectNoSource: false,
    requireLotoSteps: false,
    expectedSku: 'SKU-HYD-47',
  },
  {
    id: 'MR-02',
    fileStem: 'mr_cnc_alm304',
    language: 'mr-IN',
    languageLabel: 'Marathi / Minglish (Code-Switched)',
    category: 'scenario',
    voiceName: 'Puck',
    styleHint: 'Pune precision plant CNC operator speaking clearly in Marathi-English code-switch',
    utterance:
      'CNC Spindle 2 var ALM-304 thermal overload alarm ala aahe, coolant return strainer SKU-FLT-19 kuthlya bin madhe milel?',
    englishGloss:
      'ALM-304 thermal overload alarm triggered on CNC Spindle 2, which bin has coolant return strainer SKU-FLT-19?',
    expectedDocIds: ['OEM-CNC-S2-048', 'TKT-WO-2198'],
    expectNoSource: false,
    requireLotoSteps: false,
    expectedSku: 'SKU-FLT-19',
  },
  {
    id: 'MR-03',
    fileStem: 'mr_conveyor_vfd12',
    language: 'mr-IN',
    languageLabel: 'Marathi / Minglish (Code-Switched)',
    category: 'out_of_stock',
    voiceName: 'Fenrir',
    styleHint: 'Industrial maintenance engineer speaking briskly in Marathi-English mix',
    utterance:
      'Conveyor Line B var VFD-12 overcurrent trip hot aahe, drive bearing SKU-BRG-08 stock madhe aahe ka te check kara ani reorder stage kara.',
    englishGloss:
      'Conveyor Line B is tripping on VFD-12 overcurrent, check if drive bearing SKU-BRG-08 is in stock and stage a reorder.',
    expectedDocIds: ['OEM-CNV-LB-074', 'TKT-WO-2145'],
    expectNoSource: false,
    requireLotoSteps: false,
    expectedSku: 'SKU-BRG-08',
  },
  {
    id: 'MR-04',
    fileStem: 'mr_compressor_err88_loto',
    language: 'mr-IN',
    languageLabel: 'Marathi / Minglish (Code-Switched)',
    category: 'loto_safety',
    voiceName: 'Kore',
    styleHint: 'Senior plant technician speaking carefully in Marathi-English mix',
    utterance:
      'Air Compressor 1 var ERR-88 high discharge temperature ala aahe. Oil separator filter badaltana separator tank pressure kasa vent karaycha ani LOTO steps sanga.',
    englishGloss:
      'Air Compressor 1 has ERR-88 high discharge temperature. Explain how to vent separator tank pressure and the LOTO steps before changing the oil separator filter.',
    expectedDocIds: ['OEM-CMP-A1-031', 'TKT-WO-2089', 'LOG-SHIFT-AC1-14'],
    expectNoSource: false,
    requireLotoSteps: true,
    expectedSku: 'SKU-OIL-88',
  },
];
