function rdNum(v, label = 'value') {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw Error(`${label} must be a finite number`);
  return v;
}
function rdVector(v, n, label = 'vector') {
  if (!Array.isArray(v) || v.length !== n) throw Error(`${label} needs ${n} numbers`);
  return v.map(x => rdNum(x, label));
}
function rdArray(v, min, max, label) {
  if (!Array.isArray(v) || v.length < min || v.length > max) throw Error(`${label}: expected ${min}–${max} entries`);
  return v;
}
function rdPositive(v, label) {
  if (rdNum(v, label) <= 0) throw Error(`${label} must be positive`);
  return v;
}
function rdSolve(A, b) {
  const n = b.length;
  rdArray(b, 1, 32, 'right hand side');
  rdArray(A, n, n, 'matrix');
  const m = A.map((r, i) => [...rdVector(r, n, 'matrix'), rdNum(b[i])]);
  const norm = Math.max(...m.map(r => Math.max(...r.slice(0, n).map(Math.abs))));
  if (!norm) throw Error('Singular matrix');
  for (let k = 0; k < n; k++) {
    let p = k;
    for (let i = k + 1; i < n; i++) if (Math.abs(m[i][k]) > Math.abs(m[p][k])) p = i;
    if (Math.abs(m[p][k]) < norm * 1e-12) throw Error('Singular or ill-conditioned system');
    [m[k], m[p]] = [m[p], m[k]];
    const q = m[k][k];
    for (let j = k; j <= n; j++) m[k][j] /= q;
    for (let i = 0; i < n; i++) if (i !== k) {
      const q = m[i][k];
      for (let j = k; j <= n; j++) m[i][j] -= q * m[k][j];
    }
  }
  return m.map(r => rdNum(r[n]));
}
const rdDot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
function rdExpression(tree, allowed) {
  let count = 0;
  const compile = (v, depth) => {
    if (++count > 256 || depth > 24) throw Error('Expression too complex');
    if (typeof v === 'number') {
      rdNum(v);
      return () => v;
    }
    if (typeof v === 'string') {
      if (!allowed.includes(v)) throw Error('Unknown variable: ' + v);
      return env => rdNum(env[v], v);
    }
    if (!Array.isArray(v) || typeof v[0] !== 'string') throw Error('Use an expression tree');
    const op = v[0],
      unary = {
        neg: x => -x,
        sin: Math.sin,
        cos: Math.cos,
        tan: Math.tan,
        exp: Math.exp,
        log: Math.log,
        sqrt: Math.sqrt,
        abs: Math.abs
      },
      binary = {
        add: (a, b) => a + b,
        sub: (a, b) => a - b,
        mul: (a, b) => a * b,
        div: (a, b) => a / b,
        pow: Math.pow,
        min: Math.min,
        max: Math.max
      };
    const f = Object.prototype.hasOwnProperty.call(unary, op) ? unary[op] : Object.prototype.hasOwnProperty.call(binary, op) ? binary[op] : null;
    if (!f || v.length !== (Object.prototype.hasOwnProperty.call(unary, op) ? 2 : 3)) throw Error('Unsupported expression operator or arity: ' + op);
    const args = v.slice(1).map(x => compile(x, depth + 1));
    return env => rdNum(f(...args.map(g => g(env))), 'expression result');
  };
  return compile(tree, 0);
}
function rdParams(p = {}) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) throw Error('Parameters must be an object');
  const keys = Object.keys(p);
  if (keys.length > 16 || keys.some(k => !/^p[0-9]+$/.test(k))) throw Error('Use parameter names p0, p1, ...');
  return Object.fromEntries(keys.map(k => [k, rdNum(p[k], k)]));
}
function rdODE(a) {
  const y0 = rdArray(a.initial, 1, 12, 'initial').map(x => rdNum(x));
  const p = rdParams(a.parameters),
    keys = y0.map((_, i) => 'y' + i),
    fs = rdArray(a.rhs, y0.length, y0.length, 'rhs').map(t => rdExpression(t, ['t', ...keys, ...Object.keys(p)]));
  const t0 = rdNum(a.t0),
    t1 = rdNum(a.t1);
  if (t1 === t0) throw Error('Time span is zero');
  const steps = rdNum(a.steps ?? 200);
  if (!Number.isInteger(steps) || steps < 2 || steps > 2000) throw Error('Use 2–2000 steps');
  const run = n => {
    const h = (t1 - t0) / n;
    let y = [...y0];
    const rows = [[t0, ...y]];
    const f = (t, z) => {
      const env = {
        ...p,
        t,
        ...Object.fromEntries(keys.map((k, i) => [k, z[i]]))
      };
      return fs.map(g => g(env));
    };
    const plus = (y, k, s) => y.map((v, i) => rdNum(v + s * k[i]));
    for (let i = 0; i < n; i++) {
      const t = t0 + i * h,
        k1 = f(t, y),
        k2 = f(t + h / 2, plus(y, k1, h / 2)),
        k3 = f(t + h / 2, plus(y, k2, h / 2)),
        k4 = f(t + h, plus(y, k3, h));
      y = y.map((v, j) => rdNum(v + h * (k1[j] + 2 * k2[j] + 2 * k3[j] + k4[j]) / 6));
      rows.push([t0 + (i + 1) * h, ...y]);
    }
    return rows;
  };
  const coarse = run(steps),
    fine = run(steps * 2);
  const discrepancy = y0.map((_, j) => Math.max(...coarse.map((r, i) => Math.abs(r[j + 1] - fine[2 * i][j + 1]))));
  return {
    columns: ['t', ...keys],
    rows: fine.filter((_, i) => i % 2 === 0),
    stepComparisonMaxAbs: discrepancy,
    method: 'fixed-step RK4; step doubling diagnostic, not a guaranteed error bound',
    limitations: ['Initial value ODE only; no stiffness detection, event handling or PDE solver', 'Time and state units supplied by model author; not automatically verified']
  };
}
function rdScalar(a, kind) {
  const p = rdParams(a.parameters),
    f = rdExpression(a.expression, ['x', ...Object.keys(p)]),
    g = x => f({
      ...p,
      x
    });
  let lo = rdNum(a.lo),
    hi = rdNum(a.hi);
  if (!(hi > lo)) throw Error('Require hi > lo');
  if (kind === 'root') {
    let l = g(lo),
      r = g(hi);
    if (l === 0) return {
      root: lo,
      residual: 0
    };
    if (r === 0) return {
      root: hi,
      residual: 0
    };
    if (Math.sign(l) === Math.sign(r)) throw Error('No bracketed sign change');
    for (let i = 0; i < 80; i++) {
      const mid = lo + (hi - lo) / 2,
        m = g(mid);
      if (m === 0 || mid === lo || mid === hi) return {
        root: mid,
        residual: m,
        method: 'bisection; continuity required'
      };
      if (Math.sign(m) === Math.sign(l)) {
        lo = mid;
        l = m;
      } else {
        hi = mid;
        r = m;
      }
    }
    const root = lo + (hi - lo) / 2;
    return {
      root,
      residual: g(root),
      method: 'bisection; continuity required'
    };
  }
  const n = rdNum(a.steps ?? 512);
  if (!Number.isInteger(n) || n < 2 || n > 4096 || n % 2) throw Error('Use an even step count 2–4096');
  const simpson = k => {
    const h = (hi - lo) / k;
    let s = g(lo) + g(hi);
    for (let i = 1; i < k; i++) s += (i % 2 ? 4 : 2) * g(lo + i * h);
    return rdNum(s * h / 3);
  };
  const c = simpson(n),
    v = simpson(2 * n);
  return {
    integral: v,
    stepComparisonAbs: Math.abs(v - c),
    method: 'composite Simpson; smooth finite integrand required'
  };
}
function rdBackproject(a) {
  const [fx, fy] = [rdPositive(a.fx, 'fx'), rdPositive(a.fy, 'fy')],
    cx = rdNum(a.cx, 'cx'),
    cy = rdNum(a.cy, 'cy');
  const points = rdArray(a.points, 2, 100, 'points').map(p => {
    const [u, v, z] = rdVector(p, 3);
    rdPositive(z, 'optical-axis depth');
    return [(u - cx) * z / fx, (v - cy) * z / fy, z].map(x => rdNum(x));
  });
  return {
    pointsMeters: points,
    distanceMeters: Math.hypot(...points[1].map((x, i) => x - points[0][i])),
    assumptions: ['Undistorted original pixels, calibrated intrinsics and known optical-axis depths in metres'],
    uncertainty: null
  };
}
function rdTriangulate(a) {
  const rays = rdArray(a.rays, 2, 16, 'rays').map(r => {
    const origin = rdVector(r.origin, 3),
      d = rdVector(r.direction, 3),
      n = Math.hypot(...d);
    rdPositive(n, 'ray norm');
    return {
      origin,
      d: d.map(x => x / n)
    };
  });
  const A = Array.from({
      length: 3
    }, () => [0, 0, 0]),
    b = [0, 0, 0];
  for (const r of rays) {
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      const v = (i === j ? 1 : 0) - r.d[i] * r.d[j];
      A[i][j] += v;
      b[i] += v * r.origin[j];
    }
  }
  const point = rdSolve(A, b);
  const residuals = rays.map(r => {
    const delta = point.map((v, i) => v - r.origin[i]),
      along = rdDot(delta, r.d);
    if (along <= 0) throw Error('Point behind camera');
    return Math.hypot(...delta.map((v, i) => v - along * r.d[i]));
  });
  const baseline = Math.max(...rays.flatMap(r => rays.map(s => Math.hypot(...r.origin.map((v, i) => v - s.origin[i])))));
  if (baseline <= 1e-9) throw Error('No metric camera baseline');
  const maxAngle = Math.max(...rays.flatMap(r => rays.map(s => Math.acos(Math.max(-1, Math.min(1, Math.abs(rdDot(r.d, s.d))))))));
  if (maxAngle < 0.01) throw Error('Insufficient parallax');
  return {
    pointMeters: point,
    rayResidualMeters: residuals,
    baselineMeters: baseline,
    maxRayAngleDegrees: maxAngle * 180 / Math.PI,
    limitations: ['Supplied rays must be corresponding observations in one calibrated metric coordinate frame', 'Least-squares ray intersection; residual is not uncertainty'],
    uncertainty: null
  };
}
function rdPlane(a) {
  const img = rdArray(a.imagePoints, 4, 4, 'image points').map(v => rdVector(v, 2)),
    world = rdArray(a.planePointsMeters, 4, 4, 'plane points').map(v => rdVector(v, 2));
  const A = [],
    b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = img[i],
      [u, v] = world[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y], [0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(u, v);
  }
  const h = rdSolve(A, b);
  const transform = p => {
    const [x, y] = rdVector(p, 2),
      w = h[6] * x + h[7] * y + 1;
    if (Math.abs(w) < 1e-10) throw Error('Point near projective horizon');
    return [(h[0] * x + h[1] * y + h[2]) / w, (h[3] * x + h[4] * y + h[5]) / w].map(v => rdNum(v));
  };
  const points = rdArray(a.points, 2, 100, 'points').map(transform);
  return {
    pointsMeters: points,
    distanceMeters: Math.hypot(...points[0].map((v, i) => v - points[1][i])),
    homography: [...h, 1],
    assumptions: ['Four corresponding nondegenerate points in one known plane; undistorted image coordinates'],
    uncertainty: null
  };
}
function rdFocus(a) {
  const pairs = rdArray(a.calibration, 2, 128, 'calibration pairs').map(v => rdVector(v, 2)).sort((a, b) => a[0] - b[0]);
  if (pairs.some((p, i) => p[1] <= 0 || i > 0 && p[0] === pairs[i - 1][0])) throw Error('Invalid focus calibration');
  const x = rdNum(a.focusReading);
  if (x < pairs[0][0] || x > pairs[pairs.length - 1][0]) throw Error('Focus outside calibrated range');
  if (typeof a.profileId !== 'string' || !a.profileId.trim()) throw Error('A matching device/lens calibration profile is required');
  let i = 1;
  while (i < pairs.length - 1 && x > pairs[i][0]) i++;
  const [l, zl] = pairs[i - 1],
    [r, zr] = pairs[i];
  return {
    estimatedDepthMeters: zl + (zr - zl) * (x - l) / (r - l),
    profileId: a.profileId,
    assumptions: ['Same device, lens, zoom, focus mode, target association and calibration conditions', 'Linear interpolation within calibration range; no extrapolation'],
    uncertainty: null
  };
}
function rdAlign(a) {
  const p = rdArray(a.eventPairsSeconds, 2, 2000, 'paired event times').map(v => rdVector(v, 2));
  const mx = p.reduce((s, r) => s + r[0], 0) / p.length,
    my = p.reduce((s, r) => s + r[1], 0) / p.length,
    den = p.reduce((s, r) => s + (r[0] - mx) ** 2, 0);
  if (den <= 0) throw Error('Need distinct source times');
  const rate = rdPositive(p.reduce((s, r) => s + (r[0] - mx) * (r[1] - my), 0) / den, 'clock rate'),
    offset = my - rate * mx;
  const residuals = p.map(r => r[1] - offset - rate * r[0]);
  return {
    rate,
    offsetSeconds: offset,
    residualSeconds: residuals,
    rmseSeconds: Math.sqrt(rdDot(residuals, residuals) / p.length),
    formula: 'reference seconds = offset + rate * source seconds',
    limitations: ['Event correspondences must be independently justified', 'Two event pairs cannot independently validate drift'],
    uncertainty: null
  };
}
function rdCorrelation(a) {
  const x = rdArray(a.x, 8, 8192, 'x').map(v => rdNum(v)),
    y = rdArray(a.y, 8, 8192, 'y').map(v => rdNum(v)),
    dt = rdPositive(a.sampleIntervalSeconds, 'sample interval'),
    max = rdNum(a.maxLag ?? 100);
  if (!Number.isInteger(max) || max < 0 || max > 512 || max >= Math.min(x.length, y.length) / 2) throw Error('Invalid lag bound');
  const scores = [];
  for (let k = -max; k <= max; k++) {
    let n = 0,
      sx = 0,
      sy = 0,
      sxx = 0,
      syy = 0,
      sxy = 0;
    for (let i = Math.max(0, -k); i < Math.min(x.length, y.length - k); i++) {
      const u = x[i],
        v = y[i + k];
      n++;
      sx += u;
      sy += v;
      sxx += u * u;
      syy += v * v;
      sxy += u * v;
    }
    const den = Math.sqrt((sxx - sx * sx / n) * (syy - sy * sy / n));
    if (den > 0) scores.push({
      lag: k,
      score: (sxy - sx * sy / n) / den,
      overlap: n
    });
  }
  if (!scores.length) throw Error('Signals have no usable variation');
  scores.sort((a, b) => b.score - a.score);
  return {
    best: scores[0],
    lagSeconds: scores[0].lag * dt,
    alternatives: scores.slice(1, 6),
    convention: 'y[i+lag] corresponds to x[i]',
    limitations: ['Uniform common sampling and comparable signals required; periodic signals may be ambiguous'],
    uncertainty: null
  };
}
function rdFit(a) {
  const pairs = rdArray(a.pairs, 6, 2000, 'pairs').map(r => rdVector(r, 2)),
    p0 = rdArray(a.initial, 1, 8, 'initial parameters').map(x => rdNum(x));
  if (pairs.length < p0.length * 3 + 2) throw Error('Insufficient observations for this parameter count');
  const keys = p0.map((_, i) => 'p' + i),
    f = rdExpression(a.expression, ['x', ...keys]),
    cut = Math.max(p0.length + 1, Math.floor(pairs.length * 0.75)),
    train = pairs.slice(0, cut),
    test = pairs.slice(cut);
  const predict = (x, p) => f({
    x,
    ...Object.fromEntries(keys.map((k, i) => [k, p[i]]))
  });
  const loss = (rows, p) => {
    try {
      return rdNum(rows.reduce((s, [x, y]) => s + (predict(x, p) - y) ** 2, 0) / rows.length);
    } catch {
      return Infinity;
    }
  };
  let p = [...p0],
    best = loss(train, p),
    step = p.map(v => Math.max(Math.abs(v) * 0.2, 0.1));
  if (!Number.isFinite(best)) throw Error('Invalid initial model');
  for (let i = 0; i < 80; i++) {
    let changed = false;
    for (let j = 0; j < p.length; j++) for (const dir of [-1, 1]) {
      const q = [...p];
      q[j] += dir * step[j];
      const score = loss(train, q);
      if (score < best) {
        p = q;
        best = score;
        changed = true;
      }
    }
    if (!changed) step = step.map(v => v * 0.5);
    if (Math.max(...step) < 1e-9) break;
  }
  const held = loss(test, p);
  return {
    parameters: Object.fromEntries(keys.map((k, i) => [k, p[i]])),
    trainRMSE: Math.sqrt(best),
    holdoutRMSE: Number.isFinite(held) ? Math.sqrt(held) : null,
    trainCount: train.length,
    testCount: test.length,
    method: 'bounded coordinate search; ordered 75/25 holdout',
    limitations: ['Local optimizer; convergence and identifiability not guaranteed', 'No causal or physical-law proof; uncertainty not estimated']
  };
}
