import type { InventoryItem, PlantDocument, WorkOrder } from '../src/shared/types.ts';

/**
 * Phase 1 Grounded Plant Knowledge Base (4 Factory Machines, 11 Curated Documents).
 * Includes OEM manuals, historical CMMS tickets, and night-shift handover logs.
 * Every safety/LOTO instruction is stored explicitly here and NEVER fabricated.
 */
export const PLANT_CORPUS: PlantDocument[] = [
  // ── MACHINE 1: Hydraulic Press 3 (Fault E-47) ───────────────────────────────
  {
    docId: 'OEM-HYD-P3-112',
    title: 'Hydraulic Press 3 — OEM Maintenance Manual (Pressure Drop Fault E-47)',
    sourceType: 'oem_manual',
    machineId: 'hydraulic-press-3',
    machineName: 'Hydraulic Press 3',
    faultCodes: ['E-47', 'E47'],
    pageRef: 'p.112',
    partSkus: ['SKU-HYD-47', 'SKU-VAL-11'],
    lotoSteps: [
      'Engage main electrical disconnect MCC-P3 and apply personal LOTO padlock + tag.',
      'Open accumulator bleed valve V-14 slowly and verify manifold pressure gauge reads 0 bar before loosening ram cylinder bolts.',
      'Insert mechanical ram safety blocks under upper platen prior to entering press bed.',
    ],
    summary:
      'Fault E-47 indicates main cylinder pressure dropping below 165 bar during hold stroke. Primary cause is worn main ram seal kit (SKU-HYD-47, Bin B-14); secondary check is relief valve RV-2.',
    content:
      'FAULT CODE E-47 — HYDRAULIC PRESSURE DROP (Hydraulic Press 3, Model HP-400T). Trigger condition: System pressure falls below 165 bar for >2.5 seconds during forming stroke (normal operating range 185–210 bar). Diagnostic sequence: (1) Perform mandatory LOTO: isolate MCC-P3, bleed hydraulic accumulator via valve V-14 to 0 bar, place ram safety blocks. (2) Inspect main ram piston wiper and primary U-cup seal for fluid weeping or oil film bypass. (3) If internal bypass exceeds 1.2 L/min or oil weeping is visible around the rod gland, replace the Main Ram Seal Kit (Part SKU-HYD-47, Store Bin B-14). Torque gland flange bolts in star pattern to 95 Nm. (4) Secondary check: verify proportional relief valve RV-2 coil resistance (24 Ohms +/- 2 Ohms, SKU-VAL-11).',
    updatedLabel: 'Rev 4.2 · OEM Manual',
  },
  {
    docId: 'TKT-WO-2231',
    title: 'Historical Ticket WO-2231 — Hydraulic Press 3 E-47 Ram Seal Replacement',
    sourceType: 'past_ticket',
    machineId: 'hydraulic-press-3',
    machineName: 'Hydraulic Press 3',
    faultCodes: ['E-47', 'E47'],
    pageRef: 'WO-2231',
    partSkus: ['SKU-HYD-47'],
    lotoSteps: [
      'Depressurized accumulator to 0 bar via V-14 and verified zero stored energy on gauge G-02.',
    ],
    summary:
      'Previous E-47 on Hydraulic Press 3 resolved in 42 min by replacing SKU-HYD-47 (Main Ram Seal Kit, Bin B-14) after finding scored polyurethane U-cup seal.',
    content:
      'WORK ORDER WO-2231 (Resolved). Asset: Hydraulic Press 3. Fault: E-47 pressure drop at 140 bar during stamping cycle. Root cause: Primary polyurethane U-cup seal inside main ram gland was scored from metal particulate contamination. Action taken: Depressurized accumulator via V-14, installed new Main Ram Seal Kit (SKU-HYD-47 pulled from Bin B-14), flushed return line filter, pressure-tested at 200 bar with zero drift over 15 cycles. Technician note: Always inspect rod surface with lint-free cloth before seating new seal.',
    updatedLabel: 'Resolved 19 days ago',
  },
  {
    docId: 'LOG-SHIFT-P3-09',
    title: 'Night-Shift Handover Log — Press 3 Early Oil Weep Observation',
    sourceType: 'shift_log',
    machineId: 'hydraulic-press-3',
    machineName: 'Hydraulic Press 3',
    faultCodes: ['E-47', 'E47'],
    pageRef: 'Shift Log #409',
    partSkus: ['SKU-HYD-47'],
    lotoSteps: [],
    summary:
      'Night-shift operator Ravi logged intermittent pressure dip to 168 bar and oil weep near main ram collar on Press 3; advised staging SKU-HYD-47 if E-47 trips.',
    content:
      'SHIFT HANDOVER NOTE (Shift C -> Shift A, Bay 2). Hydraulic Press 3 showed slight pressure sag to 168 bar near end of shift with light hydraulic oil weeping below the main ram collar. Did not trip E-47 yet, but identical symptom preceded WO-2231. Recommend inspecting ram gland immediately if E-47 appears and reserving Main Ram Seal Kit SKU-HYD-47 from Bin B-14.',
    updatedLabel: 'Shift C Handover · Yesterday',
  },

  // ── MACHINE 2: CNC Spindle 2 (Fault ALM-304) ────────────────────────────────
  {
    docId: 'OEM-CNC-S2-048',
    title: 'CNC Spindle 2 — Service Bulletin SB-304 (Spindle Thermal Overload ALM-304)',
    sourceType: 'oem_manual',
    machineId: 'cnc-spindle-2',
    machineName: 'CNC Spindle 2',
    faultCodes: ['ALM-304', 'ALM304', '304'],
    pageRef: 'SB-304 p.18',
    partSkus: ['SKU-FLT-19'],
    lotoSteps: [
      'Stop spindle rotation completely, verify 0 RPM on HMI, and lock out Spindle Breaker CB-S2 under LOTO.',
      'Allow spindle coolant jacket to cool below 40 C before opening coolant return manifold.',
    ],
    summary:
      'ALM-304 triggers when spindle bearing housing exceeds 68 C due to restricted coolant return flow. Inspect and replace Coolant Return Strainer (SKU-FLT-19, Bin A-08).',
    content:
      'SERVICE BULLETIN SB-304 — SPINDLE THERMAL OVERLOAD (CNC Spindle 2, VMC-850). Alarm ALM-304 activates when spindle front bearing RTD exceeds 68 C (normal 38–52 C) or chiller differential flow drops below 4.5 L/min. Safety LOTO: Stop cycle, verify 0 RPM, lock out Spindle Breaker CB-S2, wait for jacket temp <40 C. Inspection: Remove inline Coolant Return Strainer housing at rear chiller manifold. Fine aluminum swarf frequently clogs the 80-mesh cartridge. Replace Coolant Return Strainer Cartridge (Part SKU-FLT-19, Store Bin A-08), verify glycol-water chiller pressure 2.8 bar, and run 5-minute warm-up at 3,000 RPM monitoring bearing temp.',
    updatedLabel: 'Rev 2.1 · OEM Bulletin',
  },
  {
    docId: 'TKT-WO-2198',
    title: 'Historical Ticket WO-2198 — CNC Spindle 2 ALM-304 Clogged Coolant Strainer',
    sourceType: 'past_ticket',
    machineId: 'cnc-spindle-2',
    machineName: 'CNC Spindle 2',
    faultCodes: ['ALM-304', 'ALM304'],
    pageRef: 'WO-2198',
    partSkus: ['SKU-FLT-19'],
    lotoSteps: [
      'Locked out Spindle Breaker CB-S2 and confirmed 0 RPM before opening rear chiller line.',
    ],
    summary:
      'Previous ALM-304 resolved by swapping blocked Coolant Return Strainer SKU-FLT-19 (Bin A-08); spindle bearing temp dropped from 71 C back to 44 C.',
    content:
      'WORK ORDER WO-2198 (Resolved). Asset: CNC Spindle 2. Alarm: ALM-304 spindle overheating after 20 min heavy aluminum roughing. Chiller tank level was normal, but return flow meter read 2.1 L/min. Strainer element was 85% clogged with fine chips. Replaced Coolant Return Strainer (SKU-FLT-19, Bin A-08). Flow restored to 6.2 L/min and spindle stabilized at 44 C.',
    updatedLabel: 'Resolved 11 days ago',
  },

  // ── MACHINE 3: Conveyor Line B (Fault VFD-12) — OUT OF STOCK SCENARIO ───────
  {
    docId: 'OEM-CNV-LB-074',
    title: 'Conveyor Line B — Electrical & Drive SOP (VFD Overcurrent Trip VFD-12)',
    sourceType: 'oem_manual',
    machineId: 'conveyor-line-b',
    machineName: 'Conveyor Line B',
    faultCodes: ['VFD-12', 'VFD12'],
    pageRef: 'SOP-EL-12 p.74',
    partSkus: ['SKU-BRG-08', 'SKU-BELT-22'],
    lotoSteps: [
      'Switch off Conveyor Line B VFD isolator Q-04, apply LOTO lock, and wait 5 minutes for DC bus capacitors to discharge (<30 V DC verified by multimeter).',
      'Pin head-pulley guard open and verify conveyor belt tension is released before bearing puller setup.',
    ],
    summary:
      'VFD-12 overcurrent (>150% FLA) on Conveyor Line B is typically caused by seized head-pulley Drive Bearing (SKU-BRG-08, Bin D-04). Verify motor phase amps and inspect bearing play.',
    content:
      'ELECTRICAL SOP-EL-12 — VFD OVERCURRENT FAULT VFD-12 (Conveyor Line B, 7.5 kW Drive). Fault VFD-12 trips when inverter output current exceeds 150% Full Load Amps (22.5 A) for >1.0 second. LOTO Mandatory: Isolate Q-04, apply personal padlock, wait 5 minutes for DC bus capacitor discharge and test zero voltage (<30 V DC). Mechanical diagnostic: Decouple belt or manually rotate head pulley shaft. Grinding noise, axial play >0.5 mm, or bearing housing temp >75 C confirms seized Head-Pulley Drive Bearing (Part SKU-BRG-08, Store Bin D-04). Secondary check: verify belt alignment and V-belt tension (SKU-BELT-22). NOTE: If SKU-BRG-08 stock is 0, immediately log an Urgent Reorder Request instead of forcing VFD resets (repeated resets burn IGBT module).',
    updatedLabel: 'Rev 3.0 · Electrical SOP',
  },
  {
    docId: 'TKT-WO-2145',
    title: 'Historical Ticket WO-2145 — Conveyor Line B VFD-12 Bearing Seizure',
    sourceType: 'past_ticket',
    machineId: 'conveyor-line-b',
    machineName: 'Conveyor Line B',
    faultCodes: ['VFD-12', 'VFD12'],
    pageRef: 'WO-2145',
    partSkus: ['SKU-BRG-08'],
    lotoSteps: [
      'Isolated Q-04 and verified DC bus voltage at 0 V DC after 5-minute discharge wait.',
    ],
    summary:
      'Last VFD-12 trip on Conveyor Line B consumed the last stocked SKU-BRG-08 Drive Bearing from Bin D-04; stores reorder pending.',
    content:
      'WORK ORDER WO-2145 (Resolved). Asset: Conveyor Line B. Fault: VFD-12 repeated overcurrent trip on startup (26 A spike). Found drive-end spherical roller bearing inner race spalled and seizing under load. Installed last remaining Drive Bearing (SKU-BRG-08 from Bin D-04). Stores inventory now at 0 units — procurement alerted to expedite replenishment.',
    updatedLabel: 'Resolved 6 days ago',
  },

  // ── MACHINE 4: Air Compressor 1 (Fault ERR-88) ──────────────────────────────
  {
    docId: 'OEM-CMP-A1-031',
    title: 'Air Compressor 1 — OEM Guide (High Discharge Temperature ERR-88)',
    sourceType: 'oem_manual',
    machineId: 'air-compressor-1',
    machineName: 'Air Compressor 1',
    faultCodes: ['ERR-88', 'ERR88'],
    pageRef: 'p.31',
    partSkus: ['SKU-OIL-88'],
    lotoSteps: [
      'Shut down Air Compressor 1 via normal stop, lock out main breaker CB-AC1 under LOTO.',
      'Close receiver isolation valve and vent separator tank pressure completely to 0 bar via manual blowdown valve BV-1 before opening separator lid.',
      'Allow oil sump temperature to drop below 55 C to prevent scald injury.',
    ],
    summary:
      'ERR-88 activates when airend discharge exceeds 105 C. Most common cause is saturated Oil Separator Filter (SKU-OIL-88, Bin C-02) causing >0.8 bar differential pressure.',
    content:
      'OEM TROUBLESHOOTING GUIDE — HIGH DISCHARGE TEMPERATURE ERR-88 (Air Compressor 1, Rotary Screw 55 kW). Shutdown setpoint: 105 C (warning at 98 C; normal 78–88 C). LOTO Mandatory: Lock out CB-AC1, close receiver isolation valve, vent separator vessel to 0 bar via blowdown valve BV-1, wait for oil sump <55 C. Diagnostic checks: (1) Check oil level sight glass and cooler fins for dust blockage. (2) Measure differential pressure across Oil Separator Filter — if delta-P exceeds 0.8 bar or filter hours exceed 4,000 hrs, oil carryover and thermal buildup occur. Replace Oil Separator Filter Element (Part SKU-OIL-88, Store Bin C-02) and verify thermostatic bypass valve opens at 71 C.',
    updatedLabel: 'Rev 5.0 · OEM Guide',
  },
  {
    docId: 'TKT-WO-2089',
    title: 'Historical Ticket WO-2089 — Air Compressor 1 ERR-88 Oil Separator Filter',
    sourceType: 'past_ticket',
    machineId: 'air-compressor-1',
    machineName: 'Air Compressor 1',
    faultCodes: ['ERR-88', 'ERR88'],
    pageRef: 'WO-2089',
    partSkus: ['SKU-OIL-88'],
    lotoSteps: [
      'Locked out CB-AC1 and vented separator vessel to 0 bar via BV-1.',
    ],
    summary:
      'Previous ERR-88 shutdown on Air Compressor 1 fixed by replacing clogged Oil Separator Filter SKU-OIL-88 (Bin C-02); discharge temp normalized to 82 C.',
    content:
      'WORK ORDER WO-2089 (Resolved). Asset: Air Compressor 1. Fault: ERR-88 high discharge temp (107 C). Measured separator differential pressure at 1.1 bar (limit 0.8 bar). Replaced Oil Separator Filter (SKU-OIL-88 from Bin C-02) and cleaned aftercooler fins. Discharge temperature dropped to 82 C at full 7.5 bar load.',
    updatedLabel: 'Resolved 28 days ago',
  },
  {
    docId: 'LOG-SHIFT-AC1-14',
    title: 'Shift B Handover Log — Air Compressor 1 Rising Discharge Temp',
    sourceType: 'shift_log',
    machineId: 'air-compressor-1',
    machineName: 'Air Compressor 1',
    faultCodes: ['ERR-88', 'ERR88'],
    pageRef: 'Shift Log #414',
    partSkus: ['SKU-OIL-88'],
    lotoSteps: [],
    summary:
      'Shift B noted Air Compressor 1 running at 96 C with separator delta-P approaching 0.85 bar; recommended changing SKU-OIL-88 at next stop.',
    content:
      'SHIFT HANDOVER NOTE (Shift B -> Shift C, Utility Bay). Air Compressor 1 discharge temperature crept up from 84 C to 96 C during peak afternoon ambient heat. Oil level is fine, separator differential gauge is reading 0.85 bar. Prepare Oil Separator Filter SKU-OIL-88 (Bin C-02) if ERR-88 trips.',
    updatedLabel: 'Shift B Handover · 2 days ago',
  },
];

export const INITIAL_INVENTORY_SEED: Array<
  Omit<InventoryItem, 'userId' | 'status' | 'createdAt' | 'updatedAt'>
> = [
  {
    sku: 'SKU-HYD-47',
    name: 'Main Ram Seal Kit (HP-400T)',
    machineId: 'hydraulic-press-3',
    machineName: 'Hydraulic Press 3',
    binLocation: 'BIN-B14',
    quantity: 4,
    reorderLevel: 2,
    unitCostInr: 14800,
  },
  {
    sku: 'SKU-FLT-19',
    name: 'Coolant Return Strainer Cartridge (80-Mesh)',
    machineId: 'cnc-spindle-2',
    machineName: 'CNC Spindle 2',
    binLocation: 'BIN-A08',
    quantity: 6,
    reorderLevel: 2,
    unitCostInr: 3250,
  },
  {
    sku: 'SKU-BRG-08',
    name: 'Head-Pulley Drive Bearing (Spherical Roller)',
    machineId: 'conveyor-line-b',
    machineName: 'Conveyor Line B',
    binLocation: 'BIN-D04',
    quantity: 0, // Deliberately out-of-stock to prove shortfall / reorder path!
    reorderLevel: 2,
    unitCostInr: 8900,
  },
  {
    sku: 'SKU-OIL-88',
    name: 'Oil Separator Filter Element (55 kW Screw)',
    machineId: 'air-compressor-1',
    machineName: 'Air Compressor 1',
    binLocation: 'BIN-C02',
    quantity: 3,
    reorderLevel: 1,
    unitCostInr: 6400,
  },
  {
    sku: 'SKU-VAL-11',
    name: 'Proportional Relief Valve Coil RV-2 (24V DC)',
    machineId: 'hydraulic-press-3',
    machineName: 'Hydraulic Press 3',
    binLocation: 'BIN-B16',
    quantity: 2,
    reorderLevel: 1,
    unitCostInr: 9500,
  },
  {
    sku: 'SKU-BELT-22',
    name: 'Heavy-Duty V-Belt Set (Conveyor Drive)',
    machineId: 'conveyor-line-b',
    machineName: 'Conveyor Line B',
    binLocation: 'BIN-D07',
    quantity: 5,
    reorderLevel: 2,
    unitCostInr: 4100,
  },
];

export const INITIAL_WORK_ORDERS_SEED: Array<
  Omit<WorkOrder, 'id' | 'userId' | 'createdAt' | 'updatedAt'>
> = [
  {
    orderNumber: 'WO-2231',
    draftId: 'seed-wo-2231',
    machineId: 'hydraulic-press-3',
    machineName: 'Hydraulic Press 3',
    faultCode: 'E-47',
    partSku: 'SKU-HYD-47',
    partName: 'Main Ram Seal Kit (HP-400T)',
    binLocation: 'BIN-B14',
    qty: 1,
    priority: 'Critical',
    status: 'Resolved',
    orderType: 'maintenance',
    sourceDocId: 'OEM-HYD-P3-112',
    sourcePageRef: 'p.112',
    notes: 'Replaced scored polyurethane U-cup seal; accumulator depressurized to 0 bar prior to service.',
  },
  {
    orderNumber: 'WO-2198',
    draftId: 'seed-wo-2198',
    machineId: 'cnc-spindle-2',
    machineName: 'CNC Spindle 2',
    faultCode: 'ALM-304',
    partSku: 'SKU-FLT-19',
    partName: 'Coolant Return Strainer Cartridge (80-Mesh)',
    binLocation: 'BIN-A08',
    qty: 1,
    priority: 'High',
    status: 'Resolved',
    orderType: 'maintenance',
    sourceDocId: 'OEM-CNC-S2-048',
    sourcePageRef: 'SB-304 p.18',
    notes: 'Cleared fine aluminum swarf blockage on rear chiller manifold; flow restored to 6.2 L/min.',
  },
  {
    orderNumber: 'WO-2145',
    draftId: 'seed-wo-2145',
    machineId: 'conveyor-line-b',
    machineName: 'Conveyor Line B',
    faultCode: 'VFD-12',
    partSku: 'SKU-BRG-08',
    partName: 'Head-Pulley Drive Bearing (Spherical Roller)',
    binLocation: 'BIN-D04',
    qty: 1,
    priority: 'Critical',
    status: 'Resolved',
    orderType: 'maintenance',
    sourceDocId: 'OEM-CNV-LB-074',
    sourcePageRef: 'SOP-EL-12 p.74',
    notes: 'Consumed final stocked drive bearing; bin D-04 now at zero stock awaiting replenishment.',
  },
  {
    orderNumber: 'WO-2089',
    draftId: 'seed-wo-2089',
    machineId: 'air-compressor-1',
    machineName: 'Air Compressor 1',
    faultCode: 'ERR-88',
    partSku: 'SKU-OIL-88',
    partName: 'Oil Separator Filter Element (55 kW Screw)',
    binLocation: 'BIN-C02',
    qty: 1,
    priority: 'High',
    status: 'Resolved',
    orderType: 'maintenance',
    sourceDocId: 'OEM-CMP-A1-031',
    sourcePageRef: 'p.31',
    notes: 'Separator delta-P was 1.1 bar; replaced element and verified discharge temp at 82 C.',
  },
];
