
    import * as THREE from 'three';
    import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

    // =========================================================================
    // 1. APPLICATION STATE
    // =========================================================================
    const state = {
      mode: 'both',      // 'push' | 'pull' | 'both'
      activeTab: 'basic',
      // Geometry (mm)
      D: 100,
      d: 56,
      S: 800,
      t: 10,
      // Hydraulics
      P1: 180,           // bar
      P2: 5,             // bar
      Q: 40,             // L/min
      etam: 95,          // %
      etav: 98,          // %
      regen: false,
      // Bulk Modulus & Dynamics
      Koil: 1600,        // MPa
      alpha0: 1.0,       // %
      n: 1.4,
      Ebarrel: 210,      // GPa
      nu: 0.3,
      syncPop: true,
      Pop: 180,          // bar
      Khose: 1000,       // MPa
      Lhose: 3.0,        // m
      dhose: 16,         // mm
      Vdead: 0.25,       // L
      mass: 1500,        // kg
      // Mechanical & Buckling
      mount: 'pin-pin',
      Kfactor: 1.0,
      Ldead: 250,        // mm
      lenBasis: 'full',
      syRod: 650,        // MPa
      syCyl: 355,        // MPa
      E: 210,            // GPa (Rod Young's Modulus)
      SFtarget: 3.5,
      syncLoad: true,
      Fax: 131.6,        // kN
      // Viewport / Interactive
      strokePct: 50,
      cutaway: true,
      bucklingMode: false,
      playing: false,
      playDir: 1,
      calc: {}
    };

    const $ = (id) => document.getElementById(id);

    // =========================================================================
    // 2. MODIFIED CELL HIGHLIGHTING SYSTEM
    // =========================================================================
    const trackedInputs = Array.from(document.querySelectorAll('[data-default]'));

    function isInputModified(el) {
      const def = el.dataset.default;
      if (el.type === 'checkbox') {
        return String(el.checked) !== def;
      }
      if (el.type === 'number' || el.type === 'range') {
        const v = parseFloat(el.value);
        const d = parseFloat(def);
        if (isNaN(v) || isNaN(d)) return el.value !== def;
        return Math.abs(v - d) > 1e-6;
      }
      return el.value !== def;
    }

    function updateModifiedHighlights() {
      let modCount = 0;
      trackedInputs.forEach(el => {
        // Ignore disabled synced fields from counting as user-modified
        const mod = !el.disabled && isInputModified(el);
        const label = el.closest('label');
        if (el.type === 'checkbox') {
          if (label) {
            label.classList.toggle('is-modified-wrap', mod);
            label.classList.toggle('label-modified', mod);
          }
        } else {
          el.classList.toggle('is-modified', mod);
          if (label) label.classList.toggle('label-modified', mod);
        }
        if (mod) modCount++;
      });

      const badge = $('mod-count-badge');
      badge.textContent = `${modCount} modified`;
      if (modCount > 0) {
        badge.className = 'font-mono px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-500/50 text-amber-300 text-[10px] font-semibold';
      } else {
        badge.className = 'font-mono px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300 text-[10px] font-semibold';
      }
    }

    function lockBaseline() {
      trackedInputs.forEach(el => {
        el.dataset.default = el.type === 'checkbox' ? String(el.checked) : el.value;
      });
      updateModifiedHighlights();
      if (state.activeTab === 'report') buildReport();
    }

    function resetAllInputs() {
      trackedInputs.forEach(el => {
        if (el.type === 'checkbox') {
          el.checked = el.dataset.default === 'true';
        } else {
          el.value = el.dataset.default;
        }
      });
      // Sync state from DOM values
      state.D = parseFloat($('in-D').value);
      state.d = parseFloat($('in-d').value);
      state.S = parseFloat($('in-S').value);
      state.t = parseFloat($('in-t').value);
      state.P1 = parseFloat($('in-P1').value);
      state.P2 = parseFloat($('in-P2').value);
      state.Q = parseFloat($('in-Q').value);
      state.etam = parseFloat($('in-etam').value);
      state.etav = parseFloat($('in-etav').value);
      state.regen = $('in-regen').checked;
      state.Koil = parseFloat($('in-Koil').value);
      state.n = parseFloat($('in-n').value);
      state.Ebarrel = parseFloat($('in-Ebarrel').value);
      state.nu = parseFloat($('in-nu').value);
      state.alpha0 = parseFloat($('in-alpha0').value);
      state.syncPop = $('in-syncPop').checked;
      $('in-Pop').disabled = state.syncPop;
      state.Pop = parseFloat($('in-Pop').value);
      state.Khose = parseFloat($('in-Khose').value);
      state.Lhose = parseFloat($('in-Lhose').value);
      state.dhose = parseFloat($('in-dhose').value);
      state.Vdead = parseFloat($('in-Vdead').value);
      state.mass = parseFloat($('in-mass').value);
      state.mount = $('in-mount').value;
      state.Kfactor = parseFloat($('in-Kfactor').value);
      state.Ldead = parseFloat($('in-Ldead').value);
      state.lenBasis = $('in-lenBasis').value;
      state.syRod = parseFloat($('in-syRod').value);
      state.syCyl = parseFloat($('in-syCyl').value);
      state.E = parseFloat($('in-E').value);
      state.SFtarget = parseFloat($('in-SFtarget').value);
      state.syncLoad = $('in-syncLoad').checked;
      $('in-Fax').disabled = state.syncLoad;
      state.Fax = parseFloat($('in-Fax').value);
      state.strokePct = parseFloat($('in-stroke-pos').value);

      computeEngineering();
      rebuildCylinder();
      updateModifiedHighlights();
    }

    $('btn-lock-baseline').addEventListener('click', lockBaseline);
    $('btn-reset-all').addEventListener('click', resetAllInputs);

    // =========================================================================
    // 3. OPERATING MODE & TAB NAVIGATION
    // =========================================================================
    function switchTab(target) {
      if (target === 'mech' && state.mode === 'pull') target = 'basic';
      state.activeTab = target;

      document.querySelectorAll('.tab-btn').forEach(b => {
        b.classList.remove('bg-cyan-500/15', 'text-cyan-300', 'border-cyan-500/40', 'bg-emerald-500/20', 'text-emerald-300', 'border-emerald-500/40');
        b.classList.add('text-slate-400', 'border-transparent');
        if (b.dataset.tab === target) {
          if (target === 'report') {
            b.classList.add('bg-emerald-500/20', 'text-emerald-300', 'border-emerald-500/40');
          } else {
            b.classList.add('bg-cyan-500/15', 'text-cyan-300', 'border-cyan-500/40');
          }
          b.classList.remove('text-slate-400', 'border-transparent');
        }
      });

      document.querySelectorAll('.tab-pane').forEach(p => p.classList.add('hidden'));
      $(`tab-${target}`).classList.remove('hidden');

      if (target === 'report') {
        capture3DSnapshot();
        buildReport();
        $('cad-workspace').classList.add('hidden');
        $('report-workspace').classList.remove('hidden');
      } else {
        $('report-workspace').classList.add('hidden');
        $('cad-workspace').classList.remove('hidden');
        handleResize();
      }
    }

    document.querySelectorAll('.tab-btn').forEach(btn => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    function setOperatingMode(mode) {
      state.mode = mode;

      // Update Segmented Control UI
      document.querySelectorAll('.mode-btn').forEach(b => {
        const active = b.dataset.mode === mode;
        b.classList.toggle('bg-cyan-500/20', active);
        b.classList.toggle('text-cyan-300', active);
        b.classList.toggle('border', active);
        b.classList.toggle('border-cyan-500/40', active);
        b.classList.toggle('text-slate-400', !active);
      });

      const isPull = mode === 'pull';
      const isPush = mode === 'push';

      // Mode hint & HUD badge
      $('mode-hint').textContent = isPush ? 'Compression Only' : isPull ? 'Tension Only (No Buckling)' : 'Compression + Tension';
      $('hud-mode-badge').textContent = isPush ? 'PUSH' : isPull ? 'PULL' : 'BOTH';

      // Hide/Show Buckling Tab & 3D Buckling Toggle
      $('tab-btn-mech').classList.toggle('hidden', isPull);
      $('btn-buckling').classList.toggle('hidden', isPull);
      $('wrap-regen').classList.toggle('hidden', isPull);
      $('pull-tensile-card').classList.toggle('hidden', !isPull);
      $('rep-sidebar-mech-note').textContent = isPull
        ? 'Rod Axial Tensile Stress & Lamé Barrel Stress'
        : 'Euler/Johnson Buckling & Lamé Barrel Stress';

      if (isPull) {
        if (state.activeTab === 'mech') switchTab('basic');
        if (state.bucklingMode) {
          state.bucklingMode = false;
          $('btn-buckling').innerHTML = `<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M4 12c4-6 12-6 16 0"/></svg> Buckling: OFF`;
          $('btn-buckling').classList.remove('text-amber-300');
          $('btn-buckling').classList.add('text-slate-300');
        }
        state.regen = false;
        $('in-regen').checked = false;
      }

      // Highlight/Mute Extend vs Retract cards in Tab 1
      $('card-extend').classList.toggle('opacity-45', isPull);
      $('card-retract').classList.toggle('opacity-45', isPush);
      $('badge-ext-role').textContent = isPull ? 'RETURN' : 'PRIMARY';
      $('badge-ret-role').textContent = isPush ? 'RETURN' : 'PRIMARY';

      computeEngineering();
      updateForceArrows();
      updateModifiedHighlights();
    }

    document.querySelectorAll('.mode-btn').forEach(btn => {
      btn.addEventListener('click', () => setOperatingMode(btn.dataset.mode));
    });

    // =========================================================================
    // 4. ENGINEERING CALCULATION ENGINE
    // =========================================================================
    function computeEngineering() {
      const banner = $('validation-banner');
      const vMsg = $('validation-msg');

      let D = Math.max(10, state.D);
      let d = Math.max(5, state.d);
      let S = Math.max(20, state.S);
      let t = Math.max(1.5, state.t);

      if (d >= D) {
        banner.classList.remove('hidden');
        vMsg.textContent = `Rod diameter d (${d} mm) must be smaller than Bore D (${D} mm). Clamped for calculation.`;
        d = Math.max(5, D - 2);
      } else {
        banner.classList.add('hidden');
      }

      const Do = D + 2 * t;
      const A1 = (Math.PI / 4) * D * D;       // mm²
      const Ar = (Math.PI / 4) * d * d;       // mm²
      const A2 = A1 - Ar;                     // mm²
      const phi = A1 / A2;

      const etam = Math.min(1, Math.max(0.1, state.etam / 100));
      const etav = Math.min(1, Math.max(0.1, state.etav / 100));
      const P1 = Math.max(0, state.P1);
      const P2 = Math.max(0, state.P2);
      const Q = Math.max(0, state.Q);

      // Forces (kN)
      const Fext = Math.max(0, ((P1 * A1 - P2 * A2) / 10000) * etam);
      const Fret = Math.max(0, ((P1 * A2 - P2 * A1) / 10000) * etam);
      const Fregen = Math.max(0, ((P1 * Ar) / 10000) * etam);

      // Speeds (mm/s)
      const Qeff_mm3s = (Q * etav * 1e6) / 60;
      const vext = Qeff_mm3s / A1;
      const vret = Qeff_mm3s / A2;
      const vregen = Qeff_mm3s / Ar;

      const text = vext > 1e-6 ? S / vext : 0;
      const tret = vret > 1e-6 ? S / vret : 0;
      const tregen = vregen > 1e-6 ? S / vregen : 0;
      const tcyc = text + tret;

      // Volumes (L) & Power (kW)
      const Vcap = (A1 * S) / 1e6;
      const Vann = (A2 * S) / 1e6;
      const Phyd = (P1 * Q) / 600;

      // --- TAB 2: BULK MODULUS & DYNAMICS ---
      const Pop = state.syncPop ? Math.max(1, P1) : Math.max(1, state.Pop);
      const Koil = Math.max(100, state.Koil);
      const alpha0 = Math.max(0, Math.min(0.5, state.alpha0 / 100));
      const n = Math.max(1.0, Math.min(1.4, state.n));
      const Khose = Math.max(50, state.Khose);
      const Lhose_mm = Math.max(0, state.Lhose) * 1000;
      const dhose = Math.max(2, state.dhose);
      const Vdead_mm3 = Math.max(0.001, state.Vdead) * 1e6;
      const mass = Math.max(1, state.mass);

      const E_barrel_MPa = Math.max(50, state.Ebarrel) * 1000;
      const nu = Math.max(0.05, Math.min(0.49, state.nu));
      const Kcyl = E_barrel_MPa / (((Do * Do + D * D) / (Do * Do - D * D)) + nu);

      const x_mm = (state.strokePct / 100) * S;
      const Vhose_mm3 = (Math.PI / 4) * dhose * dhose * Lhose_mm;

      function calcKeffAt(P_bar, x_pos) {
        const Pabs = (P_bar / 10) + 0.101325; // MPa
        const ratio = Math.pow(0.101325 / Pabs, 1 / n);
        const alphaP = (alpha0 * ratio) / (1 - alpha0 + alpha0 * ratio);
        const compOil = (1 - alphaP) / Koil;
        const compAir = alphaP / (n * Pabs);
        const compOilAir = compOil + compAir;
        const KoilAir = 1 / compOilAir;

        const Vcyl1 = A1 * x_pos + Vdead_mm3;
        const Vtot1 = Vcyl1 + Vhose_mm3;
        const Vtot2 = A2 * (S - x_pos) + Vdead_mm3 + Vhose_mm3;

        const compCyl = (Vcyl1 / Vtot1) / Kcyl;
        const compHose = (Vhose_mm3 / Vtot1) / Khose;
        const compTot = compOilAir + compCyl + compHose;
        const Keff = 1 / compTot;

        const kh = Keff * ((A1 * A1) / Vtot1 + (A2 * A2) / Vtot2);
        const fn = (1 / (2 * Math.PI)) * Math.sqrt((kh * 1000) / mass);

        return { Pabs, alphaP, Keff, KoilAir, compOil, compAir, compHose, compCyl, compTot, kh, fn, Vcyl1, Vtot1, Vtot2 };
      }

      const dyn = calcKeffAt(Pop, x_mm);

      let minFn = Infinity, minFnPct = 50;
      for (let i = 0; i <= 50; i++) {
        const pct = (i / 50) * 100;
        const res = calcKeffAt(Pop, (pct / 100) * S);
        if (res.fn < minFn) { minFn = res.fn; minFnPct = pct; }
      }

      // --- TAB 3: MECHANICAL & BUCKLING ---
      const E_rod_MPa = Math.max(50, state.E) * 1000;
      const I = (Math.PI * Math.pow(d, 4)) / 64; // mm⁴
      const rg = d / 4;                         // mm
      const Lcalc = state.lenBasis === 'full' ? (S + Math.max(0, state.Ldead)) : S;
      const Le = Math.max(10, state.Kfactor * Lcalc);
      const lambda = Le / rg;
      const syRod = Math.max(100, state.syRod);
      const syCyl = Math.max(100, state.syCyl);
      const lambdac = Math.sqrt((2 * Math.PI * Math.PI * E_rod_MPa) / syRod);

      const Feuler_N = (Math.PI * Math.PI * E_rod_MPa * I) / (Le * Le);
      const Feuler_kN = Feuler_N / 1000;

      let regime = 'Euler Elastic';
      let Fcr_N = Feuler_N;
      if (lambda < lambdac) {
        regime = 'Johnson Inelastic';
        Fcr_N = Ar * syRod * (1 - (syRod * lambda * lambda) / (4 * Math.PI * Math.PI * E_rod_MPa));
      }
      const Fcr_kN = Fcr_N / 1000;

      const Fax = state.syncLoad ? Math.max(0.01, Fext) : Math.max(0.01, state.Fax);
      const SFbuck = Fcr_kN / Fax;
      const Fallow = Fcr_kN / Math.max(1, state.SFtarget);

      const srod = (Fax * 1000) / Ar; // MPa (compression)
      const SFrod = syRod / Math.max(0.01, srod);

      // Pull-only tensile stress on rod
      const srodTensile = (Math.max(0.01, Fret) * 1000) / Ar;
      const SFrodTensile = syRod / Math.max(0.01, srodTensile);

      // Barrel Lamé stresses at P1
      const p_MPa = P1 / 10;
      const Do2 = Do * Do;
      const D2 = D * D;
      const shoop = p_MPa * ((Do2 + D2) / (Do2 - D2));
      const saxial = p_MPa * (D2 / (Do2 - D2));
      const srad = -p_MPa;
      const svm = Math.sqrt(0.5 * (Math.pow(shoop - saxial, 2) + Math.pow(saxial - srad, 2) + Math.pow(srad - shoop, 2)));
      const SFbarrel = svm > 0.01 ? syCyl / svm : 99.9;

      state.calc = {
        D, d, S, t, Do, A1, Ar, A2, phi,
        Fext, Fret, Fregen, vext, vret, vregen, text, tret, tregen, tcyc, Vcap, Vann, Phyd,
        Pop, Kcyl, Vhose_mm3, dyn, minFn, minFnPct, calcKeffAt,
        I, rg, Lcalc, Le, lambda, lambdac, Feuler_kN, Fcr_kN, regime, Fax, SFbuck, Fallow,
        srod, SFrod, srodTensile, SFrodTensile, shoop, saxial, srad, svm, SFbarrel
      };

      updateUI();
      if (state.activeTab === 'report') buildReport();
    }

    // =========================================================================
    // 5. UI & SVG CHARTS UPDATER
    // =========================================================================
    function updateUI() {
      const c = state.calc;
      const isPull = state.mode === 'pull';

      // Header & 3D HUD
      $('header-geom-badge').textContent = `Ø${c.D}/${c.d} × ${c.S} mm`;
      $('hud-dims').textContent = `Ø${c.D} / Ø${c.d} × ${c.S} mm`;
      $('hud-f-lbl').textContent = isPull ? 'F_ret' : 'F_ext';
      $('hud-fext').textContent = `${(isPull ? c.Fret : c.Fext).toFixed(1)} kN`;
      $('hud-keff').textContent = `${Math.round(c.dyn.Keff)} MPa`;
      $('hud-sf-lbl').textContent = isPull ? 'Rod SF' : 'Buck SF';
      const hudSFVal = isPull ? c.SFrodTensile : c.SFbuck;
      $('hud-sf').textContent = hudSFVal > 99 ? '>99' : hudSFVal.toFixed(2);
      $('hud-sf').className = hudSFVal >= (isPull ? 2.0 : state.SFtarget)
        ? 'text-emerald-400 font-semibold'
        : hudSFVal >= 1.5 ? 'text-amber-400 font-semibold' : 'text-red-400 font-semibold';

      // Tab 1 Readouts
      $('out-Fext').innerHTML = `${c.Fext.toFixed(1)} <span class="text-xs font-normal text-slate-400">kN</span>`;
      $('out-vext').textContent = `${c.vext.toFixed(1)} mm/s`;
      $('out-vext-ms').textContent = `${(c.vext / 1000).toFixed(3)} m/s`;
      $('out-text').textContent = `t: ${c.text.toFixed(2)} s`;

      $('out-Fret').innerHTML = `${c.Fret.toFixed(1)} <span class="text-xs font-normal text-slate-400">kN</span>`;
      $('out-vret').textContent = `${c.vret.toFixed(1)} mm/s`;
      $('out-vret-ms').textContent = `${(c.vret / 1000).toFixed(3)} m/s`;
      $('out-tret').textContent = `t: ${c.tret.toFixed(2)} s`;

      // Pull-only tensile card
      $('out-pull-st').textContent = `${c.srodTensile.toFixed(1)} MPa`;
      $('out-pull-sfrod').textContent = c.SFrodTensile > 99 ? '>99' : c.SFrodTensile.toFixed(2);
      $('out-pull-sfbar').textContent = c.SFbarrel > 99 ? '>99' : c.SFbarrel.toFixed(2);
      const pullOk = c.SFrodTensile >= 2.0 && c.SFbarrel >= 2.0;
      $('badge-pull-sf').textContent = pullOk ? 'PASS' : 'CHECK';
      $('badge-pull-sf').className = pullOk
        ? 'text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300'
        : 'text-[9px] font-bold px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300';

      $('regen-card').classList.toggle('hidden', !state.regen || isPull);
      $('out-Fregen').textContent = `${c.Fregen.toFixed(1)} kN`;
      $('out-vregen').textContent = `${c.vregen.toFixed(1)} mm/s`;
      $('out-tregen').textContent = `${c.tregen.toFixed(2)} s`;

      $('out-A1').textContent = `${(c.A1 / 100).toFixed(2)} cm²`;
      $('out-Ar').textContent = `${(c.Ar / 100).toFixed(2)} cm²`;
      $('out-A2').textContent = `${(c.A2 / 100).toFixed(2)} cm²`;
      $('out-phi').textContent = c.phi.toFixed(3);
      $('out-Vcap').textContent = `${c.Vcap.toFixed(2)} L`;
      $('out-Vann').textContent = `${c.Vann.toFixed(2)} L`;
      $('out-tcyc').textContent = `${c.tcyc.toFixed(2)} s`;
      $('out-Phyd').textContent = `${c.Phyd.toFixed(2)} kW`;

      if (state.syncPop) $('in-Pop').value = c.Pop;
      if (state.syncLoad) $('in-Fax').value = c.Fext.toFixed(1);

      // Tab 2 Readouts
      $('lbl-alpha0').textContent = `${state.alpha0.toFixed(1)} %`;
      $('out-Keff').innerHTML = `${Math.round(c.dyn.Keff)} <span class="text-xs font-normal text-slate-400">MPa</span>`;
      $('out-Koilair').textContent = `${Math.round(c.dyn.KoilAir)} MPa`;
      $('out-Kcyl').textContent = `${Math.round(c.Kcyl)} MPa`;
      $('out-fn').innerHTML = `${c.dyn.fn.toFixed(1)} <span class="text-xs font-normal text-slate-400">Hz</span>`;
      $('out-kh').textContent = `${(c.dyn.kh / 1000).toFixed(1)} kN/mm`;
      $('out-fn-min').textContent = `${c.minFn.toFixed(1)} Hz @ ${Math.round(c.minFnPct)}%`;
      $('out-stroke-ref').textContent = `at x = ${Math.round(state.strokePct)}%`;

      const pOil = (c.dyn.compOil / c.dyn.compTot) * 100;
      const pAir = (c.dyn.compAir / c.dyn.compTot) * 100;
      const pHose = (c.dyn.compHose / c.dyn.compTot) * 100;
      const pCyl = (c.dyn.compCyl / c.dyn.compTot) * 100;

      $('bar-oil').style.width = `${pOil}%`;
      $('bar-air').style.width = `${pAir}%`;
      $('bar-hose').style.width = `${pHose}%`;
      $('bar-cyl').style.width = `${pCyl}%`;

      $('pct-oil').textContent = `Oil ${Math.round(pOil)}%`;
      $('pct-air').textContent = `Air ${Math.round(pAir)}%`;
      $('pct-hose').textContent = `Hose ${Math.round(pHose)}%`;
      $('pct-cyl').textContent = `Cyl ${Math.round(pCyl)}%`;

      renderKeffChart();

      // Tab 3 Readouts
      $('out-regime-badge').textContent = c.regime;
      $('out-SFbuck').textContent = c.SFbuck > 99 ? '>99' : c.SFbuck.toFixed(2);
      $('out-Fcr').textContent = `${c.Fcr_kN.toFixed(1)} kN`;
      $('out-Fallow').textContent = `${c.Fallow.toFixed(1)} kN`;
      $('out-Le').textContent = `${Math.round(c.Le)} mm`;
      $('out-lambda').textContent = c.lambda.toFixed(1);
      $('out-lambdac').textContent = c.lambdac.toFixed(1);
      $('out-Feuler').textContent = `${c.Feuler_kN.toFixed(1)} kN`;
      $('out-srod').textContent = `${c.srod.toFixed(1)} MPa`;
      $('out-SFrod').textContent = c.SFrod > 99 ? '>99' : c.SFrod.toFixed(2);

      $('out-SFbarrel').textContent = c.SFbarrel > 99 ? '>99' : c.SFbarrel.toFixed(2);
      $('out-svm').textContent = `${c.svm.toFixed(1)} MPa`;
      $('out-shoop').textContent = `${c.shoop.toFixed(1)} MPa`;

      const setStatus = (cardId, valId, badgeId, sf, target) => {
        const card = $(cardId), val = $(valId), badge = $(badgeId);
        if (sf >= target) {
          card.className = 'bg-[#0b0f17] border border-emerald-500/40 rounded-lg p-2.5';
          val.className = 'font-mono text-xl font-bold text-emerald-400 mt-0.5';
          badge.className = 'text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300';
          badge.textContent = 'PASS';
        } else if (sf >= 1.5) {
          card.className = 'bg-[#0b0f17] border border-amber-500/50 rounded-lg p-2.5';
          val.className = 'font-mono text-xl font-bold text-amber-400 mt-0.5';
          badge.className = 'text-[9px] font-bold px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300';
          badge.textContent = 'WARN';
        } else {
          card.className = 'bg-[#0b0f17] border border-red-500/60 rounded-lg p-2.5';
          val.className = 'font-mono text-xl font-bold text-red-400 mt-0.5';
          badge.className = 'text-[9px] font-bold px-1.5 py-0.5 rounded bg-red-500/20 text-red-300';
          badge.textContent = 'FAIL';
        }
      };

      setStatus('card-buckling-sf', 'out-SFbuck', 'badge-buck', c.SFbuck, state.SFtarget);
      setStatus('card-barrel-sf', 'out-SFbarrel', 'badge-barrel', c.SFbarrel, 2.0);

      renderBucklingChart();
    }

    function renderKeffChart() {
      const svg = $('chart-keff');
      const c = state.calc;
      const W = 380, H = 140, padL = 42, padR = 12, padT = 12, padB = 22;
      const cw = W - padL - padR, ch = H - padT - padB;
      const x_mm = (state.strokePct / 100) * c.S;

      const pts = [];
      let maxK = Math.max(state.Koil, 1600);
      for (let p = 5; p <= 350; p += 10) {
        const k = c.calcKeffAt(p, x_mm).Keff;
        pts.push({ p, k });
        if (k > maxK) maxK = k;
      }
      maxK = Math.ceil(maxK / 200) * 200;

      const mapX = (p) => padL + ((p - 5) / 345) * cw;
      const mapY = (k) => padT + ch - (k / maxK) * ch;
      const poly = pts.map(pt => `${mapX(pt.p).toFixed(1)},${mapY(pt.k).toFixed(1)}`).join(' ');
      const curP = Math.max(5, Math.min(350, c.Pop));
      const curX = mapX(curP), curY = mapY(c.dyn.Keff);

      svg.innerHTML = `
        <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${H - padB}" stroke="#334155" stroke-width="1"/>
        <line x1="${padL}" y1="${H - padB}" x2="${W - padR}" y2="${H - padB}" stroke="#334155" stroke-width="1"/>
        <line x1="${padL}" y1="${mapY(maxK/2)}" x2="${W - padR}" y2="${mapY(maxK/2)}" stroke="#1e293b" stroke-dasharray="3,3"/>
        <polyline fill="none" stroke="#06b6d4" stroke-width="2" points="${poly}"/>
        <line x1="${curX}" y1="${padT}" x2="${curX}" y2="${H - padB}" stroke="#06b6d4" stroke-width="1" stroke-dasharray="2,2" opacity="0.6"/>
        <circle cx="${curX}" cy="${curY}" r="4" fill="#22d3ee" stroke="#0b0f17" stroke-width="1.5"/>
        <text x="${padL - 5}" y="${padT + 4}" fill="#94a3b8" font-size="9" font-family="JetBrains Mono" text-anchor="end">${maxK}</text>
        <text x="${padL - 5}" y="${mapY(maxK/2) + 3}" fill="#94a3b8" font-size="9" font-family="JetBrains Mono" text-anchor="end">${maxK/2}</text>
        <text x="${padL - 5}" y="${H - padB}" fill="#94a3b8" font-size="9" font-family="JetBrains Mono" text-anchor="end">0</text>
        <text x="${padL}" y="${H - 6}" fill="#94a3b8" font-size="9" font-family="JetBrains Mono">5 bar</text>
        <text x="${W - padR}" y="${H - 6}" fill="#94a3b8" font-size="9" font-family="JetBrains Mono" text-anchor="end">350 bar</text>
      `;
    }

    function renderBucklingChart() {
      const svg = $('chart-buckling');
      const c = state.calc;
      const W = 380, H = 145, padL = 42, padR = 14, padT = 12, padB = 22;
      const cw = W - padL - padR, ch = H - padT - padB;

      const maxLam = Math.max(200, Math.ceil(c.lambda / 50) * 50 + 30);
      const sy = state.syRod, E = state.E * 1000;
      const maxS = Math.ceil((sy * 1.1) / 100) * 100;

      const mapX = (l) => padL + (l / maxLam) * cw;
      const mapY = (s) => padT + ch - (Math.min(maxS, s) / maxS) * ch;

      let pts = [];
      for (let l = 0; l <= maxLam; l += 4) {
        const scr = l < c.lambdac
          ? sy * (1 - (sy * l * l) / (4 * Math.PI * Math.PI * E))
          : (Math.PI * Math.PI * E) / (l * l);
        pts.push(`${mapX(l).toFixed(1)},${mapY(scr).toFixed(1)}`);
      }

      const opX = mapX(Math.min(maxLam, c.lambda));
      const opY = mapY(c.srod);
      const crY = mapY((c.Fcr_kN * 1000) / c.Ar);
      const lcX = mapX(Math.min(maxLam, c.lambdac));

      svg.innerHTML = `
        <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${H - padB}" stroke="#334155" stroke-width="1"/>
        <line x1="${padL}" y1="${H - padB}" x2="${W - padR}" y2="${H - padB}" stroke="#334155" stroke-width="1"/>
        <line x1="${lcX}" y1="${padT}" x2="${lcX}" y2="${H - padB}" stroke="#475569" stroke-dasharray="3,3"/>
        <polyline fill="none" stroke="#10b981" stroke-width="2" points="${pts.join(' ')}"/>
        <line x1="${opX}" y1="${crY}" x2="${opX}" y2="${opY}" stroke="#f59e0b" stroke-width="1.2" stroke-dasharray="2,2"/>
        <circle cx="${opX}" cy="${crY}" r="3.5" fill="#10b981" stroke="#0b0f17" stroke-width="1.2"/>
        <circle cx="${opX}" cy="${opY}" r="4.5" fill="#f59e0b" stroke="#0b0f17" stroke-width="1.5"/>
        <text x="${padL - 5}" y="${padT + 4}" fill="#94a3b8" font-size="9" font-family="JetBrains Mono" text-anchor="end">${maxS}</text>
        <text x="${padL - 5}" y="${H - padB}" fill="#94a3b8" font-size="9" font-family="JetBrains Mono" text-anchor="end">0</text>
        <text x="${lcX + 3}" y="${padT + 9}" fill="#64748b" font-size="8" font-family="JetBrains Mono">Cc=${Math.round(c.lambdac)}</text>
        <text x="${padL}" y="${H - 6}" fill="#94a3b8" font-size="9" font-family="JetBrains Mono">λ=0</text>
        <text x="${W - padR}" y="${H - 6}" fill="#94a3b8" font-size="9" font-family="JetBrains Mono" text-anchor="end">λ=${maxLam}</text>
      `;
    }

    // =========================================================================
    // 6. PRINT-READY ENGINEERING REPORT GENERATOR (WITH FULL FORMULAS)
    // =========================================================================
    const frac = (num, den) => `<span class="math-frac"><span>${num}</span><span>${den}</span></span>`;
    const rowCalc = (name, formula, sub, result) => `
      <tr class="print-avoid-break">
        <td class="py-1.5 px-2 font-medium text-slate-800">${name}</td>
        <td class="py-1.5 px-2 font-mono text-[10.5px] text-slate-700">${formula}</td>
        <td class="py-1.5 px-2 font-mono text-[10px] text-slate-600">${sub}</td>
        <td class="py-1.5 px-2 font-mono font-bold text-right text-slate-900">${result}</td>
      </tr>`;

    function buildReport() {
      const c = state.calc;
      const isPull = state.mode === 'pull';
      const isPush = state.mode === 'push';

      // Header metadata
      $('rep-date').textContent = new Date().toISOString().slice(0, 10);
      $('rep-geom-summary').textContent = `Ø${c.D} / Ø${c.d} × ${c.S} mm (t = ${c.t} mm)`;
      $('rep-duty-badge').textContent = isPush
        ? 'Duty: Push (Extend Only)'
        : isPull ? 'Duty: Pull (Retract Only)' : 'Duty: Both Directions';

      // Executive KPIs
      const kpis = [];
      if (!isPull) kpis.push({ lbl: 'Extend Force (F_ext)', val: `${c.Fext.toFixed(1)} kN`, sub: `v = ${c.vext.toFixed(1)} mm/s`, ok: true });
      if (!isPush) kpis.push({ lbl: 'Retract Force (F_ret)', val: `${c.Fret.toFixed(1)} kN`, sub: `v = ${c.vret.toFixed(1)} mm/s`, ok: true });
      kpis.push({ lbl: 'System Bulk Mod (K_eff)', val: `${Math.round(c.dyn.Keff)} MPa`, sub: `f_n = ${c.dyn.fn.toFixed(1)} Hz`, ok: true });
      if (isPull) {
        kpis.push({ lbl: 'Rod Tensile Yield SF', val: c.SFrodTensile > 99 ? '>99' : c.SFrodTensile.toFixed(2), sub: `σ_t = ${c.srodTensile.toFixed(1)} MPa`, ok: c.SFrodTensile >= 2.0 });
      } else {
        kpis.push({ lbl: `Buckling SF (Target ${state.SFtarget})`, val: c.SFbuck > 99 ? '>99' : c.SFbuck.toFixed(2), sub: `F_cr = ${c.Fcr_kN.toFixed(1)} kN`, ok: c.SFbuck >= state.SFtarget });
      }
      if (kpis.length < 4) {
        kpis.push({ lbl: 'Barrel Yield SF (Lamé)', val: c.SFbarrel > 99 ? '>99' : c.SFbarrel.toFixed(2), sub: `σ_vm = ${c.svm.toFixed(1)} MPa`, ok: c.SFbarrel >= 2.0 });
      }

      $('rep-kpi-grid').innerHTML = kpis.map(k => `
        <div class="bg-white border ${k.ok ? 'border-slate-200' : 'border-red-300 bg-red-50/40'} rounded p-2">
          <div class="text-[9.5px] uppercase tracking-wider text-slate-500 font-semibold">${k.lbl}</div>
          <div class="flex items-baseline justify-between mt-0.5">
            <span class="font-mono text-sm font-bold ${k.ok ? 'text-slate-900' : 'text-red-700'}">${k.val}</span>
            <span class="text-[9px] font-bold px-1.5 py-0.5 rounded ${k.ok ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'}">${k.ok ? 'PASS' : 'FAIL'}</span>
          </div>
          <div class="text-[10px] font-mono text-slate-500 mt-0.5">${k.sub}</div>
        </div>
      `).join('');

      // Section 1: Input Parameters Table with Modified vs Default tags
      const inputDefs = [
        { id: 'in-D', name: 'Cylinder Bore Diameter', sym: 'D', val: c.D, unit: 'mm' },
        { id: 'in-d', name: 'Piston Rod Diameter', sym: 'd', val: c.d, unit: 'mm' },
        { id: 'in-S', name: 'Stroke Length', sym: 'S', val: c.S, unit: 'mm' },
        { id: 'in-t', name: 'Barrel Wall Thickness', sym: 't', val: c.t, unit: 'mm' },
        { id: 'in-P1', name: 'Supply Pressure', sym: 'P₁', val: state.P1, unit: 'bar' },
        { id: 'in-P2', name: 'Backpressure', sym: 'P₂', val: state.P2, unit: 'bar' },
        { id: 'in-Q', name: 'Hydraulic Flow Rate', sym: 'Q', val: state.Q, unit: 'L/min' },
        { id: 'in-etam', name: 'Mechanical Efficiency', sym: 'η_m', val: state.etam, unit: '%' },
        { id: 'in-etav', name: 'Volumetric Efficiency', sym: 'η_v', val: state.etav, unit: '%' },
        { id: 'in-Koil', name: 'Oil Bulk Modulus', sym: 'K_oil', val: state.Koil, unit: 'MPa' },
        { id: 'in-alpha0', name: 'Entrained Air (1 atm)', sym: 'α₀', val: state.alpha0, unit: '%' },
        { id: 'in-Khose', name: 'Hose Bulk Modulus', sym: 'K_hose', val: state.Khose, unit: 'MPa' },
        { id: 'in-Lhose', name: 'Hose Length / ID', sym: 'L_h / d_h', val: `${state.Lhose} m / Ø${state.dhose}`, unit: 'mm' },
        { id: 'in-mass', name: 'Moving Load Mass', sym: 'm', val: state.mass, unit: 'kg' },
        { id: 'in-syRod', name: 'Rod Yield Strength', sym: 'S_y,rod', val: state.syRod, unit: 'MPa' },
        { id: 'in-syCyl', name: 'Barrel Yield Strength', sym: 'S_y,cyl', val: state.syCyl, unit: 'MPa' },
      ];
      if (!isPull) {
        inputDefs.push({ id: 'in-Kfactor', name: 'Buckling End Factor', sym: 'K', val: state.Kfactor, unit: '-' });
        inputDefs.push({ id: 'in-Ldead', name: 'Dead / Clevis Length', sym: 'L_dead', val: state.Ldead, unit: 'mm' });
      }

      $('rep-inputs-body').innerHTML = inputDefs.map(item => {
        const el = $(item.id);
        const mod = el ? isInputModified(el) : false;
        const badge = mod
          ? `<span class="inline-block px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-100 text-amber-800 border border-amber-300">Modified</span>`
          : `<span class="inline-block px-1.5 py-0.5 rounded text-[9px] font-medium bg-slate-100 text-slate-500">Default</span>`;
        return `
          <tr class="${mod ? 'bg-amber-50/50' : ''}">
            <td class="py-1 px-2 text-slate-800">${item.name}</td>
            <td class="py-1 px-2 text-center font-mono text-slate-600">${item.sym}</td>
            <td class="py-1 px-2 text-right font-mono font-semibold text-slate-900">${item.val}</td>
            <td class="py-1 px-2 text-slate-600 font-mono">${item.unit}</td>
            <td class="py-1 px-2 text-center">${badge}</td>
          </tr>`;
      }).join('');

      // Section 2: Hydraulic Performance Calculations
      let hydRows = '';
      hydRows += rowCalc('Cap Area (A₁)', `A₁ = ${frac('π · D²', '4')}`, `${frac(`π · ${c.D}²`, '4')}`, `${(c.A1 / 100).toFixed(2)} cm²`);
      hydRows += rowCalc('Rod Area (A_r)', `A_r = ${frac('π · d²', '4')}`, `${frac(`π · ${c.d}²`, '4')}`, `${(c.Ar / 100).toFixed(2)} cm²`);
      hydRows += rowCalc('Annulus Area (A₂)', `A₂ = A₁ − A_r`, `${(c.A1 / 100).toFixed(2)} − ${(c.Ar / 100).toFixed(2)}`, `${(c.A2 / 100).toFixed(2)} cm²`);
      hydRows += rowCalc('Area Ratio (φ)', `φ = ${frac('A₁', 'A₂')}`, `${frac((c.A1 / 100).toFixed(2), (c.A2 / 100).toFixed(2))}`, `${c.phi.toFixed(3)}`);

      if (!isPull) {
        hydRows += rowCalc('Extend Force (F_ext)', `F_ext = ${frac('(P₁A₁ − P₂A₂)·η_m', '10⁴')}`, `${frac(`(${state.P1}·${c.A1.toFixed(0)} − ${state.P2}·${c.A2.toFixed(0)})·${(state.etam/100).toFixed(2)}`, '10⁴')}`, `${c.Fext.toFixed(1)} kN`);
        hydRows += rowCalc('Extend Speed (v_ext)', `v_ext = ${frac('Q · η_v · 10⁶', '60 · A₁')}`, `${frac(`${state.Q} · ${(state.etav/100).toFixed(2)} · 10⁶`, `60 · ${c.A1.toFixed(0)}`)}`, `${c.vext.toFixed(1)} mm/s`);
        hydRows += rowCalc('Extend Time (t_ext)', `t_ext = ${frac('S', 'v_ext')}`, `${frac(c.S, c.vext.toFixed(1))}`, `${c.text.toFixed(2)} s`);
        hydRows += rowCalc('Cap Swept Vol (V_cap)', `V_cap = ${frac('A₁ · S', '10⁶')}`, `${frac(`${c.A1.toFixed(0)} · ${c.S}`, '10⁶')}`, `${c.Vcap.toFixed(2)} L`);
      }
      if (!isPush) {
        hydRows += rowCalc('Retract Force (F_ret)', `F_ret = ${frac('(P₁A₂ − P₂A₁)·η_m', '10⁴')}`, `${frac(`(${state.P1}·${c.A2.toFixed(0)} − ${state.P2}·${c.A1.toFixed(0)})·${(state.etam/100).toFixed(2)}`, '10⁴')}`, `${c.Fret.toFixed(1)} kN`);
        hydRows += rowCalc('Retract Speed (v_ret)', `v_ret = ${frac('Q · η_v · 10⁶', '60 · A₂')}`, `${frac(`${state.Q} · ${(state.etav/100).toFixed(2)} · 10⁶`, `60 · ${c.A2.toFixed(0)}`)}`, `${c.vret.toFixed(1)} mm/s`);
        hydRows += rowCalc('Retract Time (t_ret)', `t_ret = ${frac('S', 'v_ret')}`, `${frac(c.S, c.vret.toFixed(1))}`, `${c.tret.toFixed(2)} s`);
        hydRows += rowCalc('Annulus Vol (V_ann)', `V_ann = ${frac('A₂ · S', '10⁶')}`, `${frac(`${c.A2.toFixed(0)} · ${c.S}`, '10⁶')}`, `${c.Vann.toFixed(2)} L`);
      }
      if (state.regen && !isPull) {
        hydRows += rowCalc('Regen Extend Force', `F_reg = ${frac('P₁ · A_r · η_m', '10⁴')}`, `${frac(`${state.P1} · ${c.Ar.toFixed(0)} · ${(state.etam/100).toFixed(2)}`, '10⁴')}`, `${c.Fregen.toFixed(1)} kN`);
        hydRows += rowCalc('Regen Extend Speed', `v_reg = ${frac('Q · η_v · 10⁶', '60 · A_r')}`, `${frac(`${state.Q} · ${(state.etav/100).toFixed(2)} · 10⁶`, `60 · ${c.Ar.toFixed(0)}`)}`, `${c.vregen.toFixed(1)} mm/s`);
      }
      hydRows += rowCalc('Hydraulic Input Power', `P_hyd = ${frac('P₁ · Q', '600')}`, `${frac(`${state.P1} · ${state.Q}`, '600')}`, `${c.Phyd.toFixed(2)} kW`);
      $('rep-hyd-body').innerHTML = hydRows;

      // Section 3: Bulk Modulus & Dynamics
      const d = c.dyn;
      let bulkRows = '';
      bulkRows += rowCalc('Compressed Air (α_P)', `α_P = ${frac('α₀(P₀/P_abs)^(1/n)', '1−α₀+α₀(P₀/P_abs)^(1/n)')}`, `P_abs = ${d.Pabs.toFixed(2)} MPa, α₀ = ${state.alpha0}%, n = ${state.n}`, `${(d.alphaP * 100).toFixed(4)} %`);
      bulkRows += rowCalc('Oil+Air Modulus (K_fl)', `K_fl = [${frac('1−α_P', 'K_oil')} + ${frac('α_P', 'n·P_abs')}]⁻¹`, `[${frac((1-d.alphaP).toFixed(4), state.Koil)} + ${frac(d.alphaP.toFixed(5), `${state.n}·${d.Pabs.toFixed(2)}`)}]⁻¹`, `${Math.round(d.KoilAir)} MPa`);
      bulkRows += rowCalc('Barrel Modulus (K_cyl)', `K_cyl = ${frac('E_b', '(D_o²+D²)/(D_o²−D²) + ν')}`, `${frac(state.Ebarrel*1000, `(${c.Do}²+${c.D}²)/(${c.Do}²−${c.D}²) + ${state.nu}`)}`, `${Math.round(c.Kcyl)} MPa`);
      bulkRows += rowCalc('System Effective K_eff', `K_eff = [${frac('1', 'K_fl')} + ${frac('V_cyl/V_t', 'K_cyl')} + ${frac('V_h/V_t', 'K_hose')}]⁻¹`, `at x=${Math.round(state.strokePct)}%, V_h=${(c.Vhose_mm3/1e6).toFixed(2)} L`, `${Math.round(d.Keff)} MPa`);
      bulkRows += rowCalc('Hydraulic Stiffness (k_h)', `k_h = K_eff(${frac('A₁²', 'V_t1')} + ${frac('A₂²', 'V_t2')})`, `${Math.round(d.Keff)}·(${frac((c.A1*c.A1/1e6).toFixed(1)+'e6', (d.Vtot1/1e6).toFixed(2)+'e6')} + ${frac((c.A2*c.A2/1e6).toFixed(1)+'e6', (d.Vtot2/1e6).toFixed(2)+'e6')})`, `${(d.kh / 1000).toFixed(1)} kN/mm`);
      bulkRows += rowCalc('Natural Frequency (f_n)', `f_n = ${frac('1', '2π')}√(${frac('k_h · 1000', 'm')})`, `${frac('1', '2π')}√(${frac((d.kh*1000).toFixed(0), state.mass)})`, `${d.fn.toFixed(1)} Hz`);
      $('rep-bulk-body').innerHTML = bulkRows;

      // Section 4: Mechanical Integrity (Adapts to Push/Both vs Pull Only)
      let mechRows = '';
      if (isPull) {
        $('rep-mech-title').textContent = '4. Mechanical Integrity — Rod Tension & Barrel Lamé Stress (Pull Only)';
        mechRows += rowCalc('Rod Axial Tensile Stress', `σ_t = ${frac('F_ret · 1000', 'A_r')}`, `${frac(`${c.Fret.toFixed(1)} · 1000`, c.Ar.toFixed(0))}`, `${c.srodTensile.toFixed(1)} MPa`);
        mechRows += rowCalc('Rod Tensile Yield SF', `SF_rod = ${frac('S_y,rod', 'σ_t')}`, `${frac(state.syRod, c.srodTensile.toFixed(1))}`, `${c.SFrodTensile > 99 ? '>99' : c.SFrodTensile.toFixed(2)}`);
      } else {
        $('rep-mech-title').textContent = '4. Mechanical Integrity — Buckling & Barrel Lamé Stress';
        mechRows += rowCalc('Rod Moment of Inertia (I)', `I = ${frac('π · d⁴', '64')}`, `${frac(`π · ${c.d}⁴`, '64')}`, `${(c.I / 1e4).toFixed(2)} cm⁴`);
        mechRows += rowCalc('Radius of Gyration (r)', `r = ${frac('d', '4')}`, `${frac(c.d, '4')}`, `${c.rg.toFixed(2)} mm`);
        mechRows += rowCalc('Effective Length (L_e)', `L_e = K · L`, `${state.Kfactor} · ${c.Lcalc.toFixed(0)}`, `${Math.round(c.Le)} mm`);
        mechRows += rowCalc('Slenderness Ratio (λ)', `λ = ${frac('L_e', 'r')}`, `${frac(Math.round(c.Le), c.rg.toFixed(2))}`, `${c.lambda.toFixed(1)}`);
        mechRows += rowCalc('Transition Slenderness (C_c)', `C_c = √(${frac('2π²E', 'S_y')})`, `√(${frac(`2π²·${state.E*1000}`, state.syRod)})`, `${c.lambdac.toFixed(1)}`);
        if (c.lambda < c.lambdac) {
          mechRows += rowCalc('Critical Load (Johnson)', `F_cr = A_r S_y[1 − ${frac('S_y λ²', '4π²E')}]`, `${c.Ar.toFixed(0)}·${state.syRod}·[1 − ${frac(`${state.syRod}·${c.lambda.toFixed(1)}²`, `4π²·${state.E*1000}`)}]`, `${c.Fcr_kN.toFixed(1)} kN`);
        } else {
          mechRows += rowCalc('Critical Load (Euler)', `F_cr = ${frac('π² E I', 'L_e²')}`, `${frac(`π² · ${state.E*1000} · ${(c.I).toFixed(0)}`, `${Math.round(c.Le)}²`)}`, `${c.Fcr_kN.toFixed(1)} kN`);
        }
        mechRows += rowCalc('Buckling Safety Factor', `SF_b = ${frac('F_cr', 'F_ax')}`, `${frac(c.Fcr_kN.toFixed(1), c.Fax.toFixed(1))}`, `${c.SFbuck > 99 ? '>99' : c.SFbuck.toFixed(2)} (${c.SFbuck >= state.SFtarget ? 'PASS' : 'FAIL'})`);
      }

      // Barrel Lamé stresses (always shown)
      mechRows += rowCalc('Barrel Hoop Stress (σ_h)', `σ_h = p · ${frac('D_o² + D²', 'D_o² − D²')}`, `${(state.P1/10).toFixed(1)} · ${frac(`${c.Do}² + ${c.D}²`, `${c.Do}² − ${c.D}²`)}`, `${c.shoop.toFixed(1)} MPa`);
      mechRows += rowCalc('Barrel von Mises (σ_vm)', `σ_vm = √[½((σ_h−σ_a)²+(σ_a−σ_r)²+(σ_r−σ_h)²)]`, `σ_h=${c.shoop.toFixed(1)}, σ_a=${c.saxial.toFixed(1)}, σ_r=${c.srad.toFixed(1)}`, `${c.svm.toFixed(1)} MPa`);
      mechRows += rowCalc('Barrel Yield SF', `SF_cyl = ${frac('S_y,cyl', 'σ_vm')}`, `${frac(state.syCyl, c.svm.toFixed(1))}`, `${c.SFbarrel > 99 ? '>99' : c.SFbarrel.toFixed(2)} (${c.SFbarrel >= 2.0 ? 'PASS' : 'CHECK'})`);

      $('rep-mech-body').innerHTML = mechRows;
    }

    function triggerPrintPDF() {
      capture3DSnapshot();
      buildReport();
      switchTab('report');
      setTimeout(() => window.print(), 180);
    }

    $('btn-header-print').addEventListener('click', triggerPrintPDF);
    $('btn-sidebar-print').addEventListener('click', triggerPrintPDF);
    $('btn-top-print').addEventListener('click', triggerPrintPDF);
    $('btn-back-3d').addEventListener('click', () => switchTab('basic'));
    $('btn-top-back-3d').addEventListener('click', () => switchTab('basic'));
    $('btn-refresh-snap').addEventListener('click', () => { capture3DSnapshot(); });

    // =========================================================================
    // 7. THREE.JS 3D PARAMETRIC HYDRAULIC CYLINDER VIEWPORT
    // =========================================================================
    const container = $('viewport-3d');
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b0f17);
    scene.fog = new THREE.FogExp2(0x0b0f17, 0.015);

    const camera = new THREE.PerspectiveCamera(42, container.clientWidth / container.clientHeight, 0.1, 200);
    camera.position.set(10, 6.5, 13);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true // Required for crisp PNG snapshot in PDF report
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    container.appendChild(renderer.domElement);

    function capture3DSnapshot() {
      renderer.render(scene, camera);
      const dataUrl = renderer.domElement.toDataURL('image/png');
      $('rep-snapshot').src = dataUrl;
    }

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    controls.target.set(3, 0, 0);

    // Studio Lighting
    scene.add(new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.9));
    const keyLight = new THREE.DirectionalLight(0xffffff, 2.0);
    keyLight.position.set(12, 18, 12);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 1.1);
    rimLight.position.set(-10, 6, -12);
    scene.add(rimLight);

    const gridHelper = new THREE.GridHelper(40, 40, 0x2a364d, 0x161f30);
    gridHelper.position.y = -2.2;
    scene.add(gridHelper);

    // Materials
    const matBarrel = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.65, roughness: 0.35, side: THREE.DoubleSide });
    const matCap = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.7, roughness: 0.3 });
    const matGland = new THREE.MeshStandardMaterial({ color: 0x64748b, metalness: 0.75, roughness: 0.28, side: THREE.DoubleSide });
    const matPiston = new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.8, roughness: 0.25 });
    const matSeal = new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.1, roughness: 0.85 });
    const matChrome = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.95, roughness: 0.12 });
    const matFluidCap = new THREE.MeshPhysicalMaterial({ color: 0x0284c7, transparent: true, opacity: 0.52, roughness: 0.1, metalness: 0.05, depthWrite: false });
    const matFluidAnn = new THREE.MeshPhysicalMaterial({ color: 0x1d4ed8, transparent: true, opacity: 0.38, roughness: 0.1, metalness: 0.05, depthWrite: false });

    const cylGroup = new THREE.Group();
    scene.add(cylGroup);

    // 3D Force Direction Arrows Group (attached near rod eye)
    const arrowGroup = new THREE.Group();
    scene.add(arrowGroup);
    const pushArrow = new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 0), 1.6, 0x10b981, 0.45, 0.28);
    const pullArrow = new THREE.ArrowHelper(new THREE.Vector3(-1, 0, 0), new THREE.Vector3(1.6, 0, 0), 1.6, 0x06b6d4, 0.45, 0.28);
    arrowGroup.add(pushArrow);
    arrowGroup.add(pullArrow);

    function updateForceArrows() {
      if (state.mode === 'push') {
        pushArrow.visible = true;
        pullArrow.visible = false;
        pushArrow.position.set(0.35, 0, 0);
      } else if (state.mode === 'pull') {
        pushArrow.visible = false;
        pullArrow.visible = true;
        pullArrow.position.set(2.0, 0, 0);
      } else {
        pushArrow.visible = true;
        pullArrow.visible = true;
        pushArrow.position.set(0.35, 0.22, 0);
        pullArrow.position.set(2.0, -0.22, 0);
      }
    }

    let pistonAssembly = null, fluidCapMesh = null, fluidAnnMesh = null;
    let rodMesh = null, rodEndMount = null, bubblePoints = null, bubbleMeta = [], geomParams = {};

    function pressureToColor(pBar) {
      const t = Math.min(1, Math.max(0, pBar / 300));
      const col = new THREE.Color();
      if (t < 0.4) col.lerpColors(new THREE.Color(0x1d4ed8), new THREE.Color(0x06b6d4), t / 0.4);
      else if (t < 0.75) col.lerpColors(new THREE.Color(0x06b6d4), new THREE.Color(0xf59e0b), (t - 0.4) / 0.35);
      else col.lerpColors(new THREE.Color(0xf59e0b), new THREE.Color(0xef4444), (t - 0.75) / 0.25);
      return col;
    }

    function rebuildCylinder() {
      while (cylGroup.children.length > 0) cylGroup.remove(cylGroup.children[0]);

      const scale = 1 / 100;
      const c = state.calc;
      const R_in = (c.D / 2) * scale;
      const R_out = (c.Do / 2) * scale;
      const R_rod = (c.d / 2) * scale;
      const L_stroke = c.S * scale;
      const L_piston = Math.max(0.35, R_in * 0.85);
      const L_gland = Math.max(0.35, R_in * 0.7);
      const L_cap = Math.max(0.3, R_in * 0.6);
      const L_barrel = L_stroke + L_piston + 0.15;

      geomParams = { R_in, R_out, R_rod, L_stroke, L_piston, L_gland, L_cap, L_barrel };

      // 1. Rear Cap & Mount
      const capGeo = new THREE.CylinderGeometry(R_out * 1.06, R_out * 1.06, L_cap, 32);
      capGeo.rotateZ(Math.PI / 2);
      const capMesh = new THREE.Mesh(capGeo, matCap);
      capMesh.position.x = -L_cap / 2;
      cylGroup.add(capMesh);

      if (state.mount === 'pin-pin') {
        const clevis = new THREE.Mesh(new THREE.CylinderGeometry(R_out * 0.62, R_out * 0.62, R_out * 0.9, 24), matCap);
        clevis.position.x = -L_cap - R_out * 0.45;
        cylGroup.add(clevis);
        const pin = new THREE.Mesh(new THREE.CylinderGeometry(R_out * 0.28, R_out * 0.28, R_out * 0.95, 20), matSeal);
        pin.position.x = -L_cap - R_out * 0.45;
        cylGroup.add(pin);
      } else {
        const flg = new THREE.Mesh(new THREE.BoxGeometry(L_cap * 0.6, R_out * 2.8, R_out * 2.8), matCap);
        flg.position.x = -L_cap - L_cap * 0.25;
        cylGroup.add(flg);
      }

      // 2. Barrel
      const thetaLen = state.cutaway ? Math.PI * 1.35 : Math.PI * 2;
      const thetaStart = state.cutaway ? Math.PI * 0.4 : 0;

      const outerBarrelGeo = new THREE.CylinderGeometry(R_out, R_out, L_barrel, 40, 1, true, thetaStart, thetaLen);
      outerBarrelGeo.rotateZ(-Math.PI / 2);
      const outerBarrel = new THREE.Mesh(outerBarrelGeo, matBarrel);
      outerBarrel.position.x = L_barrel / 2;
      cylGroup.add(outerBarrel);

      const innerBarrelGeo = new THREE.CylinderGeometry(R_in, R_in, L_barrel, 40, 1, true, thetaStart, thetaLen);
      innerBarrelGeo.rotateZ(-Math.PI / 2);
      const innerBarrel = new THREE.Mesh(innerBarrelGeo, matGland);
      innerBarrel.position.x = L_barrel / 2;
      cylGroup.add(innerBarrel);

      // 3. Front Gland
      const glandGeo = new THREE.CylinderGeometry(R_out * 1.05, R_out * 1.05, L_gland, 32, 1, false, thetaStart, thetaLen);
      glandGeo.rotateZ(-Math.PI / 2);
      const glandMesh = new THREE.Mesh(glandGeo, matGland);
      glandMesh.position.x = L_barrel + L_gland / 2;
      cylGroup.add(glandMesh);

      // 4. Fluid Chambers
      const fCapGeo = new THREE.CylinderGeometry(R_in * 0.98, R_in * 0.98, 1, 28);
      fCapGeo.rotateZ(-Math.PI / 2);
      fluidCapMesh = new THREE.Mesh(fCapGeo, matFluidCap);
      cylGroup.add(fluidCapMesh);

      const fAnnGeo = new THREE.CylinderGeometry(R_in * 0.98, R_in * 0.98, 1, 28);
      fAnnGeo.rotateZ(-Math.PI / 2);
      fluidAnnMesh = new THREE.Mesh(fAnnGeo, matFluidAnn);
      cylGroup.add(fluidAnnMesh);

      // 5. Entrained Air Bubbles
      const bubbleCount = 120;
      const bPos = new Float32Array(bubbleCount * 3);
      bubbleMeta = [];
      for (let i = 0; i < bubbleCount; i++) {
        const ang = Math.random() * Math.PI * 2;
        const rad = Math.sqrt(Math.random()) * R_in * 0.85;
        const fracX = Math.random();
        bubbleMeta.push({ ang, rad, fracX, speed: 0.2 + Math.random() * 0.6 });
        bPos[i * 3] = fracX * L_stroke * 0.5;
        bPos[i * 3 + 1] = Math.cos(ang) * rad;
        bPos[i * 3 + 2] = Math.sin(ang) * rad;
      }
      const bGeo = new THREE.BufferGeometry();
      bGeo.setAttribute('position', new THREE.BufferAttribute(bPos, 3));
      bubblePoints = new THREE.Points(bGeo, new THREE.PointsMaterial({ color: 0xe0f2fe, size: 0.06, transparent: true, opacity: 0.7 }));
      cylGroup.add(bubblePoints);

      // 6. Piston Assembly
      pistonAssembly = new THREE.Group();
      const pistGeo = new THREE.CylinderGeometry(R_in * 0.99, R_in * 0.99, L_piston, 32);
      pistGeo.rotateZ(-Math.PI / 2);
      pistonAssembly.add(new THREE.Mesh(pistGeo, matPiston));
      [-0.28, 0.28].forEach(offset => {
        const sealGeo = new THREE.CylinderGeometry(R_in * 1.005, R_in * 1.005, L_piston * 0.14, 32);
        sealGeo.rotateZ(-Math.PI / 2);
        const seal = new THREE.Mesh(sealGeo, matSeal);
        seal.position.x = L_piston * offset;
        pistonAssembly.add(seal);
      });
      cylGroup.add(pistonAssembly);

      // 7. Chrome Rod & Rod End
      const rodLen = L_barrel + L_gland + 0.5;
      const rodGeo = new THREE.CylinderGeometry(R_rod, R_rod, rodLen, 24, 32);
      rodGeo.rotateZ(-Math.PI / 2);
      rodGeo.userData.origPos = rodGeo.attributes.position.array.slice();
      rodGeo.userData.rodLen = rodLen;
      rodMesh = new THREE.Mesh(rodGeo, matChrome.clone());
      cylGroup.add(rodMesh);

      rodEndMount = new THREE.Mesh(new THREE.CylinderGeometry(R_rod * 1.35, R_rod * 1.35, R_rod * 1.5, 24), matCap);
      cylGroup.add(rodEndMount);

      gridHelper.position.y = -Math.max(1.8, R_out * 1.8);
      updateForceArrows();
      updateCylinderPose(0);
    }

    function updateCylinderPose(timeSec) {
      if (!pistonAssembly || !rodMesh) return;
      const { L_stroke, L_piston, L_barrel } = geomParams;
      const c = state.calc;

      const frac = state.strokePct / 100;
      const x_piston = (L_piston / 2) + 0.05 + frac * L_stroke;
      pistonAssembly.position.x = x_piston;

      const capLen = Math.max(0.02, x_piston - L_piston / 2);
      fluidCapMesh.scale.x = capLen;
      fluidCapMesh.position.x = capLen / 2;
      matFluidCap.color.copy(pressureToColor(state.P1));

      const annStart = x_piston + L_piston / 2;
      const annLen = Math.max(0.02, L_barrel - annStart);
      fluidAnnMesh.scale.x = annLen;
      fluidAnnMesh.position.x = annStart + annLen / 2;
      matFluidAnn.color.copy(pressureToColor(state.P2));

      if (bubblePoints) {
        bubblePoints.visible = state.alpha0 > 0.01;
        bubblePoints.material.opacity = Math.min(0.95, state.alpha0 / 5);
        if (bubblePoints.visible) {
          const pos = bubblePoints.geometry.attributes.position.array;
          for (let i = 0; i < bubbleMeta.length; i++) {
            const m = bubbleMeta[i];
            pos[i * 3] = 0.05 + m.fracX * Math.max(0.05, capLen - 0.1);
            pos[i * 3 + 1] = Math.cos(m.ang + timeSec * m.speed) * m.rad;
            pos[i * 3 + 2] = Math.sin(m.ang + timeSec * m.speed) * m.rad;
          }
          bubblePoints.geometry.attributes.position.needsUpdate = true;
        }
      }

      const rodLen = rodMesh.geometry.userData.rodLen;
      const rodStart = x_piston + L_piston / 2;
      rodMesh.position.x = rodStart + rodLen / 2;
      const tipX = rodStart + rodLen + 0.15;
      rodEndMount.position.x = tipX;

      const posAttr = rodMesh.geometry.attributes.position;
      const orig = rodMesh.geometry.userData.origPos;
      let tipDeflect = 0;

      if (state.bucklingMode && state.mode !== 'pull') {
        rodMesh.material.color.setHex(
          c.SFbuck >= state.SFtarget ? 0x34d399 : c.SFbuck >= 1.5 ? 0xfbbf24 : 0xf87171
        );
        const amp = Math.sin(timeSec * 3.5) * Math.min(0.65, 0.18 + (1 / Math.max(0.5, c.SFbuck)) * 0.45);
        for (let i = 0; i < posAttr.count; i++) {
          const ox = orig[i * 3], oy = orig[i * 3 + 1];
          const xi = (ox + rodLen / 2) / rodLen;
          let shape = state.mount === 'pin-pin' ? Math.sin(Math.PI * xi)
            : state.mount === 'fixed-fixed' ? 0.5 * (1 - Math.cos(2 * Math.PI * xi))
            : state.mount === 'fixed-free' ? 1 - Math.cos((Math.PI / 2) * xi)
            : Math.sin(Math.PI * xi) * Math.pow(xi, 0.65);
          posAttr.array[i * 3 + 1] = oy + amp * shape;
          if (xi > 0.99) tipDeflect = amp * shape;
        }
        posAttr.needsUpdate = true;
        rodEndMount.position.y = tipDeflect;
      } else {
        rodMesh.material.color.setHex(0xe2e8f0);
        rodEndMount.position.y = 0;
        for (let i = 0; i < posAttr.count; i++) posAttr.array[i * 3 + 1] = orig[i * 3 + 1];
        posAttr.needsUpdate = true;
      }

      // Position 3D Force Direction Arrows at rod eye
      arrowGroup.position.set(tipX, tipDeflect, 0);
    }

    // =========================================================================
    // 8. INPUT BINDINGS & VIEWPORT CONTROLS
    // =========================================================================
    function bindNum(id, key, rebuild = false) {
      const el = $(id);
      el.addEventListener('input', () => {
        const val = parseFloat(el.value);
        if (!isNaN(val)) {
          state[key] = val;
          computeEngineering();
          if (rebuild) rebuildCylinder();
          updateModifiedHighlights();
        }
      });
    }

    bindNum('in-D', 'D', true);
    bindNum('in-d', 'd', true);
    bindNum('in-S', 'S', true);
    bindNum('in-t', 't', true);
    bindNum('in-P1', 'P1');
    bindNum('in-P2', 'P2');
    bindNum('in-Q', 'Q');
    bindNum('in-etam', 'etam');
    bindNum('in-etav', 'etav');

    $('in-regen').addEventListener('change', (e) => {
      state.regen = e.target.checked;
      computeEngineering();
      updateModifiedHighlights();
    });

    bindNum('in-Koil', 'Koil');
    bindNum('in-n', 'n');
    bindNum('in-Ebarrel', 'Ebarrel');
    bindNum('in-nu', 'nu');
    bindNum('in-alpha0', 'alpha0');
    bindNum('in-Pop', 'Pop');
    bindNum('in-Khose', 'Khose');
    bindNum('in-Lhose', 'Lhose');
    bindNum('in-dhose', 'dhose');
    bindNum('in-Vdead', 'Vdead');
    bindNum('in-mass', 'mass');

    $('in-syncPop').addEventListener('change', (e) => {
      state.syncPop = e.target.checked;
      $('in-Pop').disabled = state.syncPop;
      computeEngineering();
      updateModifiedHighlights();
    });

    $('in-hosePreset').addEventListener('change', (e) => {
      if (e.target.value !== 'custom') {
        state.Khose = parseFloat(e.target.value);
        $('in-Khose').value = state.Khose;
        computeEngineering();
      }
      updateModifiedHighlights();
    });

    $('in-mount').addEventListener('change', (e) => {
      state.mount = e.target.value;
      const kMap = { 'pin-pin': 1.0, 'fixed-pin': 0.7, 'fixed-fixed': 0.5, 'fixed-free': 2.0 };
      if (kMap[state.mount]) {
        state.Kfactor = kMap[state.mount];
        $('in-Kfactor').value = state.Kfactor;
      }
      computeEngineering();
      rebuildCylinder();
      updateModifiedHighlights();
    });

    bindNum('in-Kfactor', 'Kfactor');
    bindNum('in-Ldead', 'Ldead');
    $('in-lenBasis').addEventListener('change', (e) => {
      state.lenBasis = e.target.value;
      computeEngineering();
      updateModifiedHighlights();
    });

    $('in-rodMat').addEventListener('change', (e) => {
      if (e.target.value !== 'custom') {
        state.syRod = parseFloat(e.target.value);
        $('in-syRod').value = state.syRod;
        computeEngineering();
      }
      updateModifiedHighlights();
    });

    bindNum('in-syRod', 'syRod');
    bindNum('in-syCyl', 'syCyl');
    bindNum('in-E', 'E');
    bindNum('in-SFtarget', 'SFtarget');
    bindNum('in-Fax', 'Fax');

    $('in-syncLoad').addEventListener('change', (e) => {
      state.syncLoad = e.target.checked;
      $('in-Fax').disabled = state.syncLoad;
      computeEngineering();
      updateModifiedHighlights();
    });

    $('in-stroke-pos').addEventListener('input', (e) => {
      state.strokePct = parseFloat(e.target.value);
      $('lbl-stroke').textContent = `${Math.round(state.strokePct)}% (${Math.round((state.strokePct / 100) * state.calc.S)} mm)`;
      computeEngineering();
      updateModifiedHighlights();
    });

    $('btn-cutaway').addEventListener('click', () => {
      state.cutaway = !state.cutaway;
      $('btn-cutaway').innerHTML = `<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M12 3v18M3 12h18"/></svg> Cutaway: ${state.cutaway ? 'ON' : 'OFF'}`;
      $('btn-cutaway').classList.toggle('text-cyan-300', state.cutaway);
      $('btn-cutaway').classList.toggle('text-slate-300', !state.cutaway);
      rebuildCylinder();
    });

    $('btn-buckling').addEventListener('click', () => {
      if (state.mode === 'pull') return;
      state.bucklingMode = !state.bucklingMode;
      $('btn-buckling').innerHTML = `<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M4 12c4-6 12-6 16 0"/></svg> Buckling: ${state.bucklingMode ? 'ON' : 'OFF'}`;
      $('btn-buckling').classList.toggle('text-amber-300', state.bucklingMode);
      $('btn-buckling').classList.toggle('text-slate-300', !state.bucklingMode);
      if (state.bucklingMode && state.strokePct < 75) {
        state.strokePct = 95;
        $('in-stroke-pos').value = 95;
        $('lbl-stroke').textContent = `95% (${Math.round(0.95 * state.calc.S)} mm)`;
        computeEngineering();
      }
    });

    $('btn-reset-cam').addEventListener('click', () => {
      camera.position.set(10, 6.5, 13);
      controls.target.set(3, 0, 0);
      controls.update();
    });

    $('btn-play').addEventListener('click', () => {
      state.playing = !state.playing;
      $('icon-play').classList.toggle('hidden', state.playing);
      $('icon-pause').classList.toggle('hidden', !state.playing);
    });

    function handleResize() {
      const w = container.clientWidth, h = container.clientHeight;
      if (w === 0 || h === 0) return;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    }
    window.addEventListener('resize', handleResize);

    // =========================================================================
    // 9. ANIMATION LOOP & INITIALIZATION
    // =========================================================================
    let lastTime = performance.now();

    function animate(now) {
      requestAnimationFrame(animate);
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      if (state.playing && state.calc.S > 0) {
        const v_mm_s = state.playDir > 0
          ? (state.regen ? state.calc.vregen : state.calc.vext)
          : state.calc.vret;
        const pctPerSec = Math.max(8, Math.min(120, (v_mm_s / state.calc.S) * 100 * 1.5));
        state.strokePct += state.playDir * pctPerSec * dt;

        if (state.strokePct >= 100) { state.strokePct = 100; state.playDir = -1; }
        else if (state.strokePct <= 0) { state.strokePct = 0; state.playDir = 1; }

        $('in-stroke-pos').value = state.strokePct;
        $('lbl-stroke').textContent = `${Math.round(state.strokePct)}% (${Math.round((state.strokePct / 100) * state.calc.S)} mm)`;
        computeEngineering();
      }

      updateCylinderPose(now * 0.001);
      controls.update();
      renderer.render(scene, camera);
    }

    window.onload = () => {
      computeEngineering();
      rebuildCylinder();
      updateModifiedHighlights();
      handleResize();
      requestAnimationFrame(animate);
    };
  