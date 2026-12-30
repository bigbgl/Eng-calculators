const GRADES = {
  S235: { fu: 360, bw: 0.80 },
  S275: { fu: 430, bw: 0.85 },
  S355: { fu: 490, bw: 0.90 },
  S420: { fu: 520, bw: 1.00 },
  S460: { fu: 540, bw: 1.00 }
};

const $ = (id) => document.getElementById(id);

function getSegments(pattern, B, H, D) {
  const segs = [];
  const addLine = (x1, y1, x2, y2, steps = 28) => {
    const dx = x2 - x1, dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    const tx = dx / len, ty = dy / len;
    const nx = -ty, ny = tx;
    const ds = len / steps;
    for (let i = 0; i < steps; i++) {
      const f = (i + 0.5) / steps;
      segs.push({ x: x1 + dx * f, y: y1 + dy * f, ds, tx, ty, nx, ny, x1: x1 + dx * (i / steps), y1: y1 + dy * (i / steps), x2: x1 + dx * ((i + 1) / steps), y2: y1 + dy * ((i + 1) / steps) });
    }
  };

  if (pattern === 'box') {
    addLine(-B / 2,  H / 2,  B / 2,  H / 2);
    addLine( B / 2,  H / 2,  B / 2, -H / 2);
    addLine( B / 2, -H / 2, -B / 2, -H / 2);
    addLine(-B / 2, -H / 2, -B / 2,  H / 2);
  } else if (pattern === 'parallel') {
    addLine(-B / 2,  H / 2,  B / 2,  H / 2);
    addLine(-B / 2, -H / 2,  B / 2, -H / 2);
  } else if (pattern === 'cshape') {
    addLine(-B / 2,  H / 2,  B / 2,  H / 2);
    addLine(-B / 2, -H / 2, -B / 2,  H / 2);
    addLine(-B / 2, -H / 2,  B / 2, -H / 2);
  } else if (pattern === 'circle') {
    const r = D / 2, steps = 72;
    for (let i = 0; i < steps; i++) {
      const a1 = (2 * Math.PI * i) / steps;
      const a2 = (2 * Math.PI * (i + 1)) / steps;
      const am = (a1 + a2) / 2;
      const ds = (2 * Math.PI * r) / steps;
      segs.push({
        x: r * Math.cos(am), y: r * Math.sin(am), ds,
        tx: -Math.sin(am), ty: Math.cos(am),
        nx: Math.cos(am), ny: Math.sin(am),
        x1: r * Math.cos(a1), y1: r * Math.sin(a1),
        x2: r * Math.cos(a2), y2: r * Math.sin(a2)
      });
    }
  }
  return segs;
}

function utilColor(u) {
  if (u > 1.0) return '#f43f5e';
  if (u > 0.75) return '#f59e0b';
  return '#10b981';
}

function calculate() {
  const pattern = $('in-pattern').value;
  $('dim-rect').classList.toggle('hidden', pattern === 'circle');
  $('dim-circ').classList.toggle('hidden', pattern !== 'circle');

  const B = Math.max(10, Number($('in-B').value) || 100);
  const H = Math.max(10, Number($('in-H').value) || 100);
  const D = Math.max(10, Number($('in-D').value) || 100);
  const a = Math.max(1, Number($('in-a').value) || 6);
  const grade = GRADES[$('in-grade').value] || GRADES.S355;
  const gm2 = Math.max(1, Number($('in-gm2').value) || 1.25);

  const Fx = (Number($('in-Fx').value) || 0) * 1e3; // N
  const Fy = (Number($('in-Fy').value) || 0) * 1e3;
  const Fz = (Number($('in-Fz').value) || 0) * 1e3;
  const Mx = (Number($('in-Mx').value) || 0) * 1e6; // N*mm
  const My = (Number($('in-My').value) || 0) * 1e6;
  const Mz = (Number($('in-Mz').value) || 0) * 1e6;

  $('out-leg').textContent = `${(a * Math.SQRT2).toFixed(1)} mm`;

  const segs = getSegments(pattern, B, H, D);
  let Ltot = 0, sx = 0, sy = 0;
  segs.forEach(s => { Ltot += s.ds; sx += s.x * s.ds; sy += s.y * s.ds; });
  const xc = sx / Ltot, yc = sy / Ltot;

  let Ixx = 0, Iyy = 0;
  segs.forEach(s => {
    const rx = s.x - xc, ry = s.y - yc;
    const dA = a * s.ds;
    Ixx += dA * ry * ry;
    Iyy += dA * rx * rx;
  });
  const Aw = a * Ltot;
  const Ip = Ixx + Iyy;

  const limComb = grade.fu / (grade.bw * gm2);
  const limNorm = (0.9 * grade.fu) / gm2;

  let crit = null;
  segs.forEach(s => {
    const rx = s.x - xc, ry = s.y - yc;
    const nz = Fz / Aw + (Ixx > 1e-6 ? (Mx * ry) / Ixx : 0) - (Iyy > 1e-6 ? (My * rx) / Iyy : 0);
    const vx = Fx / Aw - (Ip > 1e-6 ? (Mz * ry) / Ip : 0);
    const vy = Fy / Aw + (Ip > 1e-6 ? (Mz * rx) / Ip : 0);

    const vPar = vx * s.tx + vy * s.ty;
    const vPerp = vx * s.nx + vy * s.ny;

    // 45-degree throat projection (check conservative sign combination)
    const sPerp = (nz + vPerp) / Math.SQRT2;
    const tPerp = (nz - vPerp) / Math.SQRT2;
    const tPar = vPar;

    const sv = Math.sqrt(sPerp * sPerp + 3 * (tPerp * tPerp + tPar * tPar));
    const uComb = sv / limComb;
    const uNorm = Math.abs(sPerp) / limNorm;
    const util = Math.max(uComb, uNorm);

    s.util = util; s.sv = sv; s.sPerp = sPerp; s.tPerp = tPerp; s.tPar = tPar;
    s.gov = uComb >= uNorm ? 'Combined (EC3)' : 'Normal σ⊥ (EC3)';
    if (!crit || util > crit.util) crit = s;
  });

  const pass = crit.util <= 1.0;
  const aReq = a * crit.util;

  // Update KPIs
  $('out-util').textContent = `${(crit.util * 100).toFixed(1)}%`;
  $('out-util').className = `text-2xl font-mono-num font-bold mt-1 ${pass ? 'text-emerald-400' : 'text-rose-400'}`;
  $('out-gov').textContent = crit.gov;
  $('badge-status').textContent = pass ? 'PASS' : 'FAIL';
  $('badge-status').className = pass
    ? 'text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300'
    : 'text-[10px] font-bold px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300';

  $('out-areq').textContent = `${aReq.toFixed(2)} mm`;
  $('out-zreq').textContent = `Leg z_req: ${(aReq * Math.SQRT2).toFixed(1)} mm`;
  $('out-sv').textContent = `${crit.sv.toFixed(0)} MPa`;
  $('out-svlim').textContent = `Limit: ${limComb.toFixed(0)} MPa`;
  $('out-Ltot').textContent = `${Ltot.toFixed(0)} mm`;
  $('out-Aw').textContent = `Aw: ${Aw.toFixed(0)} mm²`;

  $('out-crit-xy').textContent = `(${crit.x.toFixed(1)}, ${crit.y.toFixed(1)}) mm`;
  $('out-sperp').textContent = `${crit.sPerp.toFixed(1)} MPa`;
  $('out-taus').textContent = `${crit.tPerp.toFixed(1)} / ${crit.tPar.toFixed(1)} MPa`;
  $('out-Ixy').textContent = `${(Ixx / 1e4).toFixed(1)} / ${(Iyy / 1e4).toFixed(1)} cm⁴`;
  $('out-Ip').textContent = `${(Ip / 1e4).toFixed(1)} cm⁴`;
  $('out-snlim').textContent = `${limNorm.toFixed(0)} MPa`;

  renderSVG(segs, crit, xc, yc);
}

function renderSVG(segs, crit, xc, yc) {
  const svg = $('svg-weld');
  const W = 520, H = 320, pad = 44;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  segs.forEach(s => {
    minX = Math.min(minX, s.x1, s.x2); maxX = Math.max(maxX, s.x1, s.x2);
    minY = Math.min(minY, s.y1, s.y2); maxY = Math.max(maxY, s.y1, s.y2);
  });
  const spanX = Math.max(10, maxX - minX);
  const spanY = Math.max(10, maxY - minY);
  const scale = Math.min((W - 2 * pad) / spanX, (H - 2 * pad) / spanY);
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;

  const px = (x) => W / 2 + (x - cx) * scale;
  const py = (y) => H / 2 - (y - cy) * scale;

  let html = `
    <line x1="${px(xc) - 10}" y1="${py(yc)}" x2="${px(xc) + 10}" y2="${py(yc)}" stroke="#475569" stroke-width="1"/>
    <line x1="${px(xc)}" y1="${py(yc) - 10}" x2="${px(xc)}" y2="${py(yc) + 10}" stroke="#475569" stroke-width="1"/>
    <text x="${px(xc) + 8}" y="${py(yc) - 6}" fill="#64748b" font-size="9" font-family="JetBrains Mono">CG</text>
  `;

  segs.forEach(s => {
    html += `<line x1="${px(s.x1).toFixed(1)}" y1="${py(s.y1).toFixed(1)}" x2="${px(s.x2).toFixed(1)}" y2="${py(s.y2).toFixed(1)}" stroke="${utilColor(s.util)}" stroke-width="7" stroke-linecap="round"/>`;
  });

  html += `
    <circle cx="${px(crit.x)}" cy="${py(crit.y)}" r="7" fill="none" stroke="#ffffff" stroke-width="2"/>
    <circle cx="${px(crit.x)}" cy="${py(crit.y)}" r="3" fill="#f43f5e"/>
    <text x="${px(crit.x) + 10}" y="${py(crit.y) - 8}" fill="#f8fafc" font-size="10" font-weight="700" font-family="JetBrains Mono">CRIT ${(crit.util * 100).toFixed(0)}%</text>
  `;

  svg.innerHTML = html;
}

['in-pattern','in-B','in-H','in-D','in-a','in-grade','in-gm2','in-Fx','in-Fy','in-Fz','in-Mx','in-My','in-Mz']
  .forEach(id => $(id).addEventListener('input', calculate));
$('btn-print').addEventListener('click', () => window.print());

calculate();