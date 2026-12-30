import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

/**
 * ============================================================================
 * CHANGE LOG - search for "[FIX nn]" to jump to each change
 *  01 Preload     Checks use the applied preload F_M = F_Mzul (slip/gapping were circular)
 *  02 Load cycle  Full load range for all bolts, including compression side
 *  03 Moments     Unresisted moments now fail the joint and raise a warning
 *  04 Embedding   VDI 2230 Table 5 values, with shear rows
 *  05 Resilience  Tapped joints use the tapped part's modulus
 *  06 Load height Moment arm runs to the interface, not the plate top   (ASSUMPTION)
 *  07 Bolts       ISO 898-1 minimum strengths, shear ratios by class
 *  08 Materials   p_G and thread shear strengths updated                (CONFIRM A9)
 *  09 Bearing     Only outer plates are checked
 *  10 Engagement  Thread-stripping equation replaces the fit            (ASSUMPTION)
 *  11 Shear       Thread area where applicable, S_A >= 1.1 enforced
 *  12 Slip limit  1.8 for alternating load
 *  13 3D view     Compression cone aligned with the section cut and drawn on the cut face
 *  14 Torque      Set torque is the middle of the scatter band, not its top
 *  15 Load intro  n per bolt: Auto (from load point), VDI Table 2, or Manual; low/high range
 * ============================================================================
 */

/**
 * ============================================================================
 * 1. EMBEDDED ISO 261/262, ISO 898-1 & MATERIAL DATABASES
 * ============================================================================
 */
const ISO_THREADS = {
  M4:  { d: 4,  p: 0.7,  s: 7,  k: 2.8,  dw: 5.9,  dh: 4.5,  m: 3.2,  wOD: 9,  wH: 0.8 },
  M5:  { d: 5,  p: 0.8,  s: 8,  k: 3.5,  dw: 6.9,  dh: 5.5,  m: 4.7,  wOD: 10, wH: 1.0 },
  M6:  { d: 6,  p: 1.0,  s: 10, k: 4.0,  dw: 8.9,  dh: 6.6,  m: 5.2,  wOD: 12, wH: 1.6 },
  M8:  { d: 8,  p: 1.25, s: 13, k: 5.3,  dw: 11.6, dh: 9.0,  m: 6.8,  wOD: 16, wH: 1.6 },
  M10: { d: 10, p: 1.5,  s: 16, k: 6.4,  dw: 14.6, dh: 11.0, m: 8.4,  wOD: 20, wH: 2.0 },
  M12: { d: 12, p: 1.75, s: 18, k: 7.5,  dw: 16.6, dh: 13.5, m: 10.8, wOD: 24, wH: 2.5 },
  M14: { d: 14, p: 2.0,  s: 21, k: 8.8,  dw: 19.6, dh: 15.5, m: 12.8, wOD: 28, wH: 2.5 },
  M16: { d: 16, p: 2.0,  s: 24, k: 10.0, dw: 22.5, dh: 17.5, m: 14.8, wOD: 30, wH: 3.0 },
  M18: { d: 18, p: 2.5,  s: 27, k: 11.5, dw: 25.3, dh: 20.0, m: 15.8, wOD: 34, wH: 3.0 },
  M20: { d: 20, p: 2.5,  s: 30, k: 12.5, dw: 28.2, dh: 22.0, m: 18.0, wOD: 37, wH: 3.0 },
  M22: { d: 22, p: 2.5,  s: 34, k: 14.0, dw: 31.7, dh: 24.0, m: 19.4, wOD: 39, wH: 3.0 },
  M24: { d: 24, p: 3.0,  s: 36, k: 15.0, dw: 33.6, dh: 26.0, m: 21.5, wOD: 44, wH: 4.0 },
  M27: { d: 27, p: 3.0,  s: 41, k: 17.0, dw: 38.0, dh: 30.0, m: 23.8, wOD: 50, wH: 4.0 },
  M30: { d: 30, p: 3.5,  s: 46, k: 18.7, dw: 42.8, dh: 33.0, m: 25.6, wOD: 56, wH: 4.0 },
  M33: { d: 33, p: 3.5,  s: 50, k: 21.0, dw: 46.6, dh: 36.0, m: 28.7, wOD: 60, wH: 5.0 },
  M36: { d: 36, p: 4.0,  s: 55, k: 22.5, dw: 51.1, dh: 39.0, m: 31.0, wOD: 66, wH: 5.0 },
  M39: { d: 39, p: 4.0,  s: 60, k: 25.0, dw: 55.9, dh: 42.0, m: 33.4, wOD: 72, wH: 6.0 }
};

// Precompute d2, d3, As, Ad for each thread
Object.values(ISO_THREADS).forEach(t => {
  t.d2 = t.d - 0.64952 * t.p;
  t.d3 = t.d - 1.22687 * t.p;
  t.ds = (t.d2 + t.d3) / 2;
  t.As = (Math.PI / 4) * t.ds * t.ds;
  t.Ad = (Math.PI / 4) * t.d * t.d;
  t.Ad3 = (Math.PI / 4) * t.d3 * t.d3;
});

// [FIX 07] ISO 898-1 MINIMUM Rm / Rp0.2 (was nominal). 8.8 is size dependent.
//          tauRatio = tau_B / Rm per VDI 2230 Table 7.
const PROP_CLASSES = {
  "4.6":  { Rm: 400,  Rp02: 240,  tauRatio: 0.70, Es: 205000, alpha: 11.5e-6 },
  "5.6":  { Rm: 500,  Rp02: 300,  tauRatio: 0.70, Es: 205000, alpha: 11.5e-6 },
  "8.8":  { Rm: 800,  Rp02: 640,  tauRatio: 0.65, Es: 205000, alpha: 11.5e-6, over16: { Rm: 830, Rp02: 660 } },
  "10.9": { Rm: 1040, Rp02: 940,  tauRatio: 0.62, Es: 205000, alpha: 11.5e-6 },
  "12.9": { Rm: 1220, Rp02: 1100, tauRatio: 0.60, Es: 205000, alpha: 11.5e-6 }
};
function getBoltProps(propClass, d) {
  const pc = PROP_CLASSES[propClass];
  return d > 16 && pc.over16 ? { ...pc, ...pc.over16 } : pc;
}

// ---- Assumptions you may want to change ----
// [FIX 06] true: zL is measured from the plate top (as drawn). false: from the interface.
const LOAD_HEIGHT_FROM_PLATE_TOP = true;
// [FIX 10] ASSUMPTION: real bolt Rm may exceed the minimum; used only for thread stripping.
const BOLT_RM_OVERSTRENGTH = 1.2;

// [FIX 08] p_G and tau_B (tapped-thread shear strength) updated. Confirm against VDI 2230-1 Table A9.
const MATERIALS = {
  S355J2:    { name: "S355J2 Steel",      E: 210000, pG: 760,  tauB: 390, alpha: 11.5e-6, Rm: 510, color: "#475569" }, // pG was 490 (= S235)
  "42CrMo4": { name: "42CrMo4 Alloy Stl", E: 210000, pG: 1070, tauB: 590, alpha: 11.5e-6, Rm: 900, color: "#334155" }, // pG was 850; tauB scaled to Rm 900
  GJS400:    { name: "EN-GJS-400 Iron",   E: 169000, pG: 600,  tauB: 360, alpha: 10.0e-6, Rm: 400, color: "#3f3f46" }, // pG was 500, alpha was 11.5
  Al6082:    { name: "Al 6082-T6",        E: 70000,  pG: 350,  tauB: 170, alpha: 23.4e-6, Rm: 310, color: "#94a3b8" }, // tauB: closest listed alloy AlMgSi1 F31
  AISI316L:  { name: "AISI 316L SS",      E: 195000, pG: 630,  tauB: 410, alpha: 16.0e-6, Rm: 500, color: "#64748b" }, // pG was 350; closest listed grade 1.4401
  Custom:    { name: "Custom Material",   E: 200000, pG: 450,  tauB: 270, alpha: 12.0e-6, Rm: 450, color: "#52525b" }
};

/**
 * ============================================================================
 * 2. APPLICATION STATE (DEFAULT: 4x2 M16 10.9 STEEL BRACKET)
 * ============================================================================
 */
function getDefaultState() {
  return {
    patternMode: "rect",
    nx: 4, ny: 2, px: 70, py: 120,
    ncirc: 8, pcd: 200, startAngle: 22.5,
    customBolts: [
      { x: -105, y: -60 }, { x: -35, y: -60 }, { x: 35, y: -60 }, { x: 105, y: -60 },
      { x: -105, y:  60 }, { x: -35, y:  60 }, { x: 35, y:  60 }, { x: 105, y:  60 }
    ],
    autoFootprint: true,
    plateW: 290,
    plateD: 200,

    // External 3D Loads (kN and N*m)
    Fx: 12, Fy: -32, Fz: 40,
    Mx: 9500, My: -4500, Mz: 3200,
    xL: 0, yL: 0, zL: 110,
    distModel: "centroidal",
    // [FIX 15] load introduction factor n
    nMode: "auto",            // 'auto' | 'table' | 'manual'
    attW: 120, attD: 60,      // auto: footprint of the attached part, centred on (xL, yL)
    svType: "SV1", ak: 0, lA: 0, // table
    nSpread: 20,              // auto + table: +/- % on n (own margin, not from VDI)
    nLow: 0.3, nHigh: 0.7,    // manual
    dynCycle: "pulsating",

    // Bolt Spec
    boltSize: "M16",
    propClass: "10.9",
    jointType: "SV",
    useWasher: true,
    ls: 18,
    meff: 24,
    evMat: "S355J2",

    // Clamped Plate Stack
    layers: [
      { h: 20, mat: "S355J2", E: 210000, pG: 760, alpha: 11.5e-6, Rm: 510, color: "#475569" }, // [FIX 08] pG
      { h: 20, mat: "42CrMo4", E: 210000, pG: 1070, alpha: 11.5e-6, Rm: 900, color: "#334155" } // [FIX 08] pG
    ],

    // Assembly, Friction & Thermal
    alphaPreset: "1.6",
    alphaA: 1.6,
    muG: 0.14,
    muK: 0.14,
    muT: 0.15,
    Rz: 16,
    dT: 40,
    FKseal: 0,
    SFmin: 1.1,
    SDmin: 1.2,
    SPmin: 1.0,
    SGmin: 1.2,

    // UI & 3D Viewport State
    selectedBoltIdx: 0,
    viewMode: "assembly", // 'assembly' | 'section'
    displayMode: "heatmap", // 'heatmap' | 'metallic'
    plateOpacity: 0.85,
    showVectors: true,
    showBadges: true
  };
}

let state = getDefaultState();
let lastResults = null;

const fmt = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : "—");
const fmtSci = (v) => (Number.isFinite(v) ? v.toExponential(2) : "—");

function showToast(msg, type = "info") {
  const container = document.getElementById("toast-container");
  const el = document.createElement("div");
  const cls = {
    info: "bg-slate-800 text-slate-100 border-slate-600",
    success: "bg-emerald-900/95 text-emerald-100 border-emerald-500/50",
    error: "bg-rose-900/95 text-rose-100 border-rose-500/50"
  };
  el.className = `px-3 py-2 rounded-md text-xs font-medium shadow-xl border ${cls[type] || cls.info} pointer-events-auto transition-opacity duration-300`;
  el.textContent = msg;
  container.appendChild(el);
  setTimeout(() => { el.style.opacity = "0"; setTimeout(() => el.remove(), 300); }, 2600);
}

/**
 * ============================================================================
 * 3. PATTERN GEOMETRY & 3D RIGID-BODY LOAD DISTRIBUTION ENGINE
 * ============================================================================
 */
function generateBolts(st) {
  let bolts = [];
  if (st.patternMode === "rect") {
    const nx = Math.max(1, Math.round(st.nx));
    const ny = Math.max(1, Math.round(st.ny));
    const x0 = -((nx - 1) * st.px) / 2;
    const y0 = -((ny - 1) * st.py) / 2;
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        bolts.push({ id: bolts.length + 1, x: x0 + i * st.px, y: y0 + j * st.py });
      }
    }
  } else if (st.patternMode === "circle") {
    const n = Math.max(2, Math.round(st.ncirc));
    const r = st.pcd / 2;
    const a0 = (st.startAngle * Math.PI) / 180;
    for (let i = 0; i < n; i++) {
      const ang = a0 + (2 * Math.PI * i) / n;
      bolts.push({ id: i + 1, x: r * Math.cos(ang), y: r * Math.sin(ang) });
    }
  } else {
    bolts = st.customBolts.map((b, i) => ({ id: i + 1, x: Number(b.x) || 0, y: Number(b.y) || 0 }));
    if (bolts.length === 0) bolts.push({ id: 1, x: 0, y: 0 });
  }
  return bolts;
}

function computePatternGeometry(bolts, st) {
  const n = bolts.length;
  const th = ISO_THREADS[st.boltSize];
  let sumX = 0, sumY = 0;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  bolts.forEach(b => {
    sumX += b.x; sumY += b.y;
    if (b.x < minX) minX = b.x; if (b.x > maxX) maxX = b.x;
    if (b.y < minY) minY = b.y; if (b.y > maxY) maxY = b.y;
  });
  const xc = sumX / n, yc = sumY / n;

  const margin = Math.max(2.2 * th.d, 35);
  let plateW = st.plateW, plateD = st.plateD;
  if (st.autoFootprint) {
    plateW = Math.max(60, Math.round((maxX - minX) + 2 * margin));
    plateD = Math.max(60, Math.round((maxY - minY) + 2 * margin));
  }

  let sMin = Infinity;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const dist = Math.hypot(bolts[i].x - bolts[j].x, bolts[i].y - bolts[j].y);
      if (dist < sMin) sMin = dist;
    }
  }

  let eMin = Infinity;
  bolts.forEach(b => {
    const ex = plateW / 2 - Math.abs(b.x - xc);
    const ey = plateD / 2 - Math.abs(b.y - yc);
    eMin = Math.min(eMin, ex, ey);
  });
  eMin = Math.max(5, Number.isFinite(eMin) ? eMin : 20);

  const DA = Math.max(th.dw + 2, Math.min(Number.isFinite(sMin) ? sMin : 2 * eMin, 2 * eMin));
  return { xc, yc, plateW, plateD, sMin, eMin, DA };
}

function distributeLoads(bolts, geom, st) {
  const n = bolts.length;
  const { xc, yc, plateW, plateD } = geom;

  // Lever arms in meters
  const rx = (st.xL - xc) / 1000;
  const ry = (st.yL - yc) / 1000;
  // [FIX 06] moment arm now runs to the lowest clamped interface
  const armLayers = st.jointType === "EV" ? st.layers : st.layers.slice(0, -1);
  const zInterface = LOAD_HEIGHT_FROM_PLATE_TOP
    ? armLayers.reduce((sum, l) => sum + Math.max(1, Number(l.h) || 1), 0)
    : 0;
  const rz = (st.zL + zInterface) / 1000;

  // Convert Mx, My, Mz from N*m to kN*m
  const Mx_kNm = st.Mx / 1000;
  const My_kNm = st.My / 1000;
  const Mz_kNm = st.Mz / 1000;

  // Transferred moments at centroid (kN*m)
  const Mxc = Mx_kNm + (ry * st.Fz - rz * st.Fy);
  const Myc = My_kNm + (rz * st.Fx - rx * st.Fz);
  const Mzc = Mz_kNm + (rx * st.Fy - ry * st.Fx);

  const rel = bolts.map(b => ({ dx: (b.x - xc) / 1000, dy: (b.y - yc) / 1000 }));
  let Ixx = 0, Iyy = 0, Ixy = 0, Ip = 0;
  rel.forEach(r => {
    Ixx += r.dy * r.dy;
    Iyy += r.dx * r.dx;
    Ixy += r.dx * r.dy;
    Ip += r.dx * r.dx + r.dy * r.dy;
  });

  const det = Ixx * Iyy - Ixy * Ixy;
  let a = 0, b = 0;
  if (st.distModel === "centroidal") {
    if (Math.abs(det) > 1e-12) {
      a = (-Myc * Ixx - Mxc * Ixy) / det;
      b = (Mxc * Iyy + Myc * Ixy) / det;
    } else if (Iyy > 1e-12) a = -Myc / Iyy;
    else if (Ixx > 1e-12) b = Mxc / Ixx;
  }

  const W_m = plateW / 1000, D_m = plateD / 1000;
  const yPiv = Mxc >= 0 ? yc / 1000 - D_m / 2 : yc / 1000 + D_m / 2;
  const xPiv = Myc >= 0 ? xc / 1000 + W_m / 2 : xc / 1000 - W_m / 2;
  let sumDyP2 = 0, sumDxP2 = 0;
  if (st.distModel === "pivot") {
    bolts.forEach(bt => {
      sumDyP2 += Math.pow(bt.y / 1000 - yPiv, 2);
      sumDxP2 += Math.pow(bt.x / 1000 - xPiv, 2);
    });
  }

  const boltLoads = bolts.map((bt, i) => {
    const r = rel[i];
    let FA = st.Fz / n;
    if (st.distModel === "centroidal") {
      FA += a * r.dx + b * r.dy;
    } else {
      if (sumDyP2 > 1e-12) FA += (Math.abs(Mxc) * Math.abs(bt.y / 1000 - yPiv)) / sumDyP2;
      if (sumDxP2 > 1e-12) FA += (Math.abs(Myc) * Math.abs(bt.x / 1000 - xPiv)) / sumDxP2;
    }

    let Fqx = st.Fx / n, Fqy = st.Fy / n;
    if (Ip > 1e-12) {
      Fqx -= (Mzc * r.dy) / Ip;
      Fqy += (Mzc * r.dx) / Ip;
    }
    const FQ = Math.hypot(Fqx, Fqy);
    return { id: bt.id, x: bt.x, y: bt.y, FA, Fqx, Fqy, FQ };
  });

  // [FIX 03] detect moments that the pattern cannot resist (were silently dropped)
  const central = st.distModel === "centroidal";
  const MxLost = central ? Mxc - (a * Ixy + b * Ixx) : 0;
  const MyLost = central ? Myc + (a * Iyy + b * Ixy) : 0;
  const MzLost = Ip > 1e-12 ? 0 : Mzc;
  const momentOK = Math.hypot(MxLost, MyLost, MzLost) < 1e-6;

  return { Mxc, Myc, Mzc, Ixx, Iyy, Ixy, Ip, boltLoads, momentOK };
}

/**
 * ============================================================================
 * 4. VDI 2230-1 ENGINE (STEPS R1 - R13), CONCENTRIC CLAMPING AND LOADING ONLY
 *    Not covered: eccentric clamping/loading, bolt bending, prying, one-sided
 *    opening, limiting size G, and temperature-dependent material properties.
 * ============================================================================
 */
// [FIX 15] VDI 2230-1 Table 2. Rows: l_A/h = 0, 0.1, 0.2, >=0.3. Columns: a_k/h = 0, 0.1, 0.3, >=0.5.
const N_LA = [0, 0.1, 0.2, 0.3];
const N_AK = [0, 0.1, 0.3, 0.5];
const N_TABLE = {
  SV1: [[0.70, 0.55, 0.30, 0.13], [0.52, 0.41, 0.22, 0.10], [0.34, 0.28, 0.16, 0.07], [0.16, 0.14, 0.12, 0.04]],
  SV2: [[0.57, 0.46, 0.30, 0.13], [0.44, 0.36, 0.21, 0.10], [0.30, 0.25, 0.16, 0.07], [0.16, 0.14, 0.12, 0.04]],
  SV3: [[0.44, 0.37, 0.26, 0.12], [0.35, 0.30, 0.20, 0.09], [0.26, 0.23, 0.15, 0.07], [0.16, 0.14, 0.12, 0.04]],
  SV4: [[0.42, 0.34, 0.25, 0.12], [0.33, 0.27, 0.16, 0.08], [0.23, 0.19, 0.12, 0.06], [0.14, 0.13, 0.10, 0.03]],
  SV5: [[0.30, 0.25, 0.22, 0.10], [0.24, 0.21, 0.15, 0.07], [0.19, 0.17, 0.12, 0.06], [0.14, 0.13, 0.10, 0.03]],
  SV6: [[0.15, 0.14, 0.14, 0.07], [0.13, 0.12, 0.10, 0.06], [0.11, 0.11, 0.09, 0.06], [0.10, 0.10, 0.08, 0.03]]
};
const SV_INFO = {
  SV1: "Upper load at the top face, lower load at the bottom face",
  SV2: "Upper load a little below the top face, lower load at the bottom face",
  SV3: "Both loads a little inside the outer faces",
  SV4: "Upper load just above mid-height, lower load at the bottom face",
  SV5: "Upper load just above mid-height, lower load a little above the bottom face",
  SV6: "Both loads right next to the interface"
};
const svAllowed = (sv, jointType) => jointType !== "EV" || ["SV1", "SV2", "SV4"].includes(sv);

function interpolateN(sv, akh, lah) {
  const locate = (grid, v) => {
    const x = Math.max(0, Math.min(grid[grid.length - 1], v));
    let i = 0;
    while (i < grid.length - 2 && x > grid[i + 1]) i++;
    return [i, (x - grid[i]) / (grid[i + 1] - grid[i])];
  };
  const [i, u] = locate(N_LA, lah), [j, v] = locate(N_AK, akh);
  const T = N_TABLE[sv];
  return (1 - u) * ((1 - v) * T[i][j] + v * T[i][j + 1]) + u * ((1 - v) * T[i + 1][j] + v * T[i + 1][j + 1]);
}

function computeLoadIntro(bl, st, h) {
  const th = ISO_THREADS[st.boltSize];
  const num = v => Math.max(0, Number(v) || 0);
  const clamp01 = v => Math.max(0, Math.min(1, v));
  const moduli = st.layers.map(l => l.E);
  if (st.jointType === "EV") moduli.push((MATERIALS[st.evMat] || MATERIALS.S355J2).E);
  const mixedE = Math.max(...moduli) / Math.min(...moduli) > 1.05;

  if (st.nMode === "manual") {
    const a = clamp01(num(st.nLow)), b = clamp01(num(st.nHigh));
    return { mode: "manual", sv: null, ak: null, lA: null, h, n: (a + b) / 2, nLo: Math.min(a, b), nHi: Math.max(a, b), mixedE, covered: false, far: false, deep: false };
  }

  let sv = svAllowed(st.svType, st.jointType) ? st.svType : "SV1";
  let ak = num(st.ak), lA = num(st.lA), covered = false, deep = false;
  if (st.nMode === "auto") {
    // ASSUMPTIONS: the load enters through a rectangular part centred on (xL, yL); the lower side is
    // supported at the bottom face; l_A = 0. At or above the plate top -> SV1. Inside the stack, the
    // depth picks SV1 / SV2 / SV4 (the limits 10 % and 35 % of the stack are our own choice).
    const plates = st.layers.map(l => Math.max(1, Number(l.h) || 1));
    const stack = plates.reduce((a, b) => a + b, 0);
    const toInterface = st.jointType === "EV" ? stack : stack - plates[plates.length - 1];
    const zTop = LOAD_HEIGHT_FROM_PLATE_TOP ? st.zL : st.zL - toInterface;
    const depth = Math.max(0, -zTop) / stack;
    sv = depth <= 0.1 ? "SV1" : depth <= 0.35 ? "SV2" : "SV4";
    deep = depth > 0.5;
    const dx = Math.max(0, Math.abs(bl.x - st.xL) - num(st.attW) / 2);
    const dy = Math.max(0, Math.abs(bl.y - st.yL) - num(st.attD) / 2);
    const edge = Math.hypot(dx, dy);
    covered = edge < th.s / Math.sqrt(3);
    ak = Math.max(0, edge - th.dw / 2);
    lA = 0;
  }
  const n = interpolateN(sv, ak / h, lA / h);
  const spread = Math.min(100, num(st.nSpread)) / 100;
  return { mode: st.nMode, sv, ak, lA, h, n, nLo: clamp01(n * (1 - spread)), nHi: clamp01(n * (1 + spread)), mixedE, covered, far: ak / h > 0.5, deep };
}

function calculateVDI2230ForBolt(bl, geom, st) {
  const th = ISO_THREADS[st.boltSize];
  // [FIX 07] size-dependent minimum strengths
  const pc = getBoltProps(st.propClass, th.d);
  const Rp02 = pc.Rp02;
  const { d, p, d2, d3, ds, As, Ad, Ad3, dw, dh, wH } = th;
  const DA = geom.DA;

  // Stack geometry (include washer thickness if enabled)
  const washerThick = st.useWasher ? (st.jointType === "SV" ? 2 * wH : wH) : 0;
  const platesThick = st.layers.reduce((acc, l) => acc + Math.max(1, Number(l.h) || 1), 0);
  const lK = platesThick + washerThick;

  // Effective E_P and alpha_P across clamped layers
  let sumHOverE = st.useWasher ? washerThick / 210000 : 0;
  let sumHAlpha = st.useWasher ? washerThick * 11.5e-6 : 0;
  let pG_min = Infinity;
  st.layers.forEach(l => {
    const h = Math.max(1, Number(l.h) || 1);
    sumHOverE += h / Math.max(1000, l.E);
    sumHAlpha += h * l.alpha;
    if (l.pG < pG_min) pG_min = l.pG;
  });
  const EP_eff = lK / sumHOverE;
  const alphaP_eff = sumHAlpha / lK;

  const FA_N = bl.FA * 1000;
  const FQ_N = bl.FQ * 1000;
  // [FIX 02] axial load range over one load cycle, valid for tension and compression bolts
  const FKseal_N = st.FKseal * 1000;
  const alternating = st.dynCycle === "alternating";
  const pulsating = st.dynCycle === "pulsating";
  const FA_hi = alternating ? Math.abs(FA_N) : pulsating ? Math.max(0, FA_N) : FA_N;
  const FA_lo = alternating ? -Math.abs(FA_N) : pulsating ? Math.min(0, FA_N) : FA_N;

  // R1: Tightening Factor
  const alphaA = Math.max(1.0, Number(st.alphaA) || 1.6);

  // R2: Minimum Required Clamp Force
  const qF = 1;
  const FK_slip = FQ_N / (Math.max(0.01, st.muT) * qF);
  const FK_erf = Math.max(FK_slip, FKseal_N);

  // R3: Resiliences (mm/N) & Load Factor
  const ls = Math.min(lK, Math.max(0, Number(st.ls) || 0));
  const lGew = Math.max(0, lK - ls);
  const lSK = 0.5 * d;
  const lG = 0.5 * d;
  const lM = st.jointType === "SV" ? 0.4 * d : 0.33 * d;

  // [FIX 05] tapped joints: engaged-thread term uses the modulus of the tapped part
  const baseMat = MATERIALS[st.evMat] || MATERIALS.S355J2;
  const E_M = st.jointType === "EV" ? baseMat.E : pc.Es;
  const delta_S = (lSK / Ad + ls / Ad + lGew / Ad3 + lG / Ad3) / pc.Es + lM / (Ad * E_M);

  const w = st.jointType === "SV" ? 1 : 2;
  const betaL = lK / dw;
  const yRatio = Math.min(DA / dw, 3.0);
  let tanPhi = st.jointType === "SV"
    ? 0.362 + 0.032 * Math.log(Math.max(0.1, betaL / 2)) + 0.153 * Math.log(Math.max(1, yRatio))
    : 0.348 + 0.013 * Math.log(Math.max(0.1, betaL)) + 0.193 * Math.log(Math.max(1, yRatio));
  tanPhi = Math.max(0.18, Math.min(0.65, tanPhi));
  const DA_Gr = dw + w * lK * tanPhi;

  let delta_P = 0, coneCase = "Case 2";
  if (DA <= dw) {
    coneCase = "Case 1 (Cyl)";
    delta_P = lK / (EP_eff * (Math.PI / 4) * Math.max(1, DA * DA - dh * dh));
  } else if (DA >= DA_Gr) {
    coneCase = "Case 3 (Cone)";
    const term = Math.log(((dw + dh) * (dw + w * lK * tanPhi - dh)) / ((dw - dh) * (dw + w * lK * tanPhi + dh)));
    delta_P = (2 * term) / (w * Math.PI * EP_eff * dh * tanPhi);
  } else {
    coneCase = "Case 2 (Cone+Cyl)";
    const tCone = (2 / (w * dh * tanPhi)) * Math.log(((dw + dh) * (DA - dh)) / ((dw - dh) * (DA + dh)));
    const tCyl = (4 / (DA * DA - dh * dh)) * (lK - (DA - dw) / (w * tanPhi));
    delta_P = (tCone + tCyl) / (Math.PI * EP_eff);
  }

  const Phi_K = delta_P / (delta_S + delta_P);
  // [FIX 15] n is checked as a range: the bolt (yield, bearing, fatigue) at n high,
  //          the clamp force (slip, gapping) at n low. The diagram shows the nominal n.
  const intro = computeLoadIntro(bl, st, lK);
  const Phi_n = intro.n * Phi_K;
  const Phi_hi = intro.nHi * Phi_K;
  const Phi_lo = intro.nLo * Phi_K;
  const F_SA = Phi_n * FA_N;
  const F_PA = (1 - Phi_n) * FA_N;
  // [FIX 02] cycle limits
  const F_SA_hi = Phi_hi * FA_hi;
  const F_SA_lo = Phi_hi * FA_lo;
  const F_PA_hi = (1 - Phi_lo) * FA_hi;

  // R4: Embedding Loss & Thermal Preload Shift
  const nInterfaces = st.layers.length - 1 + (st.useWasher ? (st.jointType === "SV" ? 2 : 1) : 0);
  const Rz = Math.max(1, Number(st.Rz) || 16);
  // [FIX 04] VDI 2230 Table 5 guide values, including the shear rows (um)
  const sheared = FQ_N > 1;
  const band = Rz < 10 ? 0 : Rz < 40 ? 1 : 2;
  const fzHead = (sheared ? [3, 4.5, 6.5] : [2.5, 3, 4])[band];
  const fzInterface = (sheared ? [2, 2.5, 3.5] : [1.5, 2, 3])[band];
  const fz_um = 3 + (st.jointType === "SV" ? 2 : 1) * fzHead + nInterfaces * fzInterface;
  const f_Z = fz_um / 1000; // mm
  const F_Z = f_Z / (delta_S + delta_P); // N

  const dT = Number(st.dT) || 0;
  const dF_Vth = (lK * (alphaP_eff - pc.alpha) * dT) / (delta_S + delta_P); // N

  // R5 & R6: Preload Window
  // [FIX 02] uses worst-case tension of the cycle
  const F_Mmin = Math.max(500, FK_erf + Math.max(0, F_PA_hi) + F_Z - Math.min(0, dF_Vth));
  const F_Mmax = alphaA * F_Mmin;
  // [FIX 01] F_KRmin / isGapping moved below F_Mzul (they were circular here)

  // R7: Permissible Assembly Preload F_Mzul (90% Rp0.2 von Mises)
  const muG = Math.max(0.04, Number(st.muG) || 0.14);
  const muK = Math.max(0.04, Number(st.muK) || 0.14);
  const torsionTerm = 1.5 * (d2 / ds) * (p / (Math.PI * d2) + 1.155 * muG);
  const F_Mzul = (As * 0.9 * Rp02) / Math.sqrt(1 + 3 * torsionTerm * torsionTerm);
  const util = F_Mmax / F_Mzul;

  // [FIX 01] Applied assembly preload. All bolts are tightened alike to F_Mzul, so every
  //          check below uses F_M and not the bolt's own minimum requirement F_Mmax.
  const F_M = F_Mzul;
  const F_KRmin = F_M / alphaA - F_Z - Math.max(0, F_PA_hi) + Math.min(0, dF_Vth);
  const isGapping = F_KRmin <= 0;

  // R8: Working Stress & Yield Safety S_F
  // [FIX 01] F_M instead of F_Mmax; [FIX 02] cycle maximum of F_SA
  const F_Bmax = F_M + Math.max(0, F_SA_hi) + Math.max(0, dF_Vth);
  const sigma_zB = F_Bmax / As;
  const M_G = F_M * (0.16 * p + 0.58 * d2 * muG); // [FIX 01]
  const Wp = (Math.PI / 16) * Math.pow(ds, 3);
  const tau_max = M_G / Wp;
  const sigma_redB = Math.sqrt(sigma_zB * sigma_zB + 3 * Math.pow(0.5 * tau_max, 2));
  const S_F = Rp02 / Math.max(0.1, sigma_redB);

  // R9: Fatigue Safety S_D
  // [FIX 02] full amplitude, also for compression-side bolts
  const sigma_a = (F_SA_hi - F_SA_lo) / (2 * As);
  const sigma_ASV = 0.85 * (150 / d + 45);
  const S_D = sigma_a > 0.01 ? sigma_ASV / sigma_a : 99.9;

  // R10: Bearing Pressure Safety S_P
  const Ap = (Math.PI / 4) * Math.max(1, dw * dw - dh * dh);
  const p_Mmax = Math.max(F_M, F_Bmax) / Ap; // [FIX 01]
  // [FIX 09] only the plates in contact with head / nut / washer count
  const pG_first = st.layers[0].pG;
  const pG_last = st.layers[st.layers.length - 1].pG;
  const pG_bearing = st.jointType === "SV" ? Math.min(pG_first, pG_last) : pG_first;
  const S_P = pG_bearing / Math.max(0.1, p_Mmax);

  // R11: Minimum Thread Engagement Length (EV)
  // [FIX 10] VDI 2230 thread-stripping equation (was an unsourced fit).
  // m_eff is the EFFECTIVE engagement: full threads only. m_ges adds 2P for incomplete threads.
  // Nominal thread dimensions. C1 = 1 assumes a tapped block with s/d >= 1.9.
  let m_eff_min = 0.8 * d;
  let R_S = null;
  let evPass = true;
  if (st.jointType === "EV") {
    const tan30 = Math.tan(Math.PI / 6);
    const D2 = d2, D1 = d - 1.08253 * p, C1 = 1;
    const nutTerm = p / 2 + (d - D2) * tan30;
    const boltTerm = p / 2 + (d2 - D1) * tan30;
    const tauBM = baseMat.tauB, tauBS = pc.tauRatio * pc.Rm;
    R_S = (tauBM * d * nutTerm) / (tauBS * D1 * boltTerm);
    const r3 = Math.max(0.4, Math.min(1, R_S));
    const C3 = 0.728 + 1.769 * r3 - 2.896 * r3 ** 2 + 1.296 * r3 ** 3;
    const r2 = Math.max(1, Math.min(2.2, R_S));
    const C2 = 5.594 - 13.682 * r2 + 14.107 * r2 ** 2 - 6.057 * r2 ** 3 + 0.9353 * r2 ** 4;
    const F_mS = BOLT_RM_OVERSTRENGTH * pc.Rm * As;
    const mTapped = (F_mS * p) / (C1 * C3 * tauBM * nutTerm * Math.PI * d);
    const mBolt = (F_mS * p) / (C1 * C2 * tauBS * boltTerm * Math.PI * D1);
    m_eff_min = Math.max(0.8 * d, mTapped, mBolt); // 0.8d floor kept from the original
    evPass = (Number(st.meff) || 0) >= m_eff_min;
  }
  const m_ges_min = m_eff_min + 2 * p;

  // R12: Slip Safety S_G & Backup Shear
  const S_G = FQ_N > 1 ? (Math.max(0, F_KRmin) * st.muT * qF) / FQ_N : 99.9;
  // [FIX 11] thread area when the shear plane is in the thread; tau_B by class; S_A >= 1.1 enforced
  const shearLayers = st.jointType === "EV" ? st.layers : st.layers.slice(0, -1);
  const deepestPlane = (st.useWasher ? wH : 0) + shearLayers.reduce((sum, l) => sum + Math.max(1, Number(l.h) || 1), 0);
  const threadInShear = shearLayers.length > 0 && deepestPlane >= ls;
  const A_shear = threadInShear ? Ad3 : Ad; // Ad3 is the conservative choice
  const shearUtil = FQ_N / (A_shear * pc.tauRatio * pc.Rm);
  const S_A = shearUtil > 1e-6 ? 1 / shearUtil : 99.9;
  // [FIX 12] slip limit is raised to 1.8 for alternating load
  const SGreq = alternating ? Math.max(st.SGmin, 1.8) : st.SGmin;

  // R13: Required Tightening Torque M_A (N*m)
  const D_Km = (dw + dh) / 2;
  const k_M = 0.16 * p + 0.58 * d2 * muG + (D_Km / 2) * muK;
  // [FIX 14] Torque with tightening scatter. The preload lands anywhere between F_M / alpha_A
  //          and F_M, so the wrench is set to the MIDDLE of that band. M_A_max is the ceiling
  //          (matches VDI Table A1), not a setting. Yield is checked at F_M, slip at F_M / alpha_A.
  const F_Mnom = (F_M + F_M / alphaA) / 2;
  const M_A = (F_Mnom * k_M) / 1000;
  const M_A_max = (F_M * k_M) / 1000;
  const M_A_min = M_A_max / alphaA;

  // Pass/Fail Checks
  const checks = {
    util: util <= 1.001,
    SF: S_F >= st.SFmin,
    SD: S_D >= st.SDmin,
    SP: S_P >= st.SPmin,
    SG: FQ_N <= 1 || S_G >= SGreq, // [FIX 12]
    gap: !isGapping,
    ev: evPass,
    shear: S_A >= 1.1, // [FIX 11]
    moment: geom.momentOK !== false // [FIX 03]
  };
  const allPass = Object.values(checks).every(Boolean);

  // Normalized governing safety ratio (1.0 = exactly at limit)
  const govRatio = Math.min(
    1.0 / Math.max(0.01, util),
    S_F / st.SFmin,
    S_D / st.SDmin,
    S_P / st.SPmin,
    FQ_N > 1 ? S_G / SGreq : 10, // [FIX 12]
    isGapping ? 0 : 10,
    evPass ? 10 : 0.5,
    S_A / 1.1, // [FIX 11]
    geom.momentOK === false ? 0 : 10 // [FIX 03]
  );

  return {
    bl,
    geom: { d, p, d2, d3, ds, As, Ad, dw, dh, DA, DA_Gr, lK, platesThick, washerThick, ls, lGew, tanPhi, coneCase, w },
    R1: { alphaA },
    R2: { FK_erf: FK_erf / 1000 },
    R3: { delta_S, delta_P, Phi_K, Phi_n, intro, F_SA: F_SA / 1000, F_PA: F_PA / 1000 },
    R4: { fz_um, F_Z: F_Z / 1000, dF_Vth: dF_Vth / 1000 },
    R56: { F_Mmin: F_Mmin / 1000, F_Mmax: F_Mmax / 1000, F_KRmin: F_KRmin / 1000, isGapping },
    R7: { F_Mzul: F_Mzul / 1000, util, F_M: F_M / 1000 },
    R8: { F_Bmax: F_Bmax / 1000, sigma_redB, S_F },
    R9: { sigma_a, sigma_ASV, S_D },
    R10: { Ap, p_Mmax, S_P },
    R11: { m_eff_min, m_eff: Number(st.meff) || 0, m_ges_min, R_S, evPass },
    R12: { S_G, SGreq, S_A, threadInShear, shearUtil },
    R13: { M_A, M_A_min, M_A_max, F_Mnom: F_Mnom / 1000, D_Km },
    checks,
    allPass,
    govRatio
  };
}

/**
 * ============================================================================
 * 5. THREE.JS 3D CAD ENGINE (ASSEMBLY VIEW + HALF-SECTION CUTAWAY)
 * ============================================================================
 */
let scene, camera, renderer, controls, raycaster, pointer;
let assemblyGroup, sectionGroup;
let boltMeshes = []; // For raycasting in assembly view
let hoveredBoltIdx = -1;
let animFrameId = null;

function initThree() {
  const canvas = document.getElementById("three-canvas");
  const wrapper = document.getElementById("viewport-wrapper");

  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b1120);

  camera = new THREE.PerspectiveCamera(40, wrapper.clientWidth / wrapper.clientHeight, 1, 8000);
  camera.position.set(260, 220, 280);

  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(wrapper.clientWidth, wrapper.clientHeight, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;

  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.maxDistance = 3000;

  // Studio CAE Lighting
  const hemi = new THREE.HemisphereLight(0xe2e8f0, 0x1e293b, 1.1);
  scene.add(hemi);
  const dir1 = new THREE.DirectionalLight(0xffffff, 1.4);
  dir1.position.set(250, 400, 300);
  scene.add(dir1);
  const dir2 = new THREE.DirectionalLight(0x38bdf8, 0.55);
  dir2.position.set(-250, 150, -250);
  scene.add(dir2);

  // Subtle Grid
  const grid = new THREE.GridHelper(600, 24, 0x1e293b, 0x111827);
  grid.position.y = -60;
  grid.name = "refGrid";
  scene.add(grid);

  assemblyGroup = new THREE.Group();
  sectionGroup = new THREE.Group();
  scene.add(assemblyGroup);
  scene.add(sectionGroup);

  raycaster = new THREE.Raycaster();
  pointer = new THREE.Vector2(-99, -99);

  // ResizeObserver for responsive canvas
  const ro = new ResizeObserver(() => {
    const w = wrapper.clientWidth;
    const h = wrapper.clientHeight;
    if (w > 0 && h > 0) {
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    }
  });
  ro.observe(wrapper);

  // Pointer events for raycasting
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("click", onCanvasClick);
  canvas.addEventListener("pointerleave", () => {
    hoveredBoltIdx = -1;
    document.getElementById("hover-tooltip").classList.add("hidden");
  });

  animateThree();
}

function disposeGroup(group) {
  while (group.children.length > 0) {
    const obj = group.children[0];
    group.remove(obj);
    obj.traverse(child => {
      if (child.geometry) child.geometry.dispose();
      if (child.material) {
        if (Array.isArray(child.material)) child.material.forEach(m => m.dispose());
        else child.material.dispose();
      }
    });
  }
}

// Helper: Color by safety status
function getBoltColorHex(res) {
  if (state.displayMode === "metallic") return 0x94a3b8;
  if (!res.allPass || res.govRatio < 1.0) return 0xf43f5e; // Red
  if (res.govRatio < 1.2) return 0xf59e0b; // Amber
  return 0x10b981; // Emerald
}

// Helper: Create 180-deg solid half-annulus geometry for Section Cutaway
function createHalfAnnulusGeo(rOut, rIn, height) {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, rOut, 0, Math.PI, false);
  shape.lineTo(-rIn, 0);
  shape.absarc(0, 0, rIn, Math.PI, 0, true);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false, curveSegments: 36 });
  // Rotate so extrusion depth runs along +Y
  geo.rotateX(-Math.PI / 2);
  return geo;
}

// Helper: Build a single 3D Bolt (Hex head, washer, shank, thread rings, nut)
function buildBoltObject(th, lK, ls, isSV, useWasher, colorHex, isSelected, boltIdx) {
  const grp = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({
    color: colorHex,
    metalness: state.displayMode === "metallic" ? 0.78 : 0.45,
    roughness: state.displayMode === "metallic" ? 0.28 : 0.42
  });
  const threadMat = new THREE.MeshStandardMaterial({
    color: state.displayMode === "metallic" ? 0x64748b : colorHex,
    metalness: 0.55,
    roughness: 0.5
  });

  const headRadius = th.s / Math.sqrt(3);
  const wTop = useWasher ? th.wH : 0;
  const wBot = (useWasher && isSV) ? th.wH : 0;
  const platesH = lK - wTop - wBot;

  // Hex Head (top of stack: y = platesH + wTop)
  const headGeo = new THREE.CylinderGeometry(headRadius, headRadius, th.k, 6);
  const headMesh = new THREE.Mesh(headGeo, mat);
  headMesh.position.y = platesH + wTop + th.k / 2;
  headMesh.userData.boltIdx = boltIdx;
  grp.add(headMesh);

  // Subtle hex head edge wireframe
  const headEdges = new THREE.LineSegments(new THREE.EdgesGeometry(headGeo), new THREE.LineBasicMaterial({ color: 0x0f172a, transparent: true, opacity: 0.5 }));
  headMesh.add(headEdges);

  // Top Washer
  if (useWasher) {
    const wGeo = new THREE.CylinderGeometry(th.wOD / 2, th.wOD / 2, th.wH, 24);
    const wMesh = new THREE.Mesh(wGeo, new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.7, roughness: 0.3 }));
    wMesh.position.y = platesH + th.wH / 2;
    grp.add(wMesh);
  }

  // Shank + Threaded Rod
  const extLen = isSV ? (th.m + 0.4 * th.d) : Math.max(th.d * 0.8, state.meff);
  const totalShaft = platesH + wTop + wBot + extLen;
  const shaftGeo = new THREE.CylinderGeometry(th.d / 2, th.d / 2, totalShaft, 20);
  const shaftMesh = new THREE.Mesh(shaftGeo, threadMat);
  shaftMesh.position.y = platesH + wTop - totalShaft / 2;
  shaftMesh.userData.boltIdx = boltIdx;
  grp.add(shaftMesh);

  // Nut (SV)
  if (isSV) {
    if (useWasher) {
      const wGeo2 = new THREE.CylinderGeometry(th.wOD / 2, th.wOD / 2, th.wH, 24);
      const wMesh2 = new THREE.Mesh(wGeo2, new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.7, roughness: 0.3 }));
      wMesh2.position.y = -th.wH / 2;
      grp.add(wMesh2);
    }
    const nutGeo = new THREE.CylinderGeometry(headRadius, headRadius, th.m, 6);
    const nutMesh = new THREE.Mesh(nutGeo, mat);
    nutMesh.position.y = -wBot - th.m / 2;
    nutMesh.userData.boltIdx = boltIdx;
    grp.add(nutMesh);
  }

  // Cyan selection ring around head
  if (isSelected) {
    const ringGeo = new THREE.TorusGeometry(headRadius * 1.25, Math.max(0.8, th.d * 0.08), 12, 32);
    ringGeo.rotateX(Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0x22d3ee });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.y = platesH + wTop + th.k * 0.5;
    grp.add(ring);
  }

  return grp;
}

function rebuild3DScene() {
  if (!scene || !lastResults) return;
  disposeGroup(assemblyGroup);
  disposeGroup(sectionGroup);
  boltMeshes = [];

  const { geom, boltResults } = lastResults;
  const active = boltResults[state.selectedBoltIdx] || boltResults[0];
  const th = ISO_THREADS[state.boltSize];

  assemblyGroup.visible = state.viewMode === "assembly";
  sectionGroup.visible = state.viewMode === "section";
  document.getElementById("section-hud").classList.toggle("hidden", state.viewMode !== "section");
  document.getElementById("assembly-hud").classList.toggle("hidden", state.viewMode !== "assembly");

  // --- 1. BUILD ASSEMBLY VIEW ---
  const platesH = active.geom.platesThick;
  let curY = platesH;
  const isTransparent = state.plateOpacity < 0.98;

  state.layers.forEach((l, idx) => {
    const h = Math.max(1, Number(l.h) || 1);
    let plateGeo;
    if (state.patternMode === "circle") {
      const r = Math.max(geom.plateW, geom.plateD) / 2;
      plateGeo = new THREE.CylinderGeometry(r, r, h, 48);
    } else {
      plateGeo = new THREE.BoxGeometry(geom.plateW, h, geom.plateD);
    }
    const pMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(l.color || "#475569"),
      metalness: 0.55,
      roughness: 0.45,
      transparent: isTransparent,
      opacity: state.plateOpacity,
      depthWrite: !isTransparent
    });
    const pMesh = new THREE.Mesh(plateGeo, pMat);
    pMesh.position.set(geom.xc, curY - h / 2, -geom.yc);
    assemblyGroup.add(pMesh);

    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(plateGeo),
      new THREE.LineBasicMaterial({ color: 0x0f172a, transparent: true, opacity: 0.7 })
    );
    pMesh.add(edges);
    curY -= h;
  });

  // Render Bolts in Pattern
  const maxFQ = Math.max(1, ...boltResults.map(r => r.bl.FQ));
  const maxFA = Math.max(1, ...boltResults.map(r => Math.abs(r.bl.FA)));

  boltResults.forEach((res, idx) => {
    const isSel = idx === state.selectedBoltIdx;
    const bGrp = buildBoltObject(
      th, active.geom.lK, active.geom.ls,
      state.jointType === "SV", state.useWasher,
      getBoltColorHex(res), isSel, idx
    );
    bGrp.position.set(res.bl.x, 0, -res.bl.y);
    assemblyGroup.add(bGrp);
    bGrp.traverse(c => { if (c.isMesh && c.userData.boltIdx !== undefined) boltMeshes.push(c); });

    // Per-bolt 3D Force Vectors
    if (state.showVectors) {
      const topY = platesH + (state.useWasher ? th.wH : 0) + th.k + 4;
      if (Math.abs(res.bl.FA) > 0.1) {
        const len = 18 + (Math.abs(res.bl.FA) / maxFA) * 38;
        const dir = new THREE.Vector3(0, res.bl.FA >= 0 ? 1 : -1, 0);
        const origin = new THREE.Vector3(res.bl.x, res.bl.FA >= 0 ? topY : topY + len, -res.bl.y);
        const arrow = new THREE.ArrowHelper(dir, origin, len, res.bl.FA >= 0 ? 0xf43f5e : 0x3b82f6, 9, 5);
        assemblyGroup.add(arrow);
      }
      if (res.bl.FQ > 0.1) {
        const len = 16 + (res.bl.FQ / maxFQ) * 34;
        const dir = new THREE.Vector3(res.bl.Fqx, 0, -res.bl.Fqy).normalize();
        const origin = new THREE.Vector3(res.bl.x, platesH + 2, -res.bl.y);
        const arrow = new THREE.ArrowHelper(dir, origin, len, 0xf59e0b, 8, 4.5);
        assemblyGroup.add(arrow);
      }
    }
  });

  // External Load Point Marker & 3D Load Arrows
  if (state.showVectors) {
    const lp = new THREE.Vector3(state.xL, platesH + state.zL, -state.yL);
    const sp = new THREE.Mesh(
      new THREE.SphereGeometry(5, 16, 16),
      new THREE.MeshBasicMaterial({ color: 0xa855f7 })
    );
    sp.position.copy(lp);
    assemblyGroup.add(sp);

    // Dashed vertical drop line from load point to plate top
    const lineGeo = new THREE.BufferGeometry().setFromPoints([lp, new THREE.Vector3(state.xL, platesH, -state.yL)]);
    const line = new THREE.Line(lineGeo, new THREE.LineDashedMaterial({ color: 0xa855f7, dashSize: 5, gapSize: 3 }));
    line.computeLineDistances();
    assemblyGroup.add(line);

    // [FIX 15] footprint of the attached part (auto mode)
    if (state.nMode === "auto" && state.attW > 0 && state.attD > 0) {
      const fpGeo = new THREE.BoxGeometry(state.attW, 3, state.attD);
      const fp = new THREE.Mesh(fpGeo, new THREE.MeshBasicMaterial({ color: 0xa855f7, transparent: true, opacity: 0.35, depthWrite: false }));
      fp.add(new THREE.LineSegments(new THREE.EdgesGeometry(fpGeo), new THREE.LineBasicMaterial({ color: 0xd8b4fe })));
      fp.position.set(state.xL, platesH + 1.6, -state.yL);
      assemblyGroup.add(fp);
    }

    const extLen = 55;
    if (Math.abs(state.Fx) > 0.1) assemblyGroup.add(new THREE.ArrowHelper(new THREE.Vector3(Math.sign(state.Fx), 0, 0), lp, extLen, 0xc084fc, 12, 6));
    if (Math.abs(state.Fy) > 0.1) assemblyGroup.add(new THREE.ArrowHelper(new THREE.Vector3(0, 0, -Math.sign(state.Fy)), lp, extLen, 0xc084fc, 12, 6));
    if (Math.abs(state.Fz) > 0.1) assemblyGroup.add(new THREE.ArrowHelper(new THREE.Vector3(0, Math.sign(state.Fz), 0), lp, extLen, 0xe879f9, 12, 6));
  }

  // --- 2. BUILD 3D HALF-SECTION CUTAWAY (SELECTED BOLT) ---
  const rPlate = Math.max(active.geom.DA / 2, th.dw * 1.35);
  let sY = platesH;
  state.layers.forEach((l) => {
    const h = Math.max(1, Number(l.h) || 1);
    const halfGeo = createHalfAnnulusGeo(rPlate, th.dh / 2, h);
    const pMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(l.color || "#475569"),
      metalness: 0.5,
      roughness: 0.45,
      transparent: isTransparent,
      opacity: state.plateOpacity
    });
    const m = new THREE.Mesh(halfGeo, pMat);
    m.position.y = sY - h;
    sectionGroup.add(m);

    const ed = new THREE.LineSegments(new THREE.EdgesGeometry(halfGeo), new THREE.LineBasicMaterial({ color: 0x0f172a, transparent: true, opacity: 0.7 }));
    m.add(ed);
    sY -= h;
  });

  // Solid Bolt in Section Cutaway (classic CAD half-section convention)
  const secBolt = buildBoltObject(
    th, active.geom.lK, active.geom.ls,
    state.jointType === "SV", state.useWasher,
    getBoltColorHex(active), false, state.selectedBoltIdx
  );
  sectionGroup.add(secBolt);

  // Volumetric VDI 2230 3D Deformation Cone / Compression Frustum (Half-Cutaway)
  const coneMat = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    emissive: 0xd97706,
    emissiveIntensity: 0.25,
    transparent: true,
    opacity: 0.38,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  const rTop = th.dw / 2;
  const rMid = Math.min(active.geom.DA, active.geom.DA_Gr) / 2;
  if (state.jointType === "SV") {
    // Symmetric double frustum (w=1)
    const halfH = platesH / 2;
    const cTop = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rMid, halfH, 32, 1, false, Math.PI / 2, Math.PI), coneMat); // [FIX 13] was rotated 90 deg from the cut plane
    cTop.position.y = halfH + halfH / 2;
    sectionGroup.add(cTop);
    const cBot = new THREE.Mesh(new THREE.CylinderGeometry(rMid, rTop, halfH, 32, 1, false, Math.PI / 2, Math.PI), coneMat); // [FIX 13] was rotated 90 deg from the cut plane
    cBot.position.y = halfH / 2;
    sectionGroup.add(cBot);
  } else {
    // Single frustum (w=2)
    const cSingle = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rMid, platesH, 32, 1, false, Math.PI / 2, Math.PI), coneMat); // [FIX 13] was rotated 90 deg from the cut plane
    cSingle.position.y = platesH / 2;
    sectionGroup.add(cSingle);

    // Tapped base visual engagement indicator
    const evH = Math.max(active.R11.m_eff, active.R11.m_eff_min) + 8;
    const baseGeo = createHalfAnnulusGeo(rPlate, th.d3 / 2, evH);
    const baseMesh = new THREE.Mesh(baseGeo, new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.5, roughness: 0.5, transparent: true, opacity: 0.7 }));
    baseMesh.position.y = -evH;
    sectionGroup.add(baseMesh);
  }

  // [FIX 13] show the cone outline on the cut face (the half-cone itself sits inside the plates)
  const rHole = th.dh / 2;
  const profile = state.jointType === "SV"
    ? [[rHole, 0], [rTop, 0], [rMid, platesH / 2], [rTop, platesH], [rHole, platesH]]
    : [[rHole, 0], [rMid, 0], [rTop, platesH], [rHole, platesH]];
  [1, -1].forEach(side => {
    const face = new THREE.Shape(profile.map(([x, y]) => new THREE.Vector2(side * x, y)));
    const faceMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false });
    const faceMesh = new THREE.Mesh(new THREE.ShapeGeometry(face), faceMat);
    faceMesh.position.z = 0.3;
    faceMesh.renderOrder = 2;
    sectionGroup.add(faceMesh);
  });

  // Update Section HUD values
  document.getElementById("hud-cone-case").textContent = active.geom.coneCase;
  document.getElementById("hud-lk-dw").textContent = `${fmt(active.geom.lK, 1)} / ${fmt(th.dw, 1)} mm`;
  document.getElementById("hud-da").textContent = `${fmt(active.geom.DA, 1)} mm`;
  document.getElementById("hud-deltas").textContent = `${fmtSci(active.R3.delta_S)} / ${fmtSci(active.R3.delta_P)}`;
  document.getElementById("hud-phi").textContent = fmt(active.R3.Phi_n, 4);
  const evRow = document.getElementById("hud-ev-row");
  if (state.jointType === "EV") {
    evRow.classList.remove("hidden");
    const meffEl = document.getElementById("hud-meff");
    meffEl.textContent = `${fmt(active.R11.m_eff, 1)} / ${fmt(active.R11.m_eff_min, 1)} mm`;
    meffEl.className = active.R11.evPass ? "font-bold text-emerald-400" : "font-bold text-rose-400";
  } else {
    evRow.classList.add("hidden");
  }
}

function setCameraPreset(preset) {
  if (!camera || !controls || !lastResults) return;
  const { geom, boltResults } = lastResults;
  const active = boltResults[state.selectedBoltIdx] || boltResults[0];
  const platesH = active.geom.platesThick;

  if (state.viewMode === "section") {
    const dist = Math.max(85, active.geom.lK * 2.2);
    controls.target.set(0, platesH / 2, 0);
    if (preset === "top") camera.position.set(0, dist * 1.4, 0.1);
    else if (preset === "front") camera.position.set(0, platesH / 2, dist);
    else if (preset === "side") camera.position.set(dist, platesH / 2, 0);
    else camera.position.set(dist * 0.75, platesH * 0.8 + dist * 0.45, dist * 0.9);
  } else {
    const span = Math.max(geom.plateW, geom.plateD, 160);
    const dist = span * 1.35;
    controls.target.set(geom.xc, platesH / 2, -geom.yc);
    if (preset === "top") camera.position.set(geom.xc, dist * 1.25, -geom.yc + 0.1);
    else if (preset === "front") camera.position.set(geom.xc, platesH / 2, -geom.yc + dist);
    else if (preset === "side") camera.position.set(geom.xc + dist, platesH / 2, -geom.yc);
    else camera.position.set(geom.xc + dist * 0.72, platesH + dist * 0.65, -geom.yc + dist * 0.82);
  }
  controls.update();
}

function onPointerMove(e) {
  if (state.viewMode !== "assembly" || !renderer || !lastResults) return;
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

  raycaster.setFromCamera(pointer, camera);
  const hits = raycaster.intersectObjects(boltMeshes, false);
  const tt = document.getElementById("hover-tooltip");

  if (hits.length > 0) {
    const idx = hits[0].object.userData.boltIdx;
    hoveredBoltIdx = idx;
    renderer.domElement.style.cursor = "pointer";
    const res = lastResults.boltResults[idx];
    document.getElementById("tt-title").textContent = `Bolt #${res.bl.id}`;
    const stEl = document.getElementById("tt-status");
    stEl.textContent = res.allPass ? "PASS" : "FAIL";
    stEl.className = res.allPass
      ? "px-1.5 py-0.5 rounded text-[9px] font-bold bg-emerald-500/20 text-emerald-300"
      : "px-1.5 py-0.5 rounded text-[9px] font-bold bg-rose-500/20 text-rose-300";
    document.getElementById("tt-coords").textContent = `(${fmt(res.bl.x, 0)}, ${fmt(res.bl.y, 0)}) mm`;
    document.getElementById("tt-fa").textContent = `${fmt(res.bl.FA, 2)} kN`;
    document.getElementById("tt-fq").textContent = `${fmt(res.bl.FQ, 2)} kN`;
    document.getElementById("tt-sf").textContent = fmt(Math.min(res.R8.S_F, res.R9.S_D, res.R10.S_P, res.R12.S_G), 2);

    tt.style.left = `${Math.min(rect.width - 180, e.clientX - rect.left + 14)}px`;
    tt.style.top = `${Math.max(8, e.clientY - rect.top - 10)}px`;
    tt.classList.remove("hidden");
  } else {
    hoveredBoltIdx = -1;
    renderer.domElement.style.cursor = "grab";
    tt.classList.add("hidden");
  }
}

function onCanvasClick() {
  if (state.viewMode === "assembly" && hoveredBoltIdx >= 0) {
    state.selectedBoltIdx = hoveredBoltIdx;
    renderAll();
  }
}

function updateProjectedBadges() {
  const layer = document.getElementById("badges-layer");
  if (!state.showBadges || state.viewMode !== "assembly" || !lastResults || !camera) {
    layer.innerHTML = "";
    return;
  }
  const wrapper = document.getElementById("viewport-wrapper");
  const w = wrapper.clientWidth, h = wrapper.clientHeight;
  const th = ISO_THREADS[state.boltSize];
  const platesH = lastResults.boltResults[0].geom.platesThick;
  const yOff = platesH + (state.useWasher ? th.wH : 0) + th.k + 12;

  let html = "";
  lastResults.boltResults.forEach((res, idx) => {
    const v = new THREE.Vector3(res.bl.x, yOff, -res.bl.y).project(camera);
    if (v.z < 1) {
      const sx = (v.x * 0.5 + 0.5) * w;
      const sy = (-v.y * 0.5 + 0.5) * h;
      if (sx > 10 && sx < w - 10 && sy > 10 && sy < h - 10) {
        const cls = idx === state.selectedBoltIdx ? "selected" : (idx === lastResults.criticalIdx ? "critical" : "");
        html += `<div class="bolt-3d-badge ${cls}" style="left:${sx}px;top:${sy}px">#${res.bl.id}</div>`;
      }
    }
  });
  layer.innerHTML = html;
}

function animateThree() {
  animFrameId = requestAnimationFrame(animateThree);
  if (controls) controls.update();
  if (renderer && scene && camera) {
    renderer.render(scene, camera);
    updateProjectedBadges();
  }
}

/**
 * ============================================================================
 * 6. 2D JOINT DIAGRAM (VERSPANNUNGSSCHAUBILD) & DASHBOARD RENDERING
 * ============================================================================
 */
function renderJointDiagramSVG(res) {
  const svg = document.getElementById("svg-joint-diagram");
  const W = 380, H = 250, padL = 48, padR = 20, padT = 20, padB = 30;
  const plotW = W - padL - padR, plotH = H - padT - padB;

  const { delta_S, delta_P, F_SA, F_PA } = res.R3;
  // [FIX 01] diagram shows the applied preload and its minimum F_M / alpha_A
  const { F_KRmin } = res.R56;
  const F_Mmax = res.R7.F_M, F_Mmin = res.R7.F_M / res.R1.alphaA;
  const { F_Z } = res.R4;

  const fS_max = F_Mmax * 1000 * delta_S;
  const fP_max = F_Mmax * 1000 * delta_P;
  const fTotal = Math.max(1e-5, fS_max + fP_max);
  const maxForce = Math.max(10, F_Mmax + Math.max(0, F_SA), res.R7.F_Mzul) * 1.15;

  const xOf = f => padL + (f / fTotal) * plotW;
  const yOf = F => padT + plotH - (Math.max(0, F) / maxForce) * plotH;

  const x0 = xOf(0), y0 = yOf(0);
  const xPeak = xOf(fS_max), yPeakMax = yOf(F_Mmax);
  const xEnd = xOf(fTotal);

  const F_Vmin = Math.max(0, F_Mmin - F_Z);
  const fS_v = F_Vmin * 1000 * delta_S, fP_v = F_Vmin * 1000 * delta_P;
  const xPeakMin = xOf(fS_v), yPeakMin = yOf(F_Vmin), xEndMin = xOf(fS_v + fP_v);

  let html = `
    <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${y0}" stroke="#475569" stroke-width="1.2"/>
    <line x1="${padL}" y1="${y0}" x2="${W - padR}" y2="${y0}" stroke="#475569" stroke-width="1.2"/>
    <text x="${padL - 5}" y="${padT + 5}" text-anchor="end" font-size="9" fill="#94a3b8" font-family="JetBrains Mono">F (kN)</text>
    <text x="${W - padR}" y="${y0 + 18}" text-anchor="end" font-size="9" fill="#94a3b8" font-family="JetBrains Mono">Displacement f (mm)</text>

    <!-- F_Mzul reference -->
    <line x1="${padL}" y1="${yOf(res.R7.F_Mzul)}" x2="${W - padR}" y2="${yOf(res.R7.F_Mzul)}" stroke="#64748b" stroke-dasharray="3,3" stroke-width="1"/>
    <text x="${W - padR}" y="${yOf(res.R7.F_Mzul) - 4}" text-anchor="end" font-size="8.5" fill="#94a3b8" font-family="JetBrains Mono">F_M,zul ${fmt(res.R7.F_Mzul, 0)} kN</text>

    <!-- Main Assembly Triangle -->
    <polygon points="${x0},${y0} ${xPeak},${yPeakMax} ${xEnd},${y0}" fill="#06b6d4" fill-opacity="0.12"/>
    <line x1="${x0}" y1="${y0}" x2="${xPeak}" y2="${yPeakMax}" stroke="#38bdf8" stroke-width="2"/>
    <line x1="${xPeak}" y1="${yPeakMax}" x2="${xEnd}" y2="${y0}" stroke="#14b8a6" stroke-width="2"/>

    <!-- Min Preload after Embedding -->
    <line x1="${x0}" y1="${y0}" x2="${xPeakMin}" y2="${yPeakMin}" stroke="#38bdf8" stroke-width="1.2" stroke-dasharray="3,2"/>
    <line x1="${xPeakMin}" y1="${yPeakMin}" x2="${xEndMin}" y2="${y0}" stroke="#14b8a6" stroke-width="1.2" stroke-dasharray="3,2"/>
  `;

  if (res.bl.FA > 0.05) {
    const F_B = F_Mmax + F_SA;
    const xOp = xOf(Math.min(fTotal, F_B * 1000 * delta_S));
    const yTop = yOf(F_B), yBot = yOf(Math.max(0, F_Mmax - F_PA));
    html += `
      <line x1="${xPeak}" y1="${yPeakMax}" x2="${xOp}" y2="${yTop}" stroke="#f43f5e" stroke-width="2"/>
      <line x1="${xOp}" y1="${yBot}" x2="${xOp}" y2="${yTop}" stroke="#f43f5e" stroke-width="2.5"/>
      <text x="${Math.min(W - padR - 4, xOp + 5)}" y="${(yTop + yBot) / 2 + 3}" font-size="9" font-weight="700" fill="#fb7185" font-family="JetBrains Mono">F_A</text>
    `;
  }

  const yKR = yOf(Math.max(0, F_KRmin));
  html += `
    <line x1="${padL}" y1="${yKR}" x2="${xPeakMin}" y2="${yKR}" stroke="${res.R56.isGapping ? '#f43f5e' : '#10b981'}" stroke-dasharray="2,2" stroke-width="1.2"/>
    <text x="${padL - 4}" y="${yKR + 3}" text-anchor="end" font-size="8.5" font-weight="600" fill="${res.R56.isGapping ? '#fb7185' : '#34d399'}" font-family="JetBrains Mono">${fmt(F_KRmin, 0)}</text>
    <text x="${padL - 4}" y="${yPeakMax + 3}" text-anchor="end" font-size="8.5" fill="#e2e8f0" font-family="JetBrains Mono">${fmt(F_Mmax, 0)}</text>
  `;

  svg.innerHTML = html;
  document.getElementById("diag-phi-badge").textContent = `Φ_n = ${fmt(res.R3.Phi_n, 3)}`;
}

// [FIX 15] Own schematic sketches of the six joint types. Cyan = upper load, amber = lower load.
function svLevels(sv, isEV, top, h) {
  const arm = h * 0.135, half = top + h / 2, bottom = top + h;
  const upper = { SV1: top, SV2: top + h * 0.17, SV3: top + h * 0.17 }[sv] ?? half - arm;
  const lower = isEV ? null : { SV3: bottom - h * 0.17 - arm, SV5: bottom - h * 0.17 - arm, SV6: half }[sv] ?? bottom - arm;
  return { arm, upper, lower };
}
function svArrow(x, y, dir, len, color) {
  const tip = y + dir * len;
  return `<line x1="${x}" y1="${y}" x2="${x}" y2="${tip - dir * 3}" stroke="${color}" stroke-width="1.6"/><polygon points="${x - 3},${tip - dir * 4.5} ${x + 3},${tip - dir * 4.5} ${x},${tip}" fill="${color}"/>`;
}
// g: cx, top, h, body (half width), head (half width), reach (arrow offset from the body edge)
function drawSV(sv, isEV, g) {
  const { cx, top, h, body, head, reach } = g;
  const { arm, upper, lower } = svLevels(sv, isEV, top, h);
  const bottom = top + h, bolt = head * 0.5, k = head * 0.6;
  const cU = "#22d3ee", cL = "#fbbf24", ln = 'stroke="#64748b" stroke-width="0.8"';
  const iface = isEV ? bottom : top + h / 2;
  const armLen = reach + 5;
  let o = `<rect x="${cx - body}" y="${top}" width="${2 * body}" height="${h}" fill="#334155" ${ln}/>`;
  if (isEV) o += `<rect x="${cx - body - armLen}" y="${bottom}" width="${2 * (body + armLen)}" height="${h * 0.6}" fill="#1e293b" ${ln}/>`;
  [-1, 1].forEach(d => {
    const x = d < 0 ? cx - body - armLen : cx + body, ax = cx + d * (body + reach);
    o += `<rect x="${x}" y="${upper}" width="${armLen}" height="${arm}" fill="#155e75" stroke="${cU}" stroke-width="0.8"/>` + svArrow(ax, upper, -1, g.arrow, cU);
    if (lower !== null) o += `<rect x="${x}" y="${lower}" width="${armLen}" height="${arm}" fill="#78350f" stroke="${cL}" stroke-width="0.8"/>` + svArrow(ax, lower + arm, 1, g.arrow, cL);
    else o += svArrow(ax, bottom + h * 0.6, 1, g.arrow, cL);
  });
  o += `<rect x="${cx - bolt}" y="${top}" width="${2 * bolt}" height="${isEV ? h * 1.42 : h}" fill="#94a3b8"/>`;
  o += `<rect x="${cx - head}" y="${top - k}" width="${2 * head}" height="${k}" fill="#cbd5e1"/>`;
  if (!isEV) o += `<rect x="${cx - head}" y="${bottom}" width="${2 * head}" height="${k}" fill="#cbd5e1"/>`;
  [-1, 1].forEach(d => {
    o += `<line x1="${cx + d * bolt}" y1="${iface}" x2="${cx + d * body}" y2="${iface}" stroke="#f8fafc" stroke-width="1" stroke-dasharray="2.5,1.5"/>`;
  });
  return o;
}

function renderLoadIntroUI(active) {
  const it = active.R3.intro, isEV = state.jointType === "EV";
  document.getElementById("readout-n").textContent = `n = ${fmt(it.n, 2)}`;
  document.getElementById("n-result").innerHTML = `
    <div class="flex justify-between"><span>Bolt #${active.bl.id}${it.sv ? ` &middot; ${it.sv}` : ""}</span><span class="text-cyan-300 font-bold">n = ${fmt(it.n, 2)}</span></div>
    ${it.sv ? `<div class="flex justify-between"><span>a_k = ${fmt(it.ak, 1)} mm, h = ${fmt(it.h, 1)} mm</span><span>a_k/h = ${fmt(it.ak / it.h, 2)}</span></div>` : ""}
    <div class="flex justify-between"><span>Slip, gapping use n low</span><span>${fmt(it.nLo, 2)}</span></div>
    <div class="flex justify-between"><span>Yield, bearing, fatigue use n high</span><span>${fmt(it.nHi, 2)}</span></div>`;

  if (state.nMode === "table") {
    document.getElementById("sv-picker").innerHTML = Object.keys(N_TABLE).map(sv => {
      const ok = svAllowed(sv, state.jointType), sel = ok && sv === it.sv;
      const cls = sel ? "border-cyan-400 bg-cyan-500/15" : ok ? "border-slate-700 bg-slate-950 hover:border-slate-500" : "border-slate-800 bg-slate-950 opacity-30 cursor-not-allowed";
      return `<button type="button" data-sv="${sv}" ${ok ? "" : "disabled"} aria-pressed="${sel}" title="${SV_INFO[sv]}" class="rounded border p-1 transition ${cls}">
        <svg viewBox="0 0 100 92" class="w-full" aria-hidden="true">${drawSV(sv, isEV, { cx: 50, top: 20, h: isEV ? 36 : 52, body: 21, head: 11, reach: 16, arrow: 11 })}</svg>
        <div class="flex justify-between text-[10px] font-mono-num"><b class="text-slate-100">${sv}</b><span class="text-cyan-300">${ok ? fmt(interpolateN(sv, it.ak / it.h, it.lA / it.h), 2) : "n/a"}</span></div>
      </button>`;
    }).join("");
  }

  const box = document.getElementById("n-detail");
  box.classList.toggle("hidden", !it.sv);
  if (!it.sv) return;
  const g = { cx: 125, top: 40, h: isEV ? 58 : 84, body: 48, head: 20, reach: 34, arrow: 14 };
  const { upper } = svLevels(it.sv, isEV, g.top, g.h);
  const xHead = g.cx + g.head, xBody = g.cx + g.body, xLoad = xBody + g.reach, bottom = g.top + g.h;
  const dim = (x1, x2, y, label) => `<line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="#e2e8f0" stroke-width="0.9"/><line x1="${x1}" y1="${y - 3}" x2="${x1}" y2="${y + 3}" stroke="#e2e8f0"/><line x1="${x2}" y1="${y - 3}" x2="${x2}" y2="${y + 3}" stroke="#e2e8f0"/><text x="${(x1 + x2) / 2}" y="${y - 4}" text-anchor="middle" font-size="9" fill="#f8fafc">${label}</text>`;
  const ext = (x, y2) => `<line x1="${x}" y1="14" x2="${x}" y2="${y2}" stroke="#94a3b8" stroke-width="0.5" stroke-dasharray="2,2"/>`;
  document.getElementById("svg-n-detail").innerHTML = drawSV(it.sv, isEV, g)
    + ext(xHead, g.top) + ext(xBody, upper) + ext(xLoad, upper - g.arrow)
    + dim(xHead, xBody, 14, "a_k") + dim(xBody, xLoad, 14, "l_A")
    + `<line x1="22" y1="${g.top}" x2="22" y2="${bottom}" stroke="#e2e8f0" stroke-width="0.9"/><line x1="19" y1="${g.top}" x2="25" y2="${g.top}" stroke="#e2e8f0"/><line x1="19" y1="${bottom}" x2="25" y2="${bottom}" stroke="#e2e8f0"/><text x="13" y="${(g.top + bottom) / 2 + 3}" text-anchor="middle" font-size="9" fill="#f8fafc">h</text>`;
  document.getElementById("n-detail-text").textContent = isEV ? SV_INFO[it.sv].replace("lower load at the bottom face", "lower load through the tapped part") : SV_INFO[it.sv];
}

function renderAll() {
  if (!lastResults) return;
  const { bolts, geom, dist, boltResults, criticalIdx } = lastResults;
  const active = boltResults[state.selectedBoltIdx] || boltResults[0];

  document.getElementById("badge-bolt-count").textContent = `${bolts.length} bolts`;
  document.getElementById("top-crit-lbl").textContent = `#${boltResults[criticalIdx].bl.id}`;
  document.getElementById("readout-lK").textContent = `l_K = ${fmt(active.geom.lK, 1)} mm`;
  document.getElementById("readout-thread-as").textContent = `As: ${fmt(active.geom.As, 1)} mm²`;
  if (state.autoFootprint) {
    document.getElementById("in-plateW").value = geom.plateW;
    document.getElementById("in-plateD").value = geom.plateD;
  }

  // Active Header
  document.getElementById("active-bolt-badge").textContent = `Bolt #${active.bl.id}`;
  document.getElementById("active-bolt-coords").textContent = `(${fmt(active.bl.x, 1)}, ${fmt(active.bl.y, 1)}) mm`;
  document.getElementById("hdr-fa").textContent = `${fmt(active.bl.FA, 2)} kN`;
  document.getElementById("hdr-fq").textContent = `${fmt(active.bl.FQ, 2)} kN`;
  document.getElementById("rsteps-bolt-tag").textContent = `Bolt #${active.bl.id}`;

  const ov = document.getElementById("active-bolt-overall");
  if (active.allPass) {
    ov.textContent = "PASS";
    ov.className = "px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-emerald-500/20 text-emerald-300 border border-emerald-500/40";
  } else {
    ov.textContent = "FAIL";
    ov.className = "px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-rose-500/20 text-rose-300 border border-rose-500/40";
  }

  // KPI Cards
  const kpis = [
    { t: "Yield S_F (R8)", v: fmt(active.R8.S_F, 2), s: `Min ≥ ${fmt(state.SFmin, 2)}`, ok: active.checks.SF, warn: active.R8.S_F < state.SFmin * 1.15 },
    { t: "Fatigue S_D (R9)", v: active.R9.S_D > 50 ? ">50" : fmt(active.R9.S_D, 2), s: `Min ≥ ${fmt(state.SDmin, 2)}`, ok: active.checks.SD, warn: active.R9.S_D < state.SDmin * 1.15 },
    { t: "Bearing S_P (R10)", v: fmt(active.R10.S_P, 2), s: `p ${fmt(active.R10.p_Mmax, 0)} MPa`, ok: active.checks.SP, warn: active.R10.S_P < state.SPmin * 1.15 },
    { t: "Slip S_G (R12)", v: active.R12.S_G > 50 ? ">50" : fmt(active.R12.S_G, 2), s: `Min ≥ ${fmt(active.R12.SGreq, 2)}`, ok: active.checks.SG, warn: active.R12.S_G < active.R12.SGreq * 1.15 },
    { t: "Preload Util (R7)", v: `${fmt(active.R7.util * 100, 1)}%`, s: `req ${fmt(active.R56.F_Mmax, 1)} / ${fmt(active.R7.F_M, 1)} kN`, ok: active.checks.util, warn: active.R7.util > 0.9 },
    { t: "Set torque (R13)", v: `${fmt(active.R13.M_A, 0)} N·m`, s: `band ${fmt(active.R13.M_A_min, 0)}–${fmt(active.R13.M_A_max, 0)}`, neutral: true }
  ];

  document.getElementById("kpi-grid").innerHTML = kpis.map(k => {
    const cls = k.neutral
      ? "bg-slate-950/70 border-slate-800 text-slate-100"
      : !k.ok
        ? "bg-rose-950/40 border-rose-500/40 text-rose-200"
        : k.warn
          ? "bg-amber-950/30 border-amber-500/40 text-amber-200"
          : "bg-emerald-950/30 border-emerald-500/40 text-emerald-200";
    const dot = k.neutral ? "bg-cyan-400" : !k.ok ? "bg-rose-500" : k.warn ? "bg-amber-400" : "bg-emerald-400";
    return `
      <div class="rounded-md border p-2 ${cls}">
        <div class="flex items-center justify-between gap-1">
          <span class="text-[10px] font-semibold uppercase tracking-tight opacity-80">${k.t}</span>
          <span class="w-1.5 h-1.5 rounded-full ${dot}"></span>
        </div>
        <div class="text-base font-mono-num font-bold my-0.5 leading-tight">${k.v}</div>
        <div class="text-[10px] font-mono-num opacity-70 truncate">${k.s}</div>
      </div>
    `;
  }).join("");

  // Warnings
  const warns = [];
  const gapBolts = boltResults.filter(r => r.R56.isGapping).map(r => `#${r.bl.id}`);
  if (gapBolts.length) warns.push(`Interface separation (gapping, F_KRmin ≤ 0) at Bolt(s) ${gapBolts.join(", ")}.`);
  const overUtil = boltResults.filter(r => !r.checks.util).map(r => `#${r.bl.id}`);
  if (overUtil.length) warns.push(`Required F_Mmax exceeds permissible assembly preload F_Mzul at Bolt(s) ${overUtil.join(", ")}. Upsize bolt or reduce α_A.`);
  if (Number.isFinite(geom.sMin) && geom.sMin < 2.5 * active.geom.d) warns.push(`Bolt spacing s_min = ${fmt(geom.sMin, 1)} mm < 2.5·d (${fmt(2.5 * active.geom.d, 1)} mm).`);
  if (state.jointType === "EV" && !active.R11.evPass) warns.push(`Tapped engagement m_eff = ${fmt(active.R11.m_eff, 1)} mm < required m_eff,min = ${fmt(active.R11.m_eff_min, 1)} mm.`);
  // [FIX 03] [FIX 11] [FIX 09] additional warnings
  if (!dist.momentOK) warns.push("The bolt pattern cannot resist part of the applied moment. Results are not valid.");
  // [FIX 15] limits of the load introduction estimate
  const introIds = key => boltResults.filter(r => r.R3.intro[key]).map(r => `#${r.bl.id}`).join(", ");
  if (state.nMode !== "manual" && active.R3.intro.mixedE) warns.push("The plates have different stiffness, so the VDI table for n does not apply. Use Manual for n.");
  if (introIds("covered")) warns.push(`The attached part overlaps the head of Bolt(s) ${introIds("covered")}. Check its size and position.`);
  if (introIds("deep")) warns.push("The load point is below mid-height of the plates. Auto cannot place it, so choose the joint type yourself.");
  if (introIds("far")) warns.push(`The load enters far from Bolt(s) ${introIds("far")} (a_k/h > 0.5). Plate bending and prying are likely there and are not calculated.`);
  const shearFail = boltResults.filter(r => !r.checks.shear).map(r => `#${r.bl.id}`);
  if (shearFail.length) warns.push(`Bolt shear safety S_A < 1.1 at Bolt(s) ${shearFail.join(", ")}.`);
  const bearFail = boltResults.filter(r => !r.checks.SP).map(r => `#${r.bl.id}`);
  if (bearFail.length) warns.push(`Bearing pressure exceeds the limit at Bolt(s) ${bearFail.join(", ")}. Use a larger bearing area, a stronger plate or a lower preload.`);

  const wBox = document.getElementById("warning-box");
  if (warns.length) {
    wBox.classList.remove("hidden");
    document.getElementById("warning-list").innerHTML = warns.map(w => `<li>${w}</li>`).join("");
  } else {
    wBox.classList.add("hidden");
  }

  // All-Bolts Table
  document.getElementById("all-bolts-tbody").innerHTML = boltResults.map((r, idx) => {
    const sel = idx === state.selectedBoltIdx ? "bg-cyan-500/15" : "hover:bg-slate-800/60";
    const crit = idx === criticalIdx ? `<span class="text-[9px] px-1 rounded bg-rose-500/30 text-rose-300 ml-1">CRIT</span>` : "";
    const stBadge = r.allPass
      ? `<span class="px-1.5 py-0.5 rounded text-[9px] font-bold bg-emerald-500/20 text-emerald-300">PASS</span>`
      : `<span class="px-1.5 py-0.5 rounded text-[9px] font-bold bg-rose-500/20 text-rose-300">FAIL</span>`;
    return `
      <tr data-bidx="${idx}" class="bolt-row ${sel} cursor-pointer transition">
        <td class="py-1.5 px-2.5 font-bold text-slate-200">#${r.bl.id}${crit}</td>
        <td class="py-1.5 px-2 text-slate-400">(${fmt(r.bl.x, 0)},${fmt(r.bl.y, 0)})</td>
        <td class="py-1.5 px-2 text-right ${r.bl.FA >= 0 ? 'text-rose-300' : 'text-blue-300'}">${fmt(r.bl.FA, 1)}</td>
        <td class="py-1.5 px-2 text-right text-amber-300">${fmt(r.bl.FQ, 1)}</td>
        <td class="py-1.5 px-2 text-right text-slate-200">${fmt(r.R56.F_Mmax, 1)}</td>
        <td class="py-1.5 px-2 text-right text-cyan-300">${fmt(r.R3.intro.n, 2)}</td>
        <td class="py-1.5 px-2 text-right ${r.checks.SF ? 'text-emerald-400' : 'text-rose-400 font-bold'}">${fmt(r.R8.S_F, 2)}</td>
        <td class="py-1.5 px-2 text-right ${r.checks.SD ? 'text-emerald-400' : 'text-rose-400 font-bold'}">${r.R9.S_D > 50 ? '>50' : fmt(r.R9.S_D, 2)}</td>
        <td class="py-1.5 px-2 text-right ${r.checks.SP ? 'text-emerald-400' : 'text-rose-400 font-bold'}">${fmt(r.R10.S_P, 2)}</td>
        <td class="py-1.5 px-2 text-right ${r.checks.SG ? 'text-emerald-400' : 'text-rose-400 font-bold'}">${r.R12.S_G > 50 ? '>50' : fmt(r.R12.S_G, 2)}</td>
        <td class="py-1.5 px-2.5 text-center">${stBadge}</td>
      </tr>
    `;
  }).join("");

  document.querySelectorAll(".bolt-row").forEach(tr => {
    tr.addEventListener("click", () => {
      state.selectedBoltIdx = Number(tr.dataset.bidx);
      renderAll();
    });
  });

  // R1-R13 Steps Grid
  const r = active;
  const steps = [
    { c: "R1–R2", t: "Tightening & Min Clamp", rows: [["α_A", fmt(r.R1.alphaA, 2)], ["F_K,erf", `${fmt(r.R2.FK_erf, 2)} kN`]] },
    { c: "R3", t: "Resiliences & Φ_n", rows: [["δ_S", `${fmtSci(r.R3.delta_S)} mm/N`], ["δ_P", `${fmtSci(r.R3.delta_P)} mm/N`], ["Φ_K / Φ_n", `${fmt(r.R3.Phi_K, 3)} / ${fmt(r.R3.Phi_n, 3)}`], ["n low / mid / high", `${fmt(r.R3.intro.nLo, 2)} / ${fmt(r.R3.intro.n, 2)} / ${fmt(r.R3.intro.nHi, 2)}`], ["n source", r.R3.intro.sv ? `${r.R3.intro.sv}, a_k/h ${fmt(r.R3.intro.ak / r.R3.intro.h, 2)}` : "Manual"]] },
    { c: "R4", t: "Embedding & Thermal", rows: [["f_Z / F_Z", `${fmt(r.R4.fz_um, 1)} µm / ${fmt(r.R4.F_Z, 2)} kN`], ["ΔF_V,th", `${fmt(r.R4.dF_Vth, 2)} kN`]] },
    { c: "R5–R6", t: "Preload Window", rows: [["F_M,min", `${fmt(r.R56.F_Mmin, 2)} kN`], ["F_M,max", `${fmt(r.R56.F_Mmax, 2)} kN`], ["F_KR,min", `${fmt(r.R56.F_KRmin, 2)} kN`]] },
    { c: "R7–R8", t: "Assembly & Yield", rows: [["F_M = F_M,zul", `${fmt(r.R7.F_Mzul, 2)} kN`], ["σ_red,B", `${fmt(r.R8.sigma_redB, 1)} MPa`], ["S_F", fmt(r.R8.S_F, 2)]] },
    { c: "R9–R10", t: "Fatigue & Bearing", rows: [["σ_a / σ_ASV", `${fmt(r.R9.sigma_a, 1)} / ${fmt(r.R9.sigma_ASV, 1)} MPa`], ["p_M,max", `${fmt(r.R10.p_Mmax, 1)} MPa`], ["S_D / S_P", `${r.R9.S_D > 50 ? '>50' : fmt(r.R9.S_D, 2)} / ${fmt(r.R10.S_P, 2)}`]] },
    { c: "R11–R12", t: "Engagement & Slip", rows: [["m_eff / min", state.jointType === "EV" ? `${fmt(r.R11.m_eff, 1)} / ${fmt(r.R11.m_eff_min, 1)} mm` : "N/A (SV)"], ["m_ges,min (+2P)", state.jointType === "EV" ? `${fmt(r.R11.m_ges_min, 1)} mm` : "N/A (SV)"], ["S_G", r.R12.S_G > 50 ? ">50" : fmt(r.R12.S_G, 2)], ["S_A shear", `${r.R12.S_A > 50 ? ">50" : fmt(r.R12.S_A, 2)} (${r.R12.threadInShear ? "thread" : "shank"})`]] },
    { c: "R13", t: "Assembly Torque", rows: [["D_Km", `${fmt(r.R13.D_Km, 2)} mm`], ["M_A set (mid-scatter)", `${fmt(r.R13.M_A, 1)} N·m`], ["Scatter band", `${fmt(r.R13.M_A_min, 0)}–${fmt(r.R13.M_A_max, 0)} N·m`], ["F_M min / mid / max", `${fmt(r.R7.F_M / r.R1.alphaA, 1)} / ${fmt(r.R13.F_Mnom, 1)} / ${fmt(r.R7.F_M, 1)} kN`]] }
  ];
  document.getElementById("r-steps-grid").innerHTML = steps.map(s => `
    <div class="bg-slate-950/70 border border-slate-800 rounded p-2.5">
      <div class="flex items-center gap-1.5 mb-1.5 pb-1 border-b border-slate-800">
        <span class="px-1.5 py-0.5 rounded bg-slate-800 text-cyan-400 font-mono-num text-[10px] font-bold">${s.c}</span>
        <span class="font-bold text-slate-200 text-[11px]">${s.t}</span>
      </div>
      <div class="space-y-1 font-mono-num text-[10px]">
        ${s.rows.map(([k, v]) => `<div class="flex justify-between gap-2"><span class="text-slate-400 font-sans">${k}</span><span class="text-slate-100 font-semibold">${v}</span></div>`).join("")}
      </div>
    </div>
  `).join("");

  renderLoadIntroUI(active);
  renderJointDiagramSVG(active);
  rebuild3DScene();
}

function runCalculation() {
  const bolts = generateBolts(state);
  const geom = computePatternGeometry(bolts, state);
  const dist = distributeLoads(bolts, geom, state);
  const boltResults = dist.boltLoads.map(bl => calculateVDI2230ForBolt(bl, { ...geom, momentOK: dist.momentOK }, state)); // [FIX 03]

  let criticalIdx = 0, minGov = Infinity;
  boltResults.forEach((r, i) => {
    if (r.govRatio < minGov) { minGov = r.govRatio; criticalIdx = i; }
  });
  if (state.selectedBoltIdx >= boltResults.length) state.selectedBoltIdx = criticalIdx;

  lastResults = { bolts, geom, dist, boltResults, criticalIdx };
  renderAll();
}

/**
 * ============================================================================
 * 7. UI BINDINGS, DYNAMIC LAYERS & INITIALIZATION
 * ============================================================================
 */
function renderLayersUI() {
  const c = document.getElementById("layers-container");
  c.innerHTML = state.layers.map((l, i) => `
    <div class="p-2 rounded border border-slate-800 bg-slate-950/70 space-y-1.5">
      <div class="flex items-center justify-between">
        <span class="text-[10px] font-bold uppercase text-slate-300 flex items-center gap-1.5">
          <span class="w-2.5 h-2.5 rounded-sm border border-slate-600" style="background:${l.color}"></span>
          Plate ${i + 1}
        </span>
        ${state.layers.length > 1 ? `<button type="button" data-rmlayer="${i}" class="btn-rm-layer text-[10px] text-rose-400 hover:underline">Remove</button>` : ""}
      </div>
      <div class="grid grid-cols-2 gap-1.5">
        <div><label class="cae-label">Thick h (mm)</label><input type="number" min="1" step="1" value="${l.h}" data-lidx="${i}" data-lkey="h" class="inp-layer cae-input"></div>
        <div>
          <label class="cae-label">Material</label>
          <select data-lidx="${i}" class="sel-layer-mat cae-select">
            ${Object.entries(MATERIALS).map(([k, m]) => `<option value="${k}" ${l.mat === k ? "selected" : ""}>${m.name}</option>`).join("")}
          </select>
        </div>
      </div>
      ${l.mat === "Custom" ? `
        <div class="grid grid-cols-3 gap-1.5 pt-1">
          <div><label class="cae-label">E (MPa)</label><input type="number" value="${l.E}" data-lidx="${i}" data-lkey="E" class="inp-layer cae-input"></div>
          <div><label class="cae-label">p_G (MPa)</label><input type="number" value="${l.pG}" data-lidx="${i}" data-lkey="pG" class="inp-layer cae-input"></div>
          <div><label class="cae-label">&alpha; (1e-6)</label><input type="number" step="0.5" value="${(l.alpha * 1e6).toFixed(1)}" data-lidx="${i}" data-lkey="alpha" class="inp-layer cae-input"></div>
        </div>
      ` : ""}
    </div>
  `).join("");

  c.querySelectorAll(".inp-layer").forEach(el => {
    el.addEventListener("input", () => {
      const idx = Number(el.dataset.lidx), key = el.dataset.lkey;
      state.layers[idx][key] = key === "alpha" ? (Number(el.value) || 12) * 1e-6 : (Number(el.value) || 1);
      runCalculation();
    });
  });
  c.querySelectorAll(".sel-layer-mat").forEach(el => {
    el.addEventListener("change", () => {
      const idx = Number(el.dataset.lidx), m = MATERIALS[el.value];
      state.layers[idx].mat = el.value;
      if (el.value !== "Custom") Object.assign(state.layers[idx], { E: m.E, pG: m.pG, alpha: m.alpha, Rm: m.Rm, color: m.color });
      renderLayersUI();
      runCalculation();
    });
  });
  c.querySelectorAll(".btn-rm-layer").forEach(el => {
    el.addEventListener("click", () => {
      state.layers.splice(Number(el.dataset.rmlayer), 1);
      renderLayersUI();
      runCalculation();
    });
  });
}

function renderCustomBoltsUI() {
  const tb = document.getElementById("custom-bolt-tbody");
  tb.innerHTML = state.customBolts.map((b, i) => `
    <tr>
      <td class="py-1 px-2 text-slate-500">#${i + 1}</td>
      <td class="py-1 px-1"><input type="number" step="5" value="${b.x}" data-cidx="${i}" data-cax="x" class="inp-cbolt cae-input py-0.5"></td>
      <td class="py-1 px-1"><input type="number" step="5" value="${b.y}" data-cidx="${i}" data-cax="y" class="inp-cbolt cae-input py-0.5"></td>
      <td class="py-1 px-2 text-right"><button type="button" data-rmcb="${i}" class="btn-rm-cb text-rose-400 hover:underline text-[10px]">Del</button></td>
    </tr>
  `).join("");
  tb.querySelectorAll(".inp-cbolt").forEach(el => {
    el.addEventListener("input", () => {
      state.customBolts[Number(el.dataset.cidx)][el.dataset.cax] = Number(el.value) || 0;
      runCalculation();
    });
  });
  tb.querySelectorAll(".btn-rm-cb").forEach(el => {
    el.addEventListener("click", () => {
      if (state.customBolts.length > 1) {
        state.customBolts.splice(Number(el.dataset.rmcb), 1);
        renderCustomBoltsUI();
        runCalculation();
      }
    });
  });
}

function syncInputsFromState() {
  const ids = [
    "nx","ny","px","py","ncirc","pcd","startAngle","plateW","plateD",
    "Fx","Fy","Fz","Mx","My","Mz","xL","yL","zL","distModel","dynCycle","nMode","attW","attD","ak","lA","nSpread","nLow","nHigh",
    "boltSize","propClass","jointType","ls","meff","evMat",
    "alphaPreset","alphaA","muG","muK","muT","Rz","dT","FKseal","SFmin","SDmin","SPmin","SGmin"
  ];
  ids.forEach(k => {
    const el = document.getElementById(`in-${k}`);
    if (el) el.value = state[k];
  });
  document.getElementById("in-autoFootprint").checked = state.autoFootprint;
  document.getElementById("in-plateW").disabled = state.autoFootprint;
  document.getElementById("in-plateD").disabled = state.autoFootprint;
  document.getElementById("in-useWasher").checked = state.useWasher;
  document.getElementById("in-xray").value = state.plateOpacity;
  document.getElementById("chk-vectors").checked = state.showVectors;
  document.getElementById("chk-badges").checked = state.showBadges;

  ["rect", "circle", "custom"].forEach(m => {
    document.getElementById(`panel-pattern-${m}`).classList.toggle("hidden", state.patternMode !== m);
    const btn = document.querySelector(`.pattern-mode-btn[data-pattern="${m}"]`);
    if (btn) {
      btn.className = state.patternMode === m
        ? "pattern-mode-btn py-1.5 text-[11px] font-semibold rounded border bg-cyan-500/20 border-cyan-500 text-cyan-300"
        : "pattern-mode-btn py-1.5 text-[11px] font-semibold rounded border bg-slate-900 border-slate-700 text-slate-400 hover:text-slate-200";
    }
  });
  ["auto", "table", "manual"].forEach(m => {
    document.getElementById(`panel-n-${m}`).classList.toggle("hidden", state.nMode !== m);
  });
  document.getElementById("panel-n-shared").classList.toggle("hidden", state.nMode === "manual");
  document.getElementById("panel-ev-options").classList.toggle("hidden", state.jointType !== "EV");

  renderLayersUI();
  renderCustomBoltsUI();
}

function initApp() {
  document.getElementById("in-boltSize").innerHTML = Object.entries(ISO_THREADS)
    .map(([k, v]) => `<option value="${k}">${k} (p=${v.p} mm)</option>`).join("");
  document.getElementById("in-evMat").innerHTML = Object.entries(MATERIALS)
    .filter(([k]) => k !== "Custom")
    .map(([k, m]) => `<option value="${k}">${m.name}</option>`).join("");

  // Pattern mode buttons
  document.querySelectorAll(".pattern-mode-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      state.patternMode = btn.dataset.pattern;
      syncInputsFromState();
      runCalculation();
    });
  });

  // Numeric inputs
  const numKeys = [
    "nx","ny","px","py","ncirc","pcd","startAngle","plateW","plateD",
    "Fx","Fy","Fz","Mx","My","Mz","xL","yL","zL","attW","attD","ak","lA","nSpread","nLow","nHigh","ls","meff",
    "alphaA","muG","muK","muT","Rz","dT","FKseal","SFmin","SDmin","SPmin","SGmin"
  ];
  numKeys.forEach(k => {
    const el = document.getElementById(`in-${k}`);
    if (el) el.addEventListener("input", () => { state[k] = Number(el.value); runCalculation(); });
  });

  // Select inputs
  ["distModel","dynCycle","nMode","boltSize","propClass","jointType","evMat","alphaPreset"].forEach(k => {
    const el = document.getElementById(`in-${k}`);
    if (el) el.addEventListener("change", () => {
      // [FIX 15] start table / manual from what the selected bolt uses now
      if (k === "nMode" && lastResults) {
        const cur = (lastResults.boltResults[state.selectedBoltIdx] || lastResults.boltResults[0]).R3.intro;
        if (el.value === "table" && cur.mode === "auto") {
          state.svType = cur.sv; state.ak = Math.round(cur.ak * 10) / 10; state.lA = 0;
        } else if (el.value === "manual") {
          state.nLow = Math.round(cur.nLo * 100) / 100; state.nHigh = Math.round(cur.nHi * 100) / 100;
        }
      }
      state[k] = el.value;
      if (k === "jointType" && !svAllowed(state.svType, el.value)) {
        state.svType = "SV1";
        showToast("Tapped joints use SV1, SV2 or SV4. Switched to SV1.", "info");
      }
      if (k === "boltSize") state.meff = Math.round(ISO_THREADS[el.value].d * 1.5);
      if (k === "alphaPreset" && el.value !== "custom") state.alphaA = Number(el.value);
      syncInputsFromState();
      runCalculation();
    });
  });

  document.getElementById("sv-picker").addEventListener("click", e => {
    const btn = e.target.closest("[data-sv]");
    if (!btn || btn.disabled) return;
    state.svType = btn.dataset.sv;
    runCalculation();
  });

  document.getElementById("in-autoFootprint").addEventListener("change", e => {
    state.autoFootprint = e.target.checked;
    syncInputsFromState();
    runCalculation();
  });
  document.getElementById("in-useWasher").addEventListener("change", e => {
    state.useWasher = e.target.checked;
    runCalculation();
  });
  document.getElementById("btn-add-layer").addEventListener("click", () => {
    state.layers.push({ h: 15, mat: "S355J2", E: 210000, pG: 760, alpha: 11.5e-6, Rm: 510, color: "#475569" }); // [FIX 08] pG
    renderLayersUI();
    runCalculation();
  });
  document.getElementById("btn-add-bolt").addEventListener("click", () => {
    state.customBolts.push({ x: 0, y: 0 });
    renderCustomBoltsUI();
    runCalculation();
  });

  // 3D Viewport Controls
  document.querySelectorAll(".view-mode-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      state.viewMode = btn.dataset.view;
      document.querySelectorAll(".view-mode-btn").forEach(b => {
        b.className = b.dataset.view === state.viewMode
          ? "view-mode-btn px-3 py-1 text-xs font-semibold rounded bg-cyan-600 text-slate-950 transition"
          : "view-mode-btn px-3 py-1 text-xs font-semibold rounded text-slate-400 hover:text-slate-100 transition";
      });
      rebuild3DScene();
      setCameraPreset("iso");
    });
  });

  document.querySelectorAll(".cam-btn").forEach(btn => {
    btn.addEventListener("click", () => setCameraPreset(btn.dataset.cam));
  });

  document.getElementById("btn-toggle-heatmap").addEventListener("click", e => {
    state.displayMode = state.displayMode === "heatmap" ? "metallic" : "heatmap";
    e.target.textContent = state.displayMode === "heatmap" ? "Mode: Heatmap" : "Mode: CAD Metallic";
    rebuild3DScene();
  });

  document.getElementById("in-xray").addEventListener("input", e => {
    state.plateOpacity = Number(e.target.value);
    rebuild3DScene();
  });
  document.getElementById("chk-vectors").addEventListener("change", e => {
    state.showVectors = e.target.checked;
    rebuild3DScene();
  });
  document.getElementById("chk-badges").addEventListener("change", e => {
    state.showBadges = e.target.checked;
  });

  // Header Utilities
  document.getElementById("btn-jump-critical-top").addEventListener("click", () => {
    if (lastResults) {
      state.selectedBoltIdx = lastResults.criticalIdx;
      renderAll();
      showToast(`Selected Critical Bolt #${lastResults.boltResults[lastResults.criticalIdx].bl.id}`, "info");
    }
  });
  document.getElementById("btn-reset-example").addEventListener("click", () => {
    state = getDefaultState();
    syncInputsFromState();
    runCalculation();
    setCameraPreset("iso");
    showToast("Reset to default 4x2 M16 10.9 bracket.", "info");
  });
  document.getElementById("btn-save-json").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `vdi2230_${state.boltSize}_${state.patternMode}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("Saved JSON configuration.", "success");
  });
  document.getElementById("input-load-json").addEventListener("change", e => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = ev => {
      try {
        state = { ...getDefaultState(), ...JSON.parse(ev.target.result) };
        // [FIX 08] old saves carry the old p_G values: refresh every library material
        state.layers.forEach(l => {
          const m = MATERIALS[l.mat];
          if (m && l.mat !== "Custom") Object.assign(l, { E: m.E, pG: m.pG, alpha: m.alpha, Rm: m.Rm, color: m.color });
        });
        syncInputsFromState();
        runCalculation();
        setCameraPreset("iso");
        showToast("Loaded JSON configuration.", "success");
      } catch {
        showToast("Invalid JSON file.", "error");
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  });
  document.getElementById("btn-print").addEventListener("click", () => {
    if (renderer) {
      renderer.render(scene, camera);
      document.getElementById("print-3d-snapshot").src = renderer.domElement.toDataURL("image/png");
    }
    window.print();
  });
  document.getElementById("btn-toggle-rsteps").addEventListener("click", () => {
    const body = document.getElementById("r-steps-body");
    const isHidden = body.classList.toggle("hidden");
    document.getElementById("rsteps-chevron").innerHTML = isHidden ? "Show &blacktriangledown;" : "Hide &blacktriangle;";
  });

  initThree();
  syncInputsFromState();
  runCalculation();
  setCameraPreset("iso");
}

window.addEventListener("load", initApp);
