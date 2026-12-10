function rd7Adaptive(a) {
  const initial = rdArray(a.initial, 1, 12, 'initial').map(v => rdNum(v)),
    p = rdParams(a.parameters),
    keys = initial.map((_, i) => 'y' + i),
    fs = rdArray(a.rhs, initial.length, initial.length, 'rhs').map(t => rdExpression(t, ['t', ...keys, ...Object.keys(p)])),
    t0 = rdNum(a.t0),
    t1 = rdNum(a.t1),
    span = t1 - t0;
  if (!span) throw Error('Nonzero time span required');
  const rtol = rdPositive(a.rtol ?? 1e-7, 'relative tolerance'),
    atol = rdPositive(a.atol ?? 1e-9, 'absolute tolerance'),
    budget = rd7Int(a.maxAttempts ?? 10000, 10, 20000, 'attempts'),
    samples = rd7Int(a.samples ?? 201, 2, 1001, 'samples');
  const f = (t, y) => {
      const e = {
        ...p,
        t,
        ...Object.fromEntries(keys.map((k, i) => [k, y[i]]))
      };
      return fs.map(g => g(e));
    },
    step = (t, y, h) => {
      const add = (y, k, v) => y.map((x, i) => x + v * k[i]),
        k1 = f(t, y),
        k2 = f(t + h / 2, add(y, k1, h / 2)),
        k3 = f(t + h / 2, add(y, k2, h / 2)),
        k4 = f(t + h, add(y, k3, h));
      return y.map((v, i) => rdNum(v + h * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]) / 6));
    };
  let y = initial.slice(),
    t = t0,
    h = span / Math.max(10, samples - 1),
    attempts = 0,
    accepted = 0,
    rejected = 0,
    maxRatio = 0;
  const rows = [[t, ...y]],
    sign = Math.sign(span);
  for (let j = 1; j < samples; j++) {
    const target = t0 + span * j / (samples - 1);
    while (sign * (target - t) > 1e-14 * Math.max(1, Math.abs(target))) {
      if (++attempts > budget) throw Error('Adaptive integration budget exhausted; possibly stiff or singular problem');
      if (sign * (t + h - target) > 0) h = target - t;
      if (t + h === t) throw Error('Step underflow');
      let coarse,
        fine,
        ratio = Infinity;
      try {
        coarse = step(t, y, h);
        fine = step(t + h / 2, step(t, y, h / 2), h / 2);
        ratio = Math.max(...fine.map((v, i) => Math.abs(v - coarse[i]) / (15 * (atol + rtol * Math.max(Math.abs(v), Math.abs(y[i]))))));
      } catch {}
      if (ratio <= 1) {
        y = fine.map((v, i) => rdNum(v + (v - coarse[i]) / 15));
        t += h;
        accepted++;
        maxRatio = Math.max(maxRatio, ratio);
      } else rejected++;
      h *= Math.max(.1, Math.min(4, .9 * (ratio || 1e-12) ** -.2));
      if (Math.abs(h) < Number.EPSILON * Math.max(1, Math.abs(t))) throw Error('Required step below floating-point resolution');
    }
    t = target;
    rows.push([t, ...y]);
  }
  return {
    columns: ['t', ...keys],
    rows,
    acceptedSteps: accepted,
    rejectedSteps: rejected,
    maxAcceptedLocalErrorRatio: maxRatio,
    method: 'adaptive RK4 step doubling with Richardson extrapolation',
    limitations: ['Local error control, not global error guarantee; explicit solver may fail for stiff systems; scalar tolerances must be appropriate to each state unit']
  };
}
function rd7Poisson(a) {
  const nx = rd7Int(a.nx ?? 31, 5, 101, 'nx'),
    ny = rd7Int(a.ny ?? 31, 5, 101, 'ny'),
    x0 = rdNum(a.x0 ?? 0),
    x1 = rdNum(a.x1 ?? 1),
    y0 = rdNum(a.y0 ?? 0),
    y1 = rdNum(a.y1 ?? 1);
  if (x1 <= x0 || y1 <= y0) throw Error('Invalid rectangular domain');
  const dx = (x1 - x0) / (nx - 1),
    dy = (y1 - y0) / (ny - 1),
    ax = 1 / dx ** 2,
    ay = 1 / dy ** 2,
    p = rdParams(a.parameters),
    f = rdExpression(a.source, ['x', 'y', ...Object.keys(p)]),
    b = rdExpression(a.boundary ?? 0, ['x', 'y', ...Object.keys(p)]),
    X = Array.from({
      length: nx
    }, (_, i) => x0 + i * dx),
    Y = Array.from({
      length: ny
    }, (_, i) => y0 + i * dy),
    u = Y.map((y, j) => X.map((x, i) => i === 0 || j === 0 || i === nx - 1 || j === ny - 1 ? b({
      ...p,
      x,
      y
    }) : 0)),
    rhs = Y.map(y => X.map(x => f({
      ...p,
      x,
      y
    }))),
    tol = rdPositive(a.tolerance ?? 1e-6, 'residual tolerance'),
    max = rd7Int(a.maxIterations ?? 3000, 1, 10000, 'iterations'),
    omega = rdNum(a.relaxation ?? 1.6);
  if (omega <= 0 || omega >= 2) throw Error('Relaxation must be between zero and two');
  let residual = Infinity,
    k = 0;
  for (; k < max; k++) {
    for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
      const v = (ax * (u[j][i - 1] + u[j][i + 1]) + ay * (u[j - 1][i] + u[j + 1][i]) - rhs[j][i]) / (2 * (ax + ay));
      u[j][i] = rdNum(u[j][i] + omega * (v - u[j][i]));
    }
    if (k % 10 === 0 || k === max - 1) {
      residual = 0;
      for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) residual = Math.max(residual, Math.abs(ax * (u[j][i - 1] - 2 * u[j][i] + u[j][i + 1]) + ay * (u[j - 1][i] - 2 * u[j][i] + u[j + 1][i]) - rhs[j][i]));
      if (residual <= tol) break;
    }
  }
  return {
    equation: 'u_xx+u_yy=source(x,y)',
    x: X,
    y: Y,
    grid: u,
    iterations: Math.min(k + 1, max),
    residualMax: residual,
    converged: residual <= tol,
    limitations: ['Rectangular 2D Poisson, supplied Dirichlet boundaries; residual measures discrete equation, not continuum accuracy']
  };
}
function rd7Uncertainty(a) {
  const values = rdArray(a.values, 1, 12, 'inputs').map(v => rdNum(v)),
    keys = values.map((_, i) => 'p' + i),
    f = rdExpression(a.expression, keys),
    ev = v => f(Object.fromEntries(keys.map((k, i) => [k, v[i]]))),
    cov = rdArray(a.covariance, values.length, values.length, 'covariance').map(r => rdVector(r, values.length)),
    L = Array.from({
      length: values.length
    }, () => Array(values.length).fill(0)),
    scale = Math.max(1e-30, ...cov.flat().map(Math.abs));
  for (let i = 0; i < values.length; i++) {
    for (let j = 0; j <= i; j++) {
      if (Math.abs(cov[i][j] - cov[j][i]) > 1e-10 * scale) throw Error('Covariance not symmetric');
      let s = cov[i][j];
      for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
      if (i === j) {
        if (s < -1e-10 * scale) throw Error('Covariance not positive semidefinite');
        L[i][j] = Math.sqrt(Math.max(0, s));
      } else if (L[j][j] > 1e-15 * Math.sqrt(scale)) L[i][j] = s / L[j][j];else if (Math.abs(s) > 1e-10 * scale) throw Error('Covariance not positive semidefinite');
    }
  }
  const gradient = values.map((v, i) => {
      const h = 1e-5 * Math.max(1, Math.abs(v)),
        l = values.slice(),
        r = values.slice();
      l[i] -= h;
      r[i] += h;
      return (ev(r) - ev(l)) / (2 * h);
    }),
    variance = gradient.reduce((s, v, i) => s + v * rdDot(cov[i], gradient), 0);
  return {
    value: ev(values),
    gradient,
    standardUncertainty: Math.sqrt(Math.max(0, variance)),
    method: 'first-order correlated covariance propagation',
    limitations: ['Requires justified covariance, smooth model, small input uncertainties; systematic model errors excluded']
  };
}
function rd7Attitude(a) {
  const rows = rdArray(a.samples, 2, 5000, 'samples').map(r => rdVector(r, 7)),
    gain = rdNum(a.tiltGain ?? 0.5),
    g0 = rdPositive(a.gravity ?? 9.80665, 'gravity');
  if (gain < 0 || gain > 10) throw Error('Tilt gain out of range');
  const normalize = q => {
      const n = Math.hypot(...q);
      rdPositive(n, 'quaternion norm');
      return q.map(v => v / n);
    },
    mul = (a, b) => [a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3], a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2], a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1], a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0]],
    cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  let q = normalize(rdVector(a.initialQuaternion ?? [1, 0, 0, 0], 4)),
    corrected = 0;
  const out = [[rows[0][0], ...q]];
  for (let i = 1; i < rows.length; i++) {
    const dt = rows[i][0] - rows[i - 1][0];
    if (dt <= 0 || dt > .2) throw Error('Require increasing timestamps with gaps ≤0.2 s');
    const w = rows[i - 1].slice(1, 4),
      acc = rows[i - 1].slice(4),
      norm = Math.hypot(...acc);
    if (gain && norm > 0 && Math.abs(norm - g0) < .1 * g0) {
      const predicted = mul(mul([q[0], -q[1], -q[2], -q[3]], [0, 0, 0, 1]), q).slice(1),
        e = cross(acc.map(v => v / norm), predicted);
      for (let j = 0; j < 3; j++) w[j] += gain * e[j];
      corrected++;
    }
    const speed = Math.hypot(...w),
      theta = speed * dt / 2,
      dq = speed ? [Math.cos(theta), ...w.map(v => Math.sin(theta) * v / speed)] : [1, 0, 0, 0];
    q = normalize(mul(q, dq));
    out.push([rows[i][0], ...q]);
  }
  return {
    columns: ['t', 'qw', 'qx', 'qy', 'qz'],
    rows: out,
    tiltCorrectedIntervals: corrected,
    limitations: ['Body-to-world quaternion; gyro radians/s, accelerometer specific force m/s², stationary +Z up, synchronized axes required', 'Acceleration near gravity magnitude is only a heuristic for tilt correction; no absolute yaw, position or calibration guarantee']
  };
}
rd7Register('math.adaptiveODE', 'Adaptive explicit initial-value ODE with local tolerance and fixed output sampling', {
  initial: [1],
  rhs: [['neg', 'y0']],
  t0: 0,
  t1: 5,
  samples: 101
}, rd7Adaptive);
rd7Register('math.poisson2D', 'Solve rectangular 2D Poisson equation with supplied source and Dirichlet boundary expression', {
  source: -2,
  boundary: 0,
  nx: 21,
  ny: 21
}, rd7Poisson);
rd7Register('math.uncertainty', 'Propagate correlated input covariance through a differentiable expression', {
  expression: ['mul', 'p0', 'p1'],
  values: [2, 3],
  covariance: [[.01, 0], [0, .04]]
}, rd7Uncertainty);
rd7Register('sensor.attitude', 'Integrate synchronized calibrated gyro and accelerometer samples into relative quaternion orientation (tilt only correction)', {
  samples: [[0, 0, 0, 0, 0, 0, 9.80665], [.1, 0, 0, 0, 0, 0, 9.80665]],
  initialQuaternion: [1, 0, 0, 0]
}, rd7Attitude);
function rd7Optimize(a) {
  const start = rdArray(a.initial, 1, 12, 'initial').map(v => rdNum(v)),
    n = start.length,
    lo = rdVector(a.lower, n, 'lower'),
    hi = rdVector(a.upper, n, 'upper');
  if (start.some((v, i) => lo[i] >= hi[i] || v < lo[i] || v > hi[i])) throw Error('Finite consistent box bounds and initial point required');
  const keys = start.map((_, i) => 'p' + i),
    f = rdExpression(a.expression, keys),
    evaluate = v => f(Object.fromEntries(keys.map((k, i) => [k, v[i]]))),
    sign = a.maximize === true ? -1 : 1,
    loss = v => {
      try {
        return sign * evaluate(v);
      } catch {
        return Infinity;
      }
    },
    starts = [start, ...rdArray(a.additionalStarts ?? [], 0, 5, 'additional starts').map(v => rdVector(v, n))],
    iterations = rd7Int(a.maxIterations ?? 200, 1, 500, 'iterations');
  let best = null;
  for (const init of starts) {
    if (init.some((v, i) => v < lo[i] || v > hi[i])) throw Error('Additional start outside bounds');
    let p = init.slice(),
      l = loss(p),
      step = hi.map((v, i) => (v - lo[i]) / 4),
      k = 0;
    for (; k < iterations; k++) {
      let improve = false;
      for (let i = 0; i < n; i++) for (const dir of [-1, 1]) {
        const q = p.slice();
        q[i] = Math.max(lo[i], Math.min(hi[i], p[i] + dir * step[i]));
        const val = loss(q);
        if (val < l) {
          p = q;
          l = val;
          improve = true;
        }
      }
      if (!improve) step = step.map(v => v / 2);
      if (Math.max(...step.map((v, i) => v / (hi[i] - lo[i]))) < 1e-8) break;
    }
    if (Number.isFinite(l) && (!best || l < best.loss)) best = {
      point: p,
      loss: l,
      iterations: Math.min(k + 1, iterations),
      relativeStep: Math.max(...step.map((v, i) => v / (hi[i] - lo[i])))
    };
  }
  if (!best) throw Error('No finite objective found');
  return {
    point: best.point,
    value: sign * best.loss,
    iterations: best.iterations,
    relativeStep: best.relativeStep,
    starts: starts.length,
    limitations: ['Local bounded coordinate search, not global optimality; only box constraints supported']
  };
}
rd7Register('math.optimize', 'Minimize or maximize a real expression over finite box bounds; optional multistart', {
  expression: ['add', ['pow', ['sub', 'p0', 2], 2], ['pow', ['add', 'p1', 1], 2]],
  initial: [0, 0],
  lower: [-5, -5],
  upper: [5, 5]
}, rd7Optimize);
rd7Register('math.evaluate', 'Evaluate a real expression with explicitly supplied variable values', {
  expression: ['add', 'x', ['pow', 'y', 2]],
  values: {
    x: 2,
    y: 3
  }
}, a => {
  if (!a.values || typeof a.values !== 'object' || Array.isArray(a.values)) throw Error('Variable values object required');
  const keys = rdArray(Object.keys(a.values), 0, 16, 'variables');
  if (keys.some(k => !/^[A-Za-z][A-Za-z0-9_]*$/.test(k))) throw Error('Invalid variable names');
  return {
    value: rdExpression(a.expression, keys)(a.values)
  };
});
rd7Register('asset.attitude', 'Read synchronized original table time, gyro XYZ (rad/s), accelerometer XYZ (m/s²) into relative orientation', {
  assetId: 'selected asset id',
  columns: [0, 1, 2, 3, 4, 5, 6],
  initialQuaternion: [1, 0, 0, 0]
}, () => {
  throw Error('Requires original asset');
});
async function rd7AttitudeAsset(c, choices, packet) {
  const a = c.args,
    asset = choices.find(x => x.id === a.assetId && x.blob && !x.deleted);
  if (!asset || !c.evidenceIds.includes(a.assetId) || !packet.evidence.some(e => e.id === a.assetId)) throw Error('Selected linked original required');
  if (asset.blob.size > 10 * 1024 * 1024) throw Error('Table exceeds current budget');
  const delimiter = a.delimiter ?? (/\.tsv$/i.test(asset.name) ? '\t' : ',');
  if (![',', '\t', ';'].includes(delimiter)) throw Error('Unsupported delimiter');
  const t = parseScientificTable(await asset.blob.text(), delimiter),
    cols = rdArray(a.columns, 7, 7, 'column indexes').map(v => rd7Int(v, 0, t.headers.length - 1, 'column'));
  if (new Set(cols).size !== 7) throw Error('Seven distinct columns required');
  const rows = t.rows.map(r => cols.map(i => r[i].trim() ? Number(r[i]) : NaN));
  if (rows.some(r => !r.every(Number.isFinite))) throw Error('Missing sensor values; no silent interpolation');
  const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await asset.blob.arrayBuffer())), v => v.toString(16).padStart(2, '0')).join('');
  return {
    ...rd7Attitude({
      ...a,
      samples: rows
    }),
    provenance: {
      sourceAssetId: asset.id,
      sha256,
      columns: cols.map(i => t.headers[i]),
      excludedRows: 0
    }
  };
}
