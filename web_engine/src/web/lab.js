// Reality Engine Virtual Laboratories, Reality Creation & Circuit Lab UI.
// Connects directly to deterministic RDEngine.world, RDEngine.circuits and RDEngine.diagnosis.
(() => {
  const byId = id => document.getElementById(id);
  const E = () => globalThis.RDEngine;
  let activeScene = null;
  let activeSim = null;
  let activeNetlist = [
    { id: 'V1', type: 'V', n1: 'in', n2: '0', value: 5, ac: 1, waveform: 'step', delaySeconds: 0 },
    { id: 'R1', type: 'R', n1: 'in', n2: 'out', value: 1000 },
    { id: 'C1', type: 'C', n1: 'out', n2: '0', value: 1e-6 }
  ];
  let activeCircuitResult = null;
  let yawDeg = 25, pitchDeg = 15, frameIdx = 0;

  function setTab(mode) {
    const dbgIds = ['heroSection', 'composerSection', 'result', 'manual'];
    const isLab = mode === 'lab';
    const isCircuit = mode === 'circuit';
    document.querySelectorAll('.re-tab').forEach(b => b.classList.toggle('active', b.dataset.mode === mode));
    byId('reLabPanel')?.classList.toggle('hidden', !isLab);
    byId('reCircuitPanel')?.classList.toggle('hidden', !isCircuit);
    const hero = document.querySelector('.hero');
    const comp = document.querySelector('.composer');
    if (hero) hero.classList.toggle('hidden', isLab || isCircuit);
    if (comp) comp.classList.toggle('hidden', isLab || isCircuit);
    if (isLab && !activeScene) {
      loadSceneFromDescription('A 1 kg projectile launched at 12 m/s at 45 degrees with restitution 0.75');
    }
    if (isCircuit) {
      renderNetlistEditor();
      drawSchematic();
    }
  }

  function downloadFile(content, filename, mime = 'application/json') {
    const blob = new Blob([content], { type: mime });
    if (typeof downloadBlob === 'function') { downloadBlob(blob, filename); return; }
    const u = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = u; a.download = filename; a.click();
    setTimeout(() => URL.revokeObjectURL(u), 5000);
  }

  // --- 3D Projected Scene Viewport (Renderer-independent canvas projection) ---
  function drawScene3D() {
    const canvas = byId('reSceneCanvas');
    if (!canvas || !activeScene) return;
    const ctx = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height;
    ctx.fillStyle = '#0b131a';
    ctx.fillRect(0, 0, W, H);

    const state = activeSim?.temporalStates?.[Math.min(frameIdx, (activeSim?.temporalStates?.length || 1) - 1)];
    const posMap = new Map((state?.entities || []).map(e => [e.id, e.position]));

    // Gather points for auto-framing
    const allPts = [];
    for (const ent of activeScene.entities) {
      const p = posMap.get(ent.id) || ent.pose.position;
      allPts.push(p);
      if (ent.geometry?.vertices?.length) {
        const stride = Math.max(1, Math.floor(ent.geometry.vertices.length / 400));
        for (let i = 0; i < ent.geometry.vertices.length; i += stride) allPts.push(ent.geometry.vertices[i]);
      }
    }
    const cx = allPts.length ? allPts.reduce((s, p) => s + p[0], 0) / allPts.length : 0;
    const cy = allPts.length ? allPts.reduce((s, p) => s + p[1], 0) / allPts.length : 0;
    const cz = allPts.length ? allPts.reduce((s, p) => s + p[2], 0) / allPts.length : 0;
    const rad = Math.max(1.5, ...allPts.map(p => Math.hypot(p[0] - cx, p[1] - cy, p[2] - cz))) * 1.4;

    const ay = yawDeg * Math.PI / 180, ap = pitchDeg * Math.PI / 180;
    const cyw = Math.cos(ay), syw = Math.sin(ay), cp = Math.cos(ap), sp = Math.sin(ap);
    const scale = Math.min(W, H) * 0.42 / rad;
    const proj = ([x, y, z]) => {
      const dx = x - cx, dy = y - cy, dz = z - cz;
      const x1 = dx * cyw + dz * syw;
      const z1 = -dx * syw + dz * cyw;
      const y2 = dy * cp - z1 * sp;
      const z2 = dy * sp + z1 * cp;
      return [W / 2 + x1 * scale, H / 2 - y2 * scale, z2];
    };

    // Draw reference axes at origin
    const o = proj([0, 0, 0]);
    for (const [vec, col, lbl] of [[[rad * 0.35, 0, 0], '#ff7b72', '+X'], [[0, rad * 0.35, 0], '#66e5d3', '+Y'], [[0, 0, rad * 0.35], '#b9d4ff', '+Z']]) {
      const e = proj(vec);
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(o[0], o[1]); ctx.lineTo(e[0], e[1]); ctx.stroke();
      ctx.fillStyle = col; ctx.font = '11px monospace'; ctx.fillText(lbl, e[0] + 3, e[1]);
    }

    // Draw constraints (springs/rods)
    for (const c of activeScene.constraints || []) {
      const pa = posMap.get(c.bodyA) || activeScene.entities.find(e => e.id === c.bodyA)?.pose.position;
      const pb = posMap.get(c.bodyB) || activeScene.entities.find(e => e.id === c.bodyB)?.pose.position;
      if (!pa || !pb) continue;
      const a2 = proj(pa), b2 = proj(pb);
      ctx.strokeStyle = c.type === 'spring' ? '#e9bc72' : '#9aa7b4';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(a2[0], a2[1]); ctx.lineTo(b2[0], b2[1]); ctx.stroke();
    }

    // Draw trajectory trail if simulated
    if (activeSim?.rows?.length > 1) {
      ctx.strokeStyle = 'rgba(102,229,211,0.45)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      activeSim.rows.forEach((r, i) => {
        const p = proj([r[1], r[2], r[3]]);
        if (i === 0) ctx.moveTo(p[0], p[1]); else ctx.lineTo(p[0], p[1]);
      });
      ctx.stroke();
    }

    // Draw entities
    for (const ent of activeScene.entities) {
      const p = posMap.get(ent.id) || ent.pose.position;
      if (ent.geometry?.type === 'plane') {
        const g1 = proj([-rad, ent.geometry.offset || 0, -rad]);
        const g2 = proj([rad, ent.geometry.offset || 0, -rad]);
        const g3 = proj([rad, ent.geometry.offset || 0, rad]);
        const g4 = proj([-rad, ent.geometry.offset || 0, rad]);
        ctx.strokeStyle = '#34414d';
        ctx.beginPath(); ctx.moveTo(g1[0], g1[1]); ctx.lineTo(g2[0], g2[1]); ctx.lineTo(g3[0], g3[1]); ctx.lineTo(g4[0], g4[1]); ctx.closePath(); ctx.stroke();
        continue;
      }
      if (ent.geometry?.vertices?.length) {
        ctx.fillStyle = ent.material?.color || '#e9bc72';
        for (const v of ent.geometry.vertices.slice(0, 1500)) {
          const pv = proj(v);
          ctx.fillRect(pv[0] - 1, pv[1] - 1, 2.5, 2.5);
        }
        continue;
      }
      const p2 = proj(p);
      const rPx = Math.max(5, Math.min(24, (ent.geometry?.radius || 0.15) * scale));
      ctx.fillStyle = ent.material?.color || '#66e5d3';
      ctx.beginPath();
      ctx.arc(p2[0], p2[1], rPx, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#e7ebf0';
      ctx.font = '11px system-ui';
      ctx.fillText(`${ent.name} [${ent.epistemic}]`, p2[0] + rPx + 4, p2[1] + 4);
    }

    ctx.fillStyle = '#bdcbd0';
    ctx.font = '12px monospace';
    const tLabel = state ? `t = ${state.t.toFixed(3)} s · E = ${state.energy.total.toFixed(3)} J` : 'Static scene (unsimulated)';
    ctx.fillText(`${activeScene.name} | ${tLabel}`, 12, 20);
  }

  function renderSceneInspector() {
    const out = byId('reSceneMeta');
    if (!out || !activeScene) return;
    const rows = activeScene.entities.map(e =>
      `${e.name} (${e.kind}) · mass: ${e.dynamics.mass.value ?? 'unknown'} ${e.dynamics.mass.unit || ''} [${e.dynamics.mass.epistemic}] · pos: [${e.pose.position.map(v => Number(v.toPrecision(4))).join(', ')}] m`
    );
    out.textContent = `Frame: ${activeScene.coordinateFrame.id} (${activeScene.coordinateFrame.calibrated ? 'calibrated' : 'uncalibrated'})\nGravity: [${activeScene.fields.gravity.vector.join(', ')}] m/s²\n` + rows.join('\n');
    const jsonEl = byId('reSceneJson');
    if (jsonEl) jsonEl.value = JSON.stringify(activeScene, null, 2);
  }

  function loadSceneFromDescription(desc) {
    try {
      activeScene = E().run('scene.create', { description: desc }).scene;
      activeSim = null;
      frameIdx = 0;
      renderSceneInspector();
      drawScene3D();
      byId('reLabStatus').textContent = `Created editable scene "${activeScene.name}" with ${activeScene.entities.length} entities.`;
    } catch (err) {
      byId('reLabStatus').textContent = 'Scene creation error: ' + err.message;
    }
  }

  function runSceneSimulation() {
    try {
      const jsonEl = byId('reSceneJson');
      if (jsonEl?.value.trim()) activeScene = E().world.normalizeScene(JSON.parse(jsonEl.value));
      const durationSeconds = Number(byId('reSimDuration').value) || 4;
      const stepSeconds = Number(byId('reSimStep').value) || 0.01;
      activeSim = E().run('scene.simulate', { scene: activeScene, durationSeconds, stepSeconds, maxSamples: 250 });
      frameIdx = 0;
      const scrub = byId('reTimeScrub');
      if (scrub) {
        scrub.max = String(Math.max(0, activeSim.temporalStates.length - 1));
        scrub.value = '0';
      }
      drawScene3D();
      const plotHost = byId('reLabPlots');
      if (plotHost) {
        plotHost.replaceChildren();
        if (typeof plotLine === 'function' && activeSim.rows.length >= 2) {
          plotLine(plotHost, activeSim.rows.map(r => [r[0], r[1], r[2]]), `${activeScene.name} — Position (x, y) vs Time`, { xLabel: 'Time (s)', yLabel: 'Position (m)', labels: ['x (m)', 'y (m)'] });
          plotLine(plotHost, activeSim.temporalStates.map(s => [s.t, s.energy.kinetic, s.energy.potential]), 'Energy Diagnostics (Kinetic & Potential)', { xLabel: 'Time (s)', yLabel: 'Energy (J)', labels: ['KE', 'PE'] });
        }
      }
      const d = activeSim.diagnostics;
      byId('reLabStatus').textContent = `Simulated ${activeSim.steps} steps (dt=${activeSim.stepSeconds}s). Initial E=${d.initialEnergyJ.toFixed(4)} J, Final E=${d.finalEnergyJ.toFixed(4)} J, Max drift=${d.maxEnergyDriftJ.toExponential(2)} J, Contacts=${d.contactEvents}.`;
    } catch (err) {
      byId('reLabStatus').textContent = 'Simulation error: ' + err.message;
    }
  }

  // --- Circuit Lab (2D Schematic + MNA DC / AC / Transient Solver) ---
  function renderNetlistEditor() {
    const ta = byId('reNetlistJson');
    if (ta) ta.value = JSON.stringify(activeNetlist, null, 2);
  }

  function drawSchematic() {
    const c = byId('reCircuitCanvas');
    if (!c) return;
    const ctx = c.getContext('2d');
    const W = c.width, H = c.height;
    ctx.fillStyle = '#0b131a';
    ctx.fillRect(0, 0, W, H);

    const nodes = [...new Set(activeNetlist.flatMap(x => [x.n1, x.n2]))];
    const nonGnd = nodes.filter(n => n !== '0');
    const pos = { '0': [W / 2, H - 36] };
    nonGnd.forEach((n, i) => {
      pos[n] = [80 + (W - 160) * (nonGnd.length === 1 ? 0.5 : i / (nonGnd.length - 1)), 70 + (i % 2) * 55];
    });

    // Draw components as labeled branches
    activeNetlist.forEach((comp, idx) => {
      const a = pos[comp.n1], b = pos[comp.n2];
      if (!a || !b) return;
      const mx = (a[0] + b[0]) / 2 + (idx % 2 === 0 ? -18 : 18);
      const my = (a[1] + b[1]) / 2;
      ctx.strokeStyle = comp.type === 'V' ? '#ff7b72' : comp.type === 'C' ? '#66e5d3' : comp.type === 'L' ? '#b9d4ff' : '#e9bc72';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.quadraticCurveTo(mx, my, b[0], b[1]); ctx.stroke();
      ctx.fillStyle = '#f0f1f3';
      ctx.font = '12px monospace';
      const valStr = comp.type === 'D' ? 'Diode' : `${comp.value ?? comp.ac}`;
      ctx.fillText(`${comp.id} (${comp.type}=${valStr})`, mx - 24, my - 6);
    });

    // Draw nodes
    for (const [name, [x, y]] of Object.entries(pos)) {
      ctx.fillStyle = name === '0' ? '#82939e' : '#66e5d3';
      ctx.beginPath(); ctx.arc(x, y, 6, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = '12px system-ui';
      const v = activeCircuitResult?.nodeVoltages?.[name];
      const lbl = name === '0' ? 'GND (0)' : (Number.isFinite(v) ? `${name} (${v.toPrecision(4)} V)` : name);
      ctx.fillText(lbl, x + 9, y + 4);
    }
  }

  function syncNetlistFromEditor() {
    const parsed = JSON.parse(byId('reNetlistJson').value);
    if (!Array.isArray(parsed)) throw Error('Netlist must be a JSON array of components');
    activeNetlist = parsed;
    drawSchematic();
  }

  function runCircuit(mode) {
    try {
      syncNetlistFromEditor();
      const plotHost = byId('reCircuitPlots');
      if (plotHost) plotHost.replaceChildren();
      const outEl = byId('reCircuitOutput');
      if (mode === 'dc') {
        const res = E().run('circuit.solveDC', { components: activeNetlist });
        activeCircuitResult = res;
        drawSchematic();
        outEl.textContent = `DC Operating Point (${res.method})\nKCL max residual: ${res.kclMaxResidualAmps.toExponential(3)} A\n` +
          `Node Voltages (V): ${JSON.stringify(res.nodeVoltages, null, 2)}\n` +
          `Branch Currents (A): ${JSON.stringify(res.branchCurrents, null, 2)}`;
      } else if (mode === 'ac') {
        const freqs = Array.from({ length: 41 }, (_, i) => Math.pow(10, 1 + i * 0.1));
        const res = E().run('circuit.solveAC', { components: activeNetlist, frequenciesHz: freqs });
        activeCircuitResult = res;
        const targetNode = Object.keys(res.nodes).find(n => n !== 'in') || Object.keys(res.nodes)[0];
        const pts = (res.nodes[targetNode] || []).map(p => [Math.log10(p.frequencyHz), p.magnitudeDB, p.phaseDeg]);
        if (plotHost && typeof plotLine === 'function' && pts.length >= 2) {
          plotLine(plotHost, pts.map(p => [p[0], p[1]]), `Bode Magnitude — Node ${targetNode}`, { xLabel: 'log10(Frequency Hz)', yLabel: 'Gain (dB)' });
          plotLine(plotHost, pts.map(p => [p[0], p[2]]), `Bode Phase — Node ${targetNode}`, { xLabel: 'log10(Frequency Hz)', yLabel: 'Phase (deg)' });
        }
        outEl.textContent = `AC Sweep (${freqs.length} frequencies, 10 Hz – 100 kHz) on node "${targetNode}".`;
      } else if (mode === 'transient') {
        const dur = Number(byId('reTranDuration').value) || 0.005;
        const dt = Number(byId('reTranStep').value) || 0.0001;
        const res = E().run('circuit.solveTransient', { components: activeNetlist, durationSeconds: dur, stepSeconds: dt });
        activeCircuitResult = res;
        if (plotHost && typeof plotLine === 'function' && res.rows.length >= 2) {
          const cols = res.columns.slice(1, 3);
          plotLine(plotHost, res.rows.map(r => [r[0], r[1], r[2]]), `Transient Waveforms (${cols.join(', ')})`, { xLabel: 'Time (s)', yLabel: 'Voltage (V)', labels: cols });
        }
        outEl.textContent = `Transient simulation completed: ${res.steps} steps (dt=${res.stepSeconds} s). Columns: ${res.columns.join(', ')}`;
      }
    } catch (err) {
      byId('reCircuitOutput').textContent = 'Circuit solver error: ' + err.message;
    }
  }

  function wire() {
    if (!byId('reModeBar')) return;
    document.querySelectorAll('.re-tab').forEach(btn => {
      btn.onclick = () => setTab(btn.dataset.mode);
    });
    byId('reCreateBtn')?.addEventListener('click', () => loadSceneFromDescription(byId('reCreatePrompt').value));
    byId('reSimBtn')?.addEventListener('click', runSceneSimulation);
    byId('reYaw')?.addEventListener('input', e => { yawDeg = Number(e.target.value); drawScene3D(); });
    byId('rePitch')?.addEventListener('input', e => { pitchDeg = Number(e.target.value); drawScene3D(); });
    byId('reTimeScrub')?.addEventListener('input', e => { frameIdx = Number(e.target.value); drawScene3D(); });
    byId('reExportScene')?.addEventListener('click', () => activeScene && downloadFile(JSON.stringify(activeScene, null, 2), 'reality_scene.json'));
    byId('reExportUnreal')?.addEventListener('click', () => {
      if (!activeScene) return;
      const ue = E().run('scene.exportAdapter', { scene: activeScene, target: 'unreal' });
      downloadFile(JSON.stringify(ue, null, 2), 'reality_scene_unreal_adapter.json');
    });
    byId('reExportSimCsv')?.addEventListener('click', () => {
      if (!activeSim?.rows?.length) return;
      downloadFile(E().csv(activeSim.columns, activeSim.rows), 'simulation_trajectory.csv', 'text/csv');
    });
    byId('reCircuitDC')?.addEventListener('click', () => runCircuit('dc'));
    byId('reCircuitAC')?.addEventListener('click', () => runCircuit('ac'));
    byId('reCircuitTran')?.addEventListener('click', () => runCircuit('transient'));
    byId('reCircuitTo3D')?.addEventListener('click', () => {
      try {
        syncNetlistFromEditor();
        activeScene = E().run('circuit.toScene', { components: activeNetlist }).scene;
        activeSim = null;
        setTab('lab');
        renderSceneInspector();
        drawScene3D();
      } catch (err) {
        byId('reCircuitOutput').textContent = '3D sync error: ' + err.message;
      }
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
  else wire();
})();
