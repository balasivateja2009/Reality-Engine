function rd7Int(x, min, max, name) {
  if (!Number.isInteger(x) || x < min || x > max) throw Error(`${name} must be an integer ${min}–${max}`);
  return x;
}
function rd7Metrics(actual, predicted) {
  const n = actual.length;
  if (!n || n !== predicted.length) throw Error('Aligned nonempty series required');
  const residual = actual.map((y, i) => rdNum(predicted[i] - y));
  const mean = actual.reduce((s, v) => s + v / n, 0),
    sse = rdDot(residual, residual),
    sst = actual.reduce((s, v) => s + (v - mean) ** 2, 0);
  return {
    n,
    rmse: Math.sqrt(sse / n),
    mae: residual.reduce((s, v) => s + Math.abs(v) / n, 0),
    bias: residual.reduce((s, v) => s + v / n, 0),
    maxAbs: residual.reduce((s, v) => Math.max(s, Math.abs(v)), 0),
    rSquared: sst > 0 ? 1 - sse / sst : null
  };
}
function rd7Fit(a) {
  const pairs = rdArray(a.pairs, 6, 5000, 'pairs').map(r => rdVector(r, 2)),
    p0 = rdArray(a.initial, 1, 8, 'initial').map(v => rdNum(v)),
    n = p0.length;
  if (pairs.length < 3 * n + 2) throw Error('Insufficient observations');
  const keys = p0.map((_, i) => 'p' + i),
    f = rdExpression(a.expression, ['x', ...keys]);
  const cut = Math.floor(pairs.length * .75),
    train = pairs.slice(0, cut),
    test = pairs.slice(cut),
    env = (x, p) => ({
      x,
      ...Object.fromEntries(keys.map((k, i) => [k, p[i]]))
    }),
    pred = (rows, p) => rows.map(r => f(env(r[0], p))),
    res = p => pred(train, p).map((v, i) => v - train[i][1]);
  const lower = a.lower ? rdVector(a.lower, n) : p0.map(() => -Infinity),
    upper = a.upper ? rdVector(a.upper, n) : p0.map(() => Infinity);
  if (p0.some((v, i) => lower[i] > v || upper[i] < v || lower[i] >= upper[i])) throw Error('Invalid bounds or initial values');
  let p = p0.slice(),
    r = res(p),
    loss = rdDot(r, r),
    lambda = 1e-3,
    accepted = 0,
    iterations = 0,
    reason = 'iteration limit';
  const budget = rd7Int(a.maxIterations ?? 100, 1, 150, 'iterations');
  const jac = (p, r) => keys.map((_, j) => {
    const h = 1e-5 * Math.max(1, Math.abs(p[j])),
      q = p.slice(),
      w = p.slice();
    q[j] += h;
    w[j] -= h;
    try {
      const u = res(q),
        v = res(w);
      return u.map((x, i) => (x - v[i]) / (2 * h));
    } catch {
      try {
        const u = res(q);
        return u.map((x, i) => (x - r[i]) / h);
      } catch {
        const v = res(w);
        return v.map((x, i) => (r[i] - x) / h);
      }
    }
  });
  for (; iterations < budget; iterations++) {
    const J = jac(p, r),
      H = J.map(u => J.map(v => rdDot(u, v))),
      g = J.map(u => rdDot(u, r));
    if (Math.max(...g.map(Math.abs)) < 1e-11 * Math.max(1, Math.sqrt(loss))) {
      reason = 'small gradient';
      break;
    }
    let delta;
    try {
      delta = rdSolve(H.map((row, i) => row.map((v, j) => v + (i === j ? lambda * Math.max(H[i][i], 1e-12) : 0))), g.map(v => -v));
    } catch {
      lambda *= 10;
      if (lambda > 1e15) {
        reason = 'ill-conditioned';
        break;
      }
      continue;
    }
    const q = p.map((v, i) => Math.max(lower[i], Math.min(upper[i], v + delta[i])));
    let rr,
      ll = Infinity;
    try {
      rr = res(q);
      ll = rdDot(rr, rr);
    } catch {}
    if (ll < loss) {
      const change = loss - ll,
        step = Math.hypot(...q.map((v, i) => v - p[i]));
      p = q;
      r = rr;
      loss = ll;
      accepted++;
      lambda = Math.max(1e-12, lambda / 3);
      if (step < 1e-10 * (1 + Math.hypot(...p)) || change < 1e-15 * Math.max(1, loss)) {
        reason = 'small accepted step or loss change';
        break;
      }
    } else {
      lambda *= 10;
      if (lambda > 1e15) {
        reason = 'no improving step';
        break;
      }
    }
  }
  const J = jac(p, r),
    H = J.map(u => J.map(v => rdDot(u, v)));
  let identifiable = true,
    standardErrors = null;
  try {
    const variance = loss / Math.max(1, cut - n);
    standardErrors = keys.map((_, i) => Math.sqrt(Math.max(0, variance * rdSolve(H, keys.map((_, j) => i === j ? 1 : 0))[i])));
  } catch {
    identifiable = false;
  }
  const tr = rd7Metrics(train.map(r => r[1]), pred(train, p)),
    te = rd7Metrics(test.map(r => r[1]), pred(test, p));
  return {
    parameters: Object.fromEntries(keys.map((k, i) => [k, p[i]])),
    trainRMSE: tr.rmse,
    holdoutRMSE: te.rmse,
    trainCount: cut,
    testCount: test.length,
    train: tr,
    holdout: te,
    iterations,
    acceptedSteps: accepted,
    termination: reason,
    localJacobianFullRank: identifiable,
    approximateStandardErrors: standardErrors,
    method: 'damped Gauss-Newton / Levenberg-Marquardt; ordered 75/25 holdout',
    predictions: pairs.map(([x, y], i) => [x, y, f(env(x, p)), i >= cut ? 1 : 0]),
    limitations: ['Local optimization; no global optimum or causal proof', 'Standard errors are local linear approximations under independent equal-variance errors; not calibrated uncertainty']
  };
}
function rd7Symbolic(a) {
  const variable = a.variable ?? 'x',
    vars = rdArray(a.variables ?? [variable], 1, 16, 'variables');
  if (vars.some(v => typeof v !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_]*$/.test(v)) || !vars.includes(variable)) throw Error('Invalid variables');
  rdExpression(a.expression, vars);
  const add = (u, v) => u === 0 ? v : v === 0 ? u : ['add', u, v],
    mul = (u, v) => u === 0 || v === 0 ? 0 : u === 1 ? v : v === 1 ? u : ['mul', u, v],
    sub = (u, v) => v === 0 ? u : ['sub', u, v];
  let count = 0;
  const d = t => {
    if (++count > 1024) throw Error('Derivative budget exceeded');
    if (typeof t === 'number') return 0;
    if (typeof t === 'string') return t === variable ? 1 : 0;
    const [op, u, v] = t,
      du = d(u);
    switch (op) {
      case 'add':
        return add(du, d(v));
      case 'sub':
        return sub(du, d(v));
      case 'mul':
        return add(mul(du, v), mul(u, d(v)));
      case 'div':
        return ['div', sub(mul(du, v), mul(u, d(v))), ['pow', v, 2]];
      case 'pow':
        if (typeof v === 'number') return v === 0 ? 0 : mul(mul(v, ['pow', u, v - 1]), du);
        return mul(t, add(mul(d(v), ['log', u]), ['div', mul(v, du), u]));
      case 'neg':
        return mul(-1, du);
      case 'sin':
        return mul(['cos', u], du);
      case 'cos':
        return mul(mul(-1, ['sin', u]), du);
      case 'tan':
        return ['div', du, ['pow', ['cos', u], 2]];
      case 'exp':
        return mul(t, du);
      case 'log':
        return ['div', du, u];
      case 'sqrt':
        return ['div', du, mul(2, t)];
      default:
        throw Error('Unsupported or nondifferentiable operator: ' + op);
    }
  };
  const derivative = d(a.expression);
  const evaluate = rdExpression(derivative, vars);
  return {
    derivative,
    variable,
    value: a.at ? evaluate(a.at) : null,
    limitations: ['Valid on differentiable real domain; general powers require positive base; simplification may remove domain restrictions. Not a general theorem prover or CAS.']
  };
}
function rd7LeastSquares(a) {
  const A = rdArray(a.A, 2, 5000, 'matrix'),
    n = rdArray(A[0], 1, 24, 'columns').length,
    b = rdVector(a.b, A.length, 'b');
  if (A.length < n) throw Error('Underdetermined');
  const cols = Array.from({
      length: n
    }, (_, i) => A.map(r => rdVector(r, n)[i])),
    Q = [],
    R = Array.from({
      length: n
    }, () => Array(n).fill(0));
  for (let j = 0; j < n; j++) {
    let v = cols[j].slice();
    for (let pass = 0; pass < 2; pass++) for (let i = 0; i < j; i++) {
      const q = rdDot(Q[i], v);
      R[i][j] += q;
      v = v.map((x, k) => x - q * Q[i][k]);
    }
    const z = Math.sqrt(rdDot(v, v));
    if (z <= 1e-12 * Math.max(1, Math.sqrt(rdDot(cols[j], cols[j])))) throw Error('Rank deficient or badly scaled design');
    R[j][j] = z;
    Q.push(v.map(x => x / z));
  }
  const x = Q.map(q => rdDot(q, b));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = i + 1; j < n; j++) x[i] -= R[i][j] * x[j];
    x[i] /= R[i][i];
  }
  return {
    solution: x,
    rank: n,
    metrics: rd7Metrics(b, A.map(r => rdDot(r, x))),
    method: 'reorthogonalized modified Gram-Schmidt QR'
  };
}
function rd7PDE(a) {
  const nx = rd7Int(a.nodes ?? 51, 5, 201, 'nodes'),
    nt = rd7Int(a.steps ?? 500, 1, 10000, 'steps'),
    xmin = rdNum(a.x0),
    xmax = rdNum(a.x1),
    t0 = rdNum(a.t0 ?? 0),
    t1 = rdNum(a.t1);
  if (xmax <= xmin || t1 <= t0) throw Error('Positive domain and time span required');
  const D = rdNum(a.diffusivity ?? 0),
    c = rdNum(a.advection ?? 0);
  if (D < 0) throw Error('Nonnegative diffusivity required');
  const dx = (xmax - xmin) / (nx - 1),
    dt = (t1 - t0) / nt,
    stability = 2 * D * dt / dx ** 2 + Math.abs(c) * dt / dx;
  if (stability > 1 + 1e-12) throw Error('Explicit diffusion/advection stability restriction exceeded; increase steps or decrease nodes');
  const p = rdParams(a.parameters),
    compile = (tree, vars) => rdExpression(tree, [...vars, ...Object.keys(p)]),
    ini = compile(a.initial, ['x']),
    src = compile(a.source ?? 0, ['x', 't', 'u']),
    left = compile(a.left ?? 0, ['t']),
    right = compile(a.right ?? 0, ['t']),
    x = Array.from({
      length: nx
    }, (_, i) => xmin + i * dx);
  let u = x.map(x => ini({
    ...p,
    x
  }));
  u[0] = left({
    ...p,
    t: t0
  });
  u[nx - 1] = right({
    ...p,
    t: t0
  });
  const stride = Math.max(1, Math.ceil(nt / 100)),
    frames = [{
      t: t0,
      values: u.slice()
    }];
  for (let k = 0; k < nt; k++) {
    const t = t0 + k * dt,
      v = u.slice();
    v[0] = left({
      ...p,
      t: t + dt
    });
    v[nx - 1] = right({
      ...p,
      t: t + dt
    });
    for (let i = 1; i < nx - 1; i++) {
      const ux = c >= 0 ? (u[i] - u[i - 1]) / dx : (u[i + 1] - u[i]) / dx;
      v[i] = rdNum(u[i] + dt * (D * (u[i + 1] - 2 * u[i] + u[i - 1]) / dx ** 2 - c * ux + src({
        ...p,
        x: x[i],
        t,
        u: u[i]
      })));
    }
    u = v;
    if ((k + 1) % stride === 0 || k + 1 === nt) frames.push({
      t: t0 + (k + 1) * dt,
      values: u.slice()
    });
  }
  return {
    equation: 'u_t = D*u_xx - c*u_x + source(x,t,u)',
    x,
    frames,
    dx,
    dt,
    stabilityIndicator: stability,
    limitations: ['Explicit 1D scalar PDE, Dirichlet boundaries only; reaction stiffness not covered by CFL indicator', 'Convergence requires grid refinement; no general PDE guarantee']
  };
}
function rd7Wave(a) {
  const n = rd7Int(a.nodes ?? 51, 5, 201, 'nodes'),
    steps = rd7Int(a.steps ?? 500, 2, 10000, 'steps'),
    lo = rdNum(a.x0),
    hi = rdNum(a.x1),
    T = rdPositive(a.t1, 'duration'),
    c = rdPositive(a.speed, 'wave speed');
  if (hi <= lo) throw Error('Invalid interval');
  const dx = (hi - lo) / (n - 1),
    dt = T / steps,
    C = c * dt / dx;
  if (C > 1) throw Error('CFL exceeds 1');
  const x = Array.from({
      length: n
    }, (_, i) => lo + i * dx),
    f = rdExpression(a.initial, ['x']),
    g = rdExpression(a.velocity ?? 0, ['x']);
  let old = x.map(x => f({
    x
  }));
  if (Math.abs(old[0]) + Math.abs(old[n - 1]) > 1e-8) throw Error('Initial displacement incompatible with fixed zero boundaries');
  let u = old.map((v, i) => i === 0 || i === n - 1 ? 0 : v + dt * g({
    x: x[i]
  }) + .5 * C * C * (old[i + 1] - 2 * v + old[i - 1]));
  const frames = [{
      t: 0,
      values: old.slice()
    }],
    stride = Math.max(1, Math.ceil(steps / 100));
  for (let k = 1; k <= steps; k++) {
    if (k % stride === 0 || k === steps) frames.push({
      t: k * dt,
      values: u.slice()
    });
    if (k === steps) break;
    const v = u.map((z, i) => i === 0 || i === n - 1 ? 0 : rdNum(2 * z - old[i] + C * C * (u[i + 1] - 2 * z + u[i - 1])));
    old = u;
    u = v;
  }
  return {
    x,
    frames,
    dx,
    dt,
    courant: C,
    equation: 'u_tt = c^2*u_xx',
    limitations: ['1D linear wave equation, fixed zero boundaries; discretization error requires refinement']
  };
}
function rd7Sample(a) {
  const p = rdParams(a.parameters),
    f = rdExpression(a.expression, ['x', ...Object.keys(p)]),
    n = rd7Int(a.samples ?? 201, 2, 2000, 'samples'),
    lo = rdNum(a.lo),
    hi = rdNum(a.hi);
  if (hi <= lo) throw Error('Invalid interval');
  return {
    columns: ['x', 'model'],
    rows: Array.from({
      length: n
    }, (_, i) => {
      const x = lo + (hi - lo) * i / (n - 1);
      return [x, f({
        ...p,
        x
      })];
    }),
    limitations: ['Model values, not observations']
  };
}
function rd7Verify(a) {
  const pairs = rdArray(a.pairs, 2, 5000, 'observations').map(p => rdVector(p, 2)),
    p = rdParams(a.parameters),
    f = rdExpression(a.expression, ['x', ...Object.keys(p)]),
    pred = pairs.map(([x]) => f({
      ...p,
      x
    }));
  return {
    metrics: rd7Metrics(pairs.map(r => r[1]), pred),
    predictions: pairs.map(([x, y], i) => [x, y, pred[i]]),
    limitations: ['Agreement only; does not prove model uniqueness or experimental validity']
  };
}
function rd7Pose(a) {
  const R = rdArray(a.rotation, 3, 3, 'rotation').map(r => rdVector(r, 3)),
    o = rdVector(a.origin, 3),
    fx = rdPositive(a.fx, 'fx'),
    fy = rdPositive(a.fy, 'fy'),
    cx = rdNum(a.cx),
    cy = rdNum(a.cy);
  if (R.some((r, i) => R.some((s, j) => Math.abs(rdDot(r, s) - (i === j ? 1 : 0)) > 1e-5))) throw Error('Rotation not orthonormal');
  const det = R[0][0] * (R[1][1] * R[2][2] - R[1][2] * R[2][1]) - R[0][1] * (R[1][0] * R[2][2] - R[1][2] * R[2][0]) + R[0][2] * (R[1][0] * R[2][1] - R[1][1] * R[2][0]);
  if (det < .99999) throw Error('Rotation must be proper');
  return {
    rays: rdArray(a.pixels, 1, 500, 'pixels').map(p => {
      const [u, v] = rdVector(p, 2),
        d = R.map(r => rdDot(r, [(u - cx) / fx, (v - cy) / fy, 1])),
        l = Math.hypot(...d);
      return {
        origin: o,
        direction: d.map(z => z / l)
      };
    }),
    limitations: ['Camera-to-world rotation, metric origin, calibrated undistorted pixels supplied by caller']
  };
}
function rd7Cloud(a) {
  const cameras = rdArray(a.cameras, 2, 8, 'cameras'),
    obs = rdArray(a.observations, 1, 300, 'point correspondences'),
    points = obs.map((pixels, i) => {
      try {
        if (!Array.isArray(pixels) || pixels.length !== cameras.length) throw Error('One pixel or null per camera');
        const rays = pixels.flatMap((p, j) => p === null ? [] : rd7Pose({
          ...cameras[j],
          pixels: [p]
        }).rays);
        return {
          index: i,
          ...rdTriangulate({
            rays
          })
        };
      } catch (e) {
        return {
          index: i,
          error: String(e)
        };
      }
    });
  return {
    points,
    valid: points.filter(p => p.pointMeters).length,
    limitations: ['Sparse metric reconstruction from independently supplied calibrated poses and correspondences; no automatic camera pose recovery']
  };
}
