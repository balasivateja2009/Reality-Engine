// Independent Modified Nodal Analysis (MNA) Electrical Circuit Solver.
// Supports arbitrary netlists with R, C, L, V (DC/AC/sine/pulse), I, D (Shockley diode), and VCVS.

function rdComplexAdd(a, b) { return [a[0] + b[0], a[1] + b[1]]; }
function rdComplexSub(a, b) { return [a[0] - b[0], a[1] - b[1]]; }
function rdComplexMul(a, b) { return [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]]; }
function rdComplexDiv(a, b) {
  const d = b[0] * b[0] + b[1] * b[1];
  if (d < 1e-30) throw Error('Complex division by zero in AC solver');
  return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d];
}
function rdComplexAbs(a) { return Math.hypot(a[0], a[1]); }

function rdSolveComplex(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row.map(c => [c[0], c[1]]), [b[i][0], b[i][1]]]);
  for (let k = 0; k < n; k++) {
    let p = k, maxMag = rdComplexAbs(M[k][k]);
    for (let i = k + 1; i < n; i++) {
      const mag = rdComplexAbs(M[i][k]);
      if (mag > maxMag) { maxMag = mag; p = i; }
    }
    if (maxMag < 1e-15) throw Error('Singular or ill-conditioned AC circuit matrix (check ground or floating nodes)');
    [M[k], M[p]] = [M[p], M[k]];
    const piv = M[k][k];
    for (let j = k; j <= n; j++) M[k][j] = rdComplexDiv(M[k][j], piv);
    for (let i = 0; i < n; i++) {
      if (i === k) continue;
      const f = M[i][k];
      if (f[0] === 0 && f[1] === 0) continue;
      for (let j = k; j <= n; j++) M[i][j] = rdComplexSub(M[i][j], rdComplexMul(f, M[k][j]));
    }
  }
  return M.map(r => r[n]);
}

function rdParseNetlist(components) {
  const list = rdArray(components, 1, 128, 'circuit components');
  const nodeSet = new Set();
  const parsed = list.map((c, idx) => {
    if (!c || typeof c !== 'object') throw Error('Component must be an object');
    const type = String(c.type || '').toUpperCase();
    if (!['R', 'C', 'L', 'V', 'I', 'D', 'VCVS'].includes(type)) throw Error('Unsupported component type: ' + type);
    const id = typeof c.id === 'string' && c.id.trim() ? c.id.trim() : `${type}${idx + 1}`;
    const n1 = String(c.n1 ?? c.from ?? '').trim();
    const n2 = String(c.n2 ?? c.to ?? '').trim();
    if (!n1 || !n2) throw Error(`Component ${id} requires n1 and n2 nodes`);
    if (n1 === n2) throw Error(`Component ${id} has identical terminals (${n1})`);
    nodeSet.add(n1);
    nodeSet.add(n2);
    const comp = { id, type, n1, n2 };
    if (type === 'R') comp.value = rdPositive(c.value, id + ' resistance (Ohm)');
    else if (type === 'C') comp.value = rdPositive(c.value, id + ' capacitance (F)');
    else if (type === 'L') comp.value = rdPositive(c.value, id + ' inductance (H)');
    else if (type === 'V' || type === 'I') {
      comp.value = rdNum(c.value ?? c.dc ?? 0, id + ' DC value');
      comp.ac = rdNum(c.ac ?? (type === 'V' ? 1 : 0), id + ' AC magnitude');
      comp.acPhaseDeg = rdNum(c.acPhaseDeg ?? 0, id + ' AC phase');
      comp.waveform = c.waveform || 'dc'; // dc | sine | pulse | step
      comp.amplitude = rdNum(c.amplitude ?? comp.value, id + ' amplitude');
      comp.frequencyHz = rdNum(c.frequencyHz ?? 1000, id + ' frequency');
      comp.delaySeconds = rdNum(c.delaySeconds ?? 0, id + ' delay');
    } else if (type === 'D') {
      comp.Is = rdPositive(c.Is ?? 1e-12, id + ' saturation current');
      comp.n = rdPositive(c.n ?? 1.0, id + ' ideality factor');
      comp.Vt = rdPositive(c.Vt ?? 0.02585, id + ' thermal voltage');
    } else if (type === 'VCVS') {
      comp.ctrl1 = String(c.ctrl1 ?? '').trim();
      comp.ctrl2 = String(c.ctrl2 ?? '').trim();
      if (!comp.ctrl1 || !comp.ctrl2) throw Error(`VCVS ${id} requires ctrl1 and ctrl2`);
      nodeSet.add(comp.ctrl1);
      nodeSet.add(comp.ctrl2);
      comp.gain = rdNum(c.gain ?? 1, id + ' gain');
    }
    return comp;
  });

  if (!nodeSet.has('0')) throw Error('Circuit requires an explicit ground reference node "0"');
  const nodes = [...nodeSet].filter(n => n !== '0').sort();
  if (nodes.length > 48) throw Error('Circuit exceeds 48 non-ground node budget');
  const nodeIndex = new Map(nodes.map((n, i) => [n, i]));
  return { components: parsed, nodes, nodeIndex };
}

function rdSourceValueAt(c, t) {
  if (c.waveform === 'sine') return c.value + c.amplitude * Math.sin(2 * Math.PI * c.frequencyHz * t);
  if (c.waveform === 'step') return t >= c.delaySeconds ? c.value : 0;
  if (c.waveform === 'pulse') {
    const period = c.frequencyHz > 0 ? 1 / c.frequencyHz : 1;
    const phase = ((t - c.delaySeconds) % period + period) % period;
    return t >= c.delaySeconds && phase < period * 0.5 ? c.value : 0;
  }
  return c.value;
}

function rdCircuitSolveDC(a) {
  const { components, nodes, nodeIndex } = rdParseNetlist(a.components);
  const vSources = components.filter(c => c.type === 'V' || c.type === 'VCVS' || c.type === 'L');
  const N = nodes.length;
  const M = vSources.length;
  const dim = N + M;
  if (dim === 0) throw Error('No solvable unknowns in circuit');
  if (dim > 64) throw Error('MNA system exceeds 64 unknowns');

  const hasNonlinear = components.some(c => c.type === 'D');
  let x = new Array(dim).fill(0);
  let iterations = 0;
  const maxIter = hasNonlinear ? 100 : 1;

  for (let iter = 0; iter < maxIter; iter++) {
    iterations = iter + 1;
    const A = Array.from({ length: dim }, () => new Array(dim).fill(0));
    const b = new Array(dim).fill(0);

    // Capacitors are open at DC. Let the solver reject a floating network
    // rather than introducing an unmodeled leakage path to ground.

    const idx = n => n === '0' ? -1 : nodeIndex.get(n);
    const stampG = (n1, n2, g) => {
      const i = idx(n1), j = idx(n2);
      if (i >= 0) A[i][i] += g;
      if (j >= 0) A[j][j] += g;
      if (i >= 0 && j >= 0) { A[i][j] -= g; A[j][i] -= g; }
    };
    const stampI = (n1, n2, cur) => {
      const i = idx(n1), j = idx(n2);
      if (i >= 0) b[i] -= cur;
      if (j >= 0) b[j] += cur;
    };

    for (const c of components) {
      if (c.type === 'R') {
        stampG(c.n1, c.n2, 1 / c.value);
      } else if (c.type === 'I') {
        stampI(c.n1, c.n2, c.value);
      } else if (c.type === 'D') {
        const i1 = idx(c.n1), i2 = idx(c.n2);
        const vdRaw = (i1 >= 0 ? x[i1] : 0) - (i2 >= 0 ? x[i2] : 0);
        const vd = Math.max(-5, Math.min(0.95, vdRaw));
        const nVt = c.n * c.Vt;
        const expTerm = Math.exp(vd / nVt);
        const id = c.Is * (expTerm - 1);
        const gd = Math.max(1e-12, (c.Is / nVt) * expTerm);
        const ieq = id - gd * vd;
        stampG(c.n1, c.n2, gd);
        stampI(c.n1, c.n2, ieq);
      }
    }

    vSources.forEach((c, k) => {
      const row = N + k;
      const i1 = idx(c.n1), i2 = idx(c.n2);
      if (i1 >= 0) { A[i1][row] += 1; A[row][i1] += 1; }
      if (i2 >= 0) { A[i2][row] -= 1; A[row][i2] -= 1; }
      if (c.type === 'V') {
        b[row] = c.value;
      } else if (c.type === 'L') {
        b[row] = 0; // Ideal inductor is DC short
      } else if (c.type === 'VCVS') {
        const c1 = idx(c.ctrl1), c2 = idx(c.ctrl2);
        if (c1 >= 0) A[row][c1] -= c.gain;
        if (c2 >= 0) A[row][c2] += c.gain;
        b[row] = 0;
      }
    });

    const nextX = rdSolve(A, b);
    const diff = Math.max(...nextX.map((v, i) => Math.abs(v - x[i])));
    // Damped Newton update for diodes
    x = hasNonlinear && diff > 0.25 ? x.map((v, i) => v + 0.5 * (nextX[i] - v)) : nextX;
    if (!hasNonlinear || diff < 1e-9) break;
    if (iter === maxIter - 1) throw Error('Nonlinear DC circuit solver did not converge');
  }

  const nodeVoltages = { '0': 0 };
  nodes.forEach((n, i) => { nodeVoltages[n] = x[i]; });

  const branchCurrents = {};
  const powerWatts = {};
  const kclSum = Object.fromEntries(nodes.map(n => [n, 0]));
  const addKcl = (n, cur) => { if (n !== '0') kclSum[n] += cur; };

  let vIdx = 0;
  for (const c of components) {
    const v1 = nodeVoltages[c.n1], v2 = nodeVoltages[c.n2], dv = v1 - v2;
    let cur = 0;
    if (c.type === 'R') cur = dv / c.value;
    else if (c.type === 'C') cur = 0; // DC open
    else if (c.type === 'I') cur = c.value;
    else if (c.type === 'D') cur = c.Is * (Math.exp(Math.max(-5, Math.min(0.95, dv)) / (c.n * c.Vt)) - 1);
    else if (c.type === 'V' || c.type === 'VCVS' || c.type === 'L') cur = x[N + vIdx++];
    branchCurrents[c.id] = cur;
    powerWatts[c.id] = dv * cur;
    addKcl(c.n1, cur);
    addKcl(c.n2, -cur);
  }

  const kclMaxResidualAmps = Math.max(0, ...Object.values(kclSum).map(Math.abs));
  return {
    nodeVoltages,
    branchCurrents,
    powerWatts,
    kclMaxResidualAmps,
    iterations,
    method: hasNonlinear ? 'Modified Nodal Analysis + Newton-Raphson (Shockley diode)' : 'Linear Modified Nodal Analysis',
    units: { voltage: 'V', current: 'A', power: 'W' },
    limitations: ['Lumped-element Kirchhoff approximation; capacitors open and inductors shorted at DC steady state.']
  };
}

function rdCircuitSolveAC(a) {
  const { components, nodes, nodeIndex } = rdParseNetlist(a.components);
  if (components.some(c => c.type === 'D')) throw Error('AC phasor sweep requires linear components (R, C, L, V, I, VCVS)');
  const freqs = rdArray(a.frequenciesHz, 1, 256, 'frequenciesHz').map(f => rdPositive(f, 'frequency'));
  const vSources = components.filter(c => c.type === 'V' || c.type === 'VCVS');
  const N = nodes.length, M = vSources.length, dim = N + M;
  if (dim > 48) throw Error('AC MNA system exceeds 48 unknowns');

  const nodeResults = Object.fromEntries(nodes.map(n => [n, []]));
  const idx = n => n === '0' ? -1 : nodeIndex.get(n);

  for (const freq of freqs) {
    const w = 2 * Math.PI * freq;
    const A = Array.from({ length: dim }, () => Array.from({ length: dim }, () => [0, 0]));
    const b = Array.from({ length: dim }, () => [0, 0]);
    for (let i = 0; i < N; i++) A[i][i][0] += 1e-12;

    const stampY = (n1, n2, y) => {
      const i = idx(n1), j = idx(n2);
      if (i >= 0) A[i][i] = rdComplexAdd(A[i][i], y);
      if (j >= 0) A[j][j] = rdComplexAdd(A[j][j], y);
      if (i >= 0 && j >= 0) {
        A[i][j] = rdComplexSub(A[i][j], y);
        A[j][i] = rdComplexSub(A[j][i], y);
      }
    };

    for (const c of components) {
      if (c.type === 'R') stampY(c.n1, c.n2, [1 / c.value, 0]);
      else if (c.type === 'C') stampY(c.n1, c.n2, [0, w * c.value]);
      else if (c.type === 'L') stampY(c.n1, c.n2, [0, -1 / (w * c.value)]);
      else if (c.type === 'I') {
        const ph = c.acPhaseDeg * Math.PI / 180;
        const cur = [c.ac * Math.cos(ph), c.ac * Math.sin(ph)];
        const i = idx(c.n1), j = idx(c.n2);
        if (i >= 0) b[i] = rdComplexSub(b[i], cur);
        if (j >= 0) b[j] = rdComplexAdd(b[j], cur);
      }
    }

    vSources.forEach((c, k) => {
      const row = N + k;
      const i1 = idx(c.n1), i2 = idx(c.n2);
      if (i1 >= 0) { A[i1][row][0] += 1; A[row][i1][0] += 1; }
      if (i2 >= 0) { A[i2][row][0] -= 1; A[row][i2][0] -= 1; }
      if (c.type === 'V') {
        const ph = c.acPhaseDeg * Math.PI / 180;
        b[row] = [c.ac * Math.cos(ph), c.ac * Math.sin(ph)];
      } else if (c.type === 'VCVS') {
        const c1 = idx(c.ctrl1), c2 = idx(c.ctrl2);
        if (c1 >= 0) A[row][c1][0] -= c.gain;
        if (c2 >= 0) A[row][c2][0] += c.gain;
      }
    });

    const sol = rdSolveComplex(A, b);
    nodes.forEach((n, i) => {
      const mag = rdComplexAbs(sol[i]);
      const phaseDeg = Math.atan2(sol[i][1], sol[i][0]) * 180 / Math.PI;
      const dB = 20 * Math.log10(Math.max(1e-15, mag));
      nodeResults[n].push({ frequencyHz: freq, magnitudeV: mag, magnitudeDB: dB, phaseDeg });
    });
  }

  return {
    frequenciesHz: freqs,
    nodes: nodeResults,
    method: 'Complex Modified Nodal Analysis (sinusoidal steady-state phasors)',
    units: { frequency: 'Hz', magnitude: 'V', gain: 'dB', phase: 'deg' }
  };
}

function rdCircuitSolveTransient(a) {
  const { components, nodes, nodeIndex } = rdParseNetlist(a.components);
  const duration = rdPositive(a.durationSeconds, 'durationSeconds');
  const dt = rdPositive(a.stepSeconds, 'stepSeconds');
  const steps = Math.ceil(duration / dt);
  if (steps < 1 || steps > 2000) throw Error('Transient simulation requires 1–2000 steps');

  const vSources = components.filter(c => c.type === 'V' || c.type === 'VCVS');
  const N = nodes.length, M = vSources.length, dim = N + M;
  if (dim > 64) throw Error('Transient MNA system exceeds 64 unknowns');
  const idx = n => n === '0' ? -1 : nodeIndex.get(n);

  // Initial state (zero initial energy unless initialNodeVoltages supplied)
  const vPrev = new Array(N).fill(0);
  if (a.initialNodeVoltages && typeof a.initialNodeVoltages === 'object') {
    for (const [k, v] of Object.entries(a.initialNodeVoltages)) {
      if (nodeIndex.has(k)) vPrev[nodeIndex.get(k)] = rdNum(v, 'initial voltage');
    }
  }
  const iLPrev = new Map(components.filter(c => c.type === 'L').map(c => [c.id, 0]));
  const rows = [[0, ...vPrev]];

  for (let step = 1; step <= steps; step++) {
    const t = step * dt;
    const A = Array.from({ length: dim }, () => new Array(dim).fill(0));
    const b = new Array(dim).fill(0);
    for (let i = 0; i < N; i++) A[i][i] += 1e-12;

    const stampG = (n1, n2, g) => {
      const i = idx(n1), j = idx(n2);
      if (i >= 0) A[i][i] += g;
      if (j >= 0) A[j][j] += g;
      if (i >= 0 && j >= 0) { A[i][j] -= g; A[j][i] -= g; }
    };
    const stampI = (n1, n2, cur) => {
      const i = idx(n1), j = idx(n2);
      if (i >= 0) b[i] -= cur;
      if (j >= 0) b[j] += cur;
    };

    for (const c of components) {
      if (c.type === 'R') {
        stampG(c.n1, c.n2, 1 / c.value);
      } else if (c.type === 'I') {
        stampI(c.n1, c.n2, rdSourceValueAt(c, t));
      } else if (c.type === 'C') {
        // Backward Euler companion model: G_eq = C/dt, I_eq = -G_eq * v_prev
        const gEq = c.value / dt;
        const i1 = idx(c.n1), i2 = idx(c.n2);
        const vp = (i1 >= 0 ? vPrev[i1] : 0) - (i2 >= 0 ? vPrev[i2] : 0);
        stampG(c.n1, c.n2, gEq);
        stampI(c.n1, c.n2, -gEq * vp);
      } else if (c.type === 'L') {
        // Backward Euler companion model: G_eq = dt/L, I_eq = iL_prev
        const gEq = dt / c.value;
        stampG(c.n1, c.n2, gEq);
        stampI(c.n1, c.n2, iLPrev.get(c.id));
      } else if (c.type === 'D') {
        const i1 = idx(c.n1), i2 = idx(c.n2);
        const vd = Math.max(-5, Math.min(0.95, (i1 >= 0 ? vPrev[i1] : 0) - (i2 >= 0 ? vPrev[i2] : 0)));
        const nVt = c.n * c.Vt;
        const expTerm = Math.exp(vd / nVt);
        const id = c.Is * (expTerm - 1);
        const gd = Math.max(1e-12, (c.Is / nVt) * expTerm);
        stampG(c.n1, c.n2, gd);
        stampI(c.n1, c.n2, id - gd * vd);
      }
    }

    vSources.forEach((c, k) => {
      const row = N + k;
      const i1 = idx(c.n1), i2 = idx(c.n2);
      if (i1 >= 0) { A[i1][row] += 1; A[row][i1] += 1; }
      if (i2 >= 0) { A[i2][row] -= 1; A[row][i2] -= 1; }
      if (c.type === 'V') b[row] = rdSourceValueAt(c, t);
      else if (c.type === 'VCVS') {
        const c1 = idx(c.ctrl1), c2 = idx(c.ctrl2);
        if (c1 >= 0) A[row][c1] -= c.gain;
        if (c2 >= 0) A[row][c2] += c.gain;
      }
    });

    const sol = rdSolve(A, b);
    for (let i = 0; i < N; i++) vPrev[i] = sol[i];
    for (const c of components) {
      if (c.type === 'L') {
        const i1 = idx(c.n1), i2 = idx(c.n2);
        const dv = (i1 >= 0 ? vPrev[i1] : 0) - (i2 >= 0 ? vPrev[i2] : 0);
        iLPrev.set(c.id, iLPrev.get(c.id) + (dt / c.value) * dv);
      }
    }
    rows.push([t, ...vPrev]);
  }

  return {
    columns: ['time_s', ...nodes.map(n => `V_${n}_V`)],
    rows,
    steps,
    stepSeconds: dt,
    method: 'Implicit Backward Euler Modified Nodal Analysis',
    units: { time: 's', voltage: 'V' },
    limitations: ['First-order implicit Backward Euler integration; reduce stepSeconds for high-Q resonant accuracy.']
  };
}

function rdCircuitToScene(a) {
  const { components, nodes } = rdParseNetlist(a.components);
  const entities = components.map((c, i) => ({
    id: c.id,
    name: `${c.id} (${c.type})`,
    kind: 'circuit',
    isStatic: true,
    geometry: { type: c.type === 'C' || c.type === 'L' ? 'cylinder' : 'box', size: [0.06, 0.02, 0.02], radius: 0.015 },
    pose: { position: [(i % 6) * 0.1, 0.02, Math.floor(i / 6) * 0.1] },
    material: { color: c.type === 'R' ? '#e9bc72' : c.type === 'C' ? '#66e5d3' : c.type === 'V' ? '#ff7b72' : '#b9d4ff' },
    epistemic: 'assumed'
  }));
  return {
    scene: rdNormalizeScene({
      name: a.name || '3D Circuit Layout',
      description: 'Synchronized 3D representation of electrical circuit netlist.',
      entities,
      circuits: [{ components, nodes }]
    })
  };
}

rd7Register('circuit.solveDC', 'Solve arbitrary DC electrical circuits (R, C, L, V, I, Shockley diode D, VCVS) using Modified Nodal Analysis and KCL residual verification.', {
  components: [
    { id: 'V1', type: 'V', n1: 'in', n2: '0', value: 10 },
    { id: 'R1', type: 'R', n1: 'in', n2: 'out', value: 1000 },
    { id: 'R2', type: 'R', n1: 'out', n2: '0', value: 1000 }
  ]
}, rdCircuitSolveDC);

rd7Register('circuit.solveAC', 'Compute AC sinusoidal steady-state frequency response (magnitude V, dB, phase deg) for arbitrary linear RLC circuits.', {
  components: [
    { id: 'V1', type: 'V', n1: 'in', n2: '0', ac: 1 },
    { id: 'R1', type: 'R', n1: 'in', n2: 'out', value: 1000 },
    { id: 'C1', type: 'C', n1: 'out', n2: '0', value: 1e-6 }
  ],
  frequenciesHz: [10, 100, 159.155, 1000, 10000]
}, rdCircuitSolveAC);

rd7Register('circuit.solveTransient', 'Simulate time-domain transient response of arbitrary RLC/diode circuits using implicit Backward Euler MNA.', {
  components: [
    { id: 'V1', type: 'V', n1: 'in', n2: '0', value: 5, waveform: 'step', delaySeconds: 0 },
    { id: 'R1', type: 'R', n1: 'in', n2: 'out', value: 1000 },
    { id: 'C1', type: 'C', n1: 'out', n2: '0', value: 1e-6 }
  ],
  durationSeconds: 0.005,
  stepSeconds: 0.0001
}, rdCircuitSolveTransient);

rd7Register('circuit.toScene', 'Synchronize an electrical circuit netlist into an editable 3D rdbg.scene.v1 representation.', {
  components: [
    { id: 'V1', type: 'V', n1: 'in', n2: '0', value: 5 },
    { id: 'R1', type: 'R', n1: 'in', n2: '0', value: 100 }
  ]
}, rdCircuitToScene);
