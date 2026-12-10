// Phase 9: independent calibrated relative pose, normalized eight-point estimation.
// All outputs are explicitly scale-ambiguous unless a baseline is independently supplied.
function rd9Transpose(A) {
  return A[0].map((_, j) => A.map(r => r[j]));
}
function rd9Mul(A, B) {
  return A.map(r => rd9Transpose(B).map(c => rdDot(r, c)));
}
function rd9Mv(A, v) {
  return A.map(r => rdDot(r, v));
}
function rd9Det(A) {
  return rdDot(A[0], [A[1][1] * A[2][2] - A[1][2] * A[2][1], A[1][2] * A[2][0] - A[1][0] * A[2][2], A[1][0] * A[2][1] - A[1][1] * A[2][0]]);
}
function rd9Cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function rd9Unit(v) {
  const n = Math.hypot(...v);
  if (n < 1e-12) throw Error('Degenerate vector');
  return v.map(x => x / n);
}
function rd9Eig(A) {
  const n = A.length,
    D = A.map(r => r.slice()),
    V = Array.from({
      length: n
    }, (_, i) => Array.from({
      length: n
    }, (_, j) => +(i === j)));
  let converged = false;
  for (let k = 0; k < n * n * 80; k++) {
    let p = 0,
      q = 1,
      m = 0;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (Math.abs(D[i][j]) > m) {
      m = Math.abs(D[i][j]);
      p = i;
      q = j;
    }
    if (m < 1e-12 * Math.max(1, ...D.map((r, i) => Math.abs(r[i])))) {
      converged = true;
      break;
    }
    const phi = .5 * Math.atan2(2 * D[p][q], D[q][q] - D[p][p]),
      c = Math.cos(phi),
      s = Math.sin(phi),
      app = D[p][p],
      aqq = D[q][q],
      apq = D[p][q];
    for (let i = 0; i < n; i++) {
      if (i !== p && i !== q) {
        let x = D[i][p],
          y = D[i][q];
        D[i][p] = D[p][i] = c * x - s * y;
        D[i][q] = D[q][i] = s * x + c * y;
      }
      let x = V[i][p],
        y = V[i][q];
      V[i][p] = c * x - s * y;
      V[i][q] = s * x + c * y;
    }
    D[p][p] = c * c * app - 2 * c * s * apq + s * s * aqq;
    D[q][q] = s * s * app + 2 * c * s * apq + c * c * aqq;
    D[p][q] = D[q][p] = 0;
  }
  if (!converged) throw Error('Eigen solver did not converge');
  return D.map((r, i) => ({
    value: r[i],
    vector: V.map(v => v[i])
  })).sort((a, b) => a.value - b.value);
}
function rd9Normalize(pts) {
  const c = [0, 1].map(j => pts.reduce((s, p) => s + p[j] / pts.length, 0));
  const m = pts.reduce((s, p) => s + Math.hypot(p[0] - c[0], p[1] - c[1]) / pts.length, 0);
  if (m < 1e-9) throw Error('Degenerate correspondences');
  const k = Math.SQRT2 / m;
  return {
    pts: pts.map(p => [(p[0] - c[0]) * k, (p[1] - c[1]) * k]),
    T: [[k, 0, -k * c[0]], [0, k, -k * c[1]], [0, 0, 1]]
  };
}
function rd9SVD3(A) {
  const e = rd9Eig(rd9Mul(rd9Transpose(A), A)).reverse(),
    v0 = e[0].vector,
    v1 = e[1].vector,
    v2 = rd9Unit(rd9Cross(v0, v1));
  const u0 = rd9Unit(rd9Mv(A, v0)),
    temp = rd9Mv(A, v1),
    u1 = rd9Unit(temp.map((x, i) => x - rdDot(temp, u0) * u0[i])),
    u2 = rd9Unit(rd9Cross(u0, u1));
  return {
    U: rd9Transpose([u0, u1, u2]),
    V: rd9Transpose([v0, v1, v2]),
    s: e.map(x => Math.sqrt(Math.max(0, x.value)))
  };
}
function rd9Estimate(pairs, essential) {
  const a = rd9Normalize(pairs.map(p => p[0])),
    b = rd9Normalize(pairs.map(p => p[1])),
    rows = a.pts.map(([x, y], i) => {
      const [u, v] = b.pts[i];
      return [u * x, u * y, u, v * x, v * y, v, x, y, 1];
    });
  const e = rd9Eig(rd9Mul(rd9Transpose(rows), rows));
  if (e[1].value < 1e-9 * Math.max(1, e[8].value)) throw Error('Degenerate or planar correspondence geometry');
  const f = e[0].vector,
    F0 = rd9Mul(rd9Mul(rd9Transpose(b.T), [f.slice(0, 3), f.slice(3, 6), f.slice(6, 9)]), a.T),
    {
      U,
      V,
      s
    } = rd9SVD3(F0),
    q = essential ? (s[0] + s[1]) / 2 : s[0],
    r = essential ? q : s[1],
    F = rd9Mul(rd9Mul(U, [[q, 0, 0], [0, r, 0], [0, 0, 0]]), rd9Transpose(V)),
    norm = Math.hypot(...F.flat());
  return F.map(row => row.map(x => x / norm));
}
function rd9Sampson(F, p) {
  const x = [...p[0], 1],
    y = [...p[1], 1],
    fx = rd9Mv(F, x),
    fty = rd9Mv(rd9Transpose(F), y),
    den = fx[0] ** 2 + fx[1] ** 2 + fty[0] ** 2 + fty[1] ** 2;
  return den > 1e-20 ? rdDot(y, fx) ** 2 / den : Infinity;
}
function rd9PairDepth(p, R, t) {
  const a = [...p[0], 1],
    b = [...p[1], 1],
    Rt = rd9Transpose(R),
    B = rd9Mv(Rt, b),
    C = rd9Mv(Rt, t).map(x => -x),
    aa = rdDot(a, a),
    bb = rdDot(B, B),
    ab = rdDot(a, B),
    ac = rdDot(a, C),
    bc = rdDot(B, C),
    den = aa * bb - ab * ab;
  if (den < 1e-9 * aa * bb) return null;
  const z = (bb * ac - ab * bc) / den,
    w = (ab * ac - aa * bc) / den;
  if (z <= 0 || w <= 0) return null;
  const P = a.map((x, i) => (x * z + C[i] + B[i] * w) / 2),
    Q = rd9Mv(R, P).map((x, i) => x + t[i]);
  if (P[2] <= 0 || Q[2] <= 0) return null;
  const err = Math.hypot(P[0] / P[2] - a[0], P[1] / P[2] - a[1], Q[0] / Q[2] - b[0], Q[1] / Q[2] - b[1]);
  return {
    point: P,
    error: err
  };
}
function rd9Relative(a) {
  const input = rdArray(a.correspondences, 12, 300, 'correspondences').map(p => [rdVector(p[0], 2), rdVector(p[1], 2)]),
    cal = a.intrinsics || null,
    K = cal ? {
      fx: rdPositive(cal.fx, 'fx'),
      fy: rdPositive(cal.fy, 'fy'),
      cx: rdNum(cal.cx),
      cy: rdNum(cal.cy)
    } : null,
    threshold = rdPositive(a.thresholdPixels ?? 1.5, 'pixel threshold');
  if (threshold > 10) throw Error('Threshold too large');
  const pairs = K ? input.map(p => p.map(([x, y]) => [(x - K.cx) / K.fx, (y - K.cy) / K.fy])) : input,
    cut = threshold / (K ? Math.min(K.fx, K.fy) : 1),
    N = pairs.length;
  let seed = 711,
    best = [];
  const rand = () => {
    seed = Math.imul(seed, 1664525) + 1013904223 >>> 0;
    return Math.floor(seed / 4294967296 * N);
  };
  for (let it = 0; it < 180; it++) {
    const ids = new Set();
    while (ids.size < 8) ids.add(rand());
    try {
      const F = rd9Estimate([...ids].map(i => pairs[i]), !!K),
        inl = pairs.map((p, i) => rd9Sampson(F, p) < cut * cut ? i : -1).filter(i => i >= 0);
      if (inl.length > best.length) best = inl;
    } catch {}
  }
  if (best.length < 12 || best.length < N * .5) throw Error('Insufficient reliable nondegenerate epipolar matches');
  const F = rd9Estimate(best.map(i => pairs[i]), !!K);
  best = best.filter(i => rd9Sampson(F, pairs[i]) < cut * cut);
  if (best.length < 12) throw Error('Refined epipolar fit lacks support');
  if (!K) return {
    fundamentalMatrix: F,
    inliers: best.length,
    total: N,
    scale: 'unknown',
    limitations: ['Uncalibrated epipolar geometry only; no metric depth or camera pose', 'Requires static corresponding scene points; planar or low-parallax geometry can be degenerate']
  };
  const {
      U,
      V
    } = rd9SVD3(F),
    W = [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
    tr = U.map(r => r[2]),
    candidates = [];
  for (const M of [W, rd9Transpose(W)]) for (const sign of [1, -1]) {
    const R = rd9Mul(rd9Mul(U, M), rd9Transpose(V)),
      t = tr.map(x => sign * x);
    if (rd9Det(R) < 0) continue;
    const pts = best.map(i => ({
      i,
      ...rd9PairDepth(pairs[i], R, t)
    })).filter(p => p.point && p.error < cut * 3);
    candidates.push({
      R,
      t,
      pts
    });
  }
  candidates.sort((a, b) => b.pts.length - a.pts.length);
  const c = candidates[0];
  if (!c || c.pts.length < best.length * .7 || (candidates[1]?.pts.length || 0) > c.pts.length * .8) throw Error('Camera pose ambiguous or insufficient parallax');
  const metric = a.baselineMeters != null,
    scale = metric ? rdPositive(a.baselineMeters, 'baseline') : 1,
    points = c.pts.map(p => ({
      pixel: input[p.i][0],
      ...(metric ? {
        pointMeters: p.point.map(x => x * scale)
      } : {
        pointRelative: p.point
      }),
      reprojectionErrorPixels: p.error * Math.min(K.fx, K.fy)
    }));
  return {
    rotationWorldToSecondCamera: c.R,
    translationWorldToSecondCamera: c.t.map(x => x * scale),
    points,
    inliers: best.length,
    valid: points.length,
    total: N,
    scale: metric ? 'supplied metric baseline' : 'arbitrary baseline = 1; NOT metres',
    limitations: ['Calibrated, undistorted pinhole images with static scene correspondences required', 'Scale is unobservable from monocular views without independent metric reference', 'Sparse reconstruction only; not a complete surface', 'RANSAC is bounded; ambiguous poses rejected']
  };
}
rd7Register('vision.relativePose', 'Robust two-view epipolar geometry from at least 12 corresponding static scene points. Supply established intrinsics for relative pose; baseline optional, no invented scale.', {
  correspondences: Array.from({
    length: 16
  }, (_, i) => {
    const X = i % 4 - 1.5,
      Y = Math.floor(i / 4) - 1.5,
      Z = 3 + i % 3 * .5;
    return [[100 * X / Z + 50, 100 * Y / Z + 50], [100 * (X - .2) / Z + 50, 100 * Y / Z + 50]];
  }),
  intrinsics: {
    fx: 100,
    fy: 100,
    cx: 50,
    cy: 50
  },
  baselineMeters: .2
}, rd9Relative);
rd7Register('asset.twoView', 'Estimate two-view epipolar geometry from automatically matched original images/video frames, optional known calibrated intrinsics and independent metric baseline. Static scene required; may reject weak/planar features.', {
  assetId: 'selected left/reference',
  secondAssetId: 'selected second',
  timeSeconds: 0,
  secondTimeSeconds: 0,
  searchRadius: 24,
  assumeStaticScene: true
}, () => {
  throw Error('Requires original assets');
});
async function rd9TwoView(c, choices, packet) {
  const a = c.args;
  if (a.assumeStaticScene !== true) throw Error('Static scene must be established or explicitly assumed');
  const first = rd8Get(a.assetId, c, choices, packet),
    second = rd8Get(a.secondAssetId || a.assetId, c, choices, packet),
    f = await rd7Frame(first, a.timeSeconds, 480),
    g = await rd7Frame(second, a.secondTimeSeconds, 480);
  if (f.originalWidth !== g.originalWidth || f.originalHeight !== g.originalHeight) throw Error('Equal original image dimensions required');
  const matches = rd7Match(f, g, rd7Corners(f, 60), rd7Int(a.searchRadius ?? 24, 4, 30, 'search radius'));
  const pairs = matches.map(m => [m.reference, m.current]);
  return {
    ...rd9Relative({
      ...a,
      correspondences: pairs
    }),
    provenance: {
      sourceAssetIds: [first.id, second.id],
      sha256: [await rd8Hash(first), await rd8Hash(second)],
      mediaTimes: [f.time, g.time]
    },
    matchedFeatures: matches.length
  };
}
// Full rigid-motion reprojection when both poses and metric optical-axis depth are known.
function rd9Reproject(a) {
  const cur = a.current,
    ref = a.reference;
  for (const p of [cur, ref]) rd7Pose({
    ...p,
    pixels: [[0, 0]]
  });
  const rows = rdArray(a.observations, 1, 500, 'observations'),
    out = rows.map(row => {
      const [u, v, z] = rdVector(row, 3);
      if (z <= 0) return {
        input: row,
        pixel: null,
        reason: 'nonpositive depth'
      };
      const P = [(u - cur.cx) * z / cur.fx, (v - cur.cy) * z / cur.fy, z],
        world = rd9Mv(cur.rotation, P).map((x, i) => x + cur.origin[i]),
        q = rd9Mv(rd9Transpose(ref.rotation), world.map((x, i) => x - ref.origin[i]));
      return {
        input: row,
        pixel: q[2] > 1e-9 ? [ref.fx * q[0] / q[2] + ref.cx, ref.fy * q[1] / q[2] + ref.cy] : null,
        referenceDepth: q[2] > 1e-9 ? q[2] : null
      };
    });
  return {
    observations: out,
    valid: out.filter(p => p.pixel).length,
    limitations: ['Requires independently established metric poses, depth and calibration', 'Reprojects static 3D geometry; does not infer object motion, visibility or occlusions']
  };
}
const rd9Camera = {
  fx: 100,
  fy: 100,
  cx: 50,
  cy: 50,
  rotation: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  origin: [0, 0, 0]
};
rd7Register('vision.reprojectMotion', 'Compensate full calibrated rigid camera rotation and translation for pixels with known optical-axis depth, by reprojecting into reference camera.', {
  current: {
    ...rd9Camera,
    origin: [.2, 0, 0]
  },
  reference: rd9Camera,
  observations: [[40, 50, 2]]
}, rd9Reproject);
function rd9GridMesh(a) {
  const pts = rdArray(a.points, 3, 15000, 'points'),
    stride = rdPositive(a.stride, 'pixel stride'),
    jump = rdPositive(a.maxEdgeMeters, 'maximum edge length'),
    verts = pts.map(p => rdVector(p.pointMeters, 3)),
    map = new Map();
  for (let i = 0; i < pts.length; i++) {
    const xy = rdVector(pts[i].pixel, 2),
      key = xy.join(',');
    if (map.has(key)) throw Error('Duplicate pixel');
    map.set(key, i);
  }
  const faces = [];
  const add = (i, j, k) => {
    if ([i, j, k].some(v => v == null)) return;
    const ds = [[i, j], [j, k], [k, i]].map(([x, y]) => Math.hypot(...verts[x].map((v, z) => v - verts[y][z])));
    if (Math.max(...ds) <= jump && Math.hypot(...rd9Cross(verts[j].map((v, z) => v - verts[i][z]), verts[k].map((v, z) => v - verts[i][z]))) > 1e-12) faces.push([i, j, k]);
  };
  for (const [key, i] of map) {
    const [x, y] = key.split(',').map(Number),
      j = map.get([x + stride, y].join(',')),
      k = map.get([x, y + stride].join(',')),
      l = map.get([x + stride, y + stride].join(','));
    add(i, j, k);
    add(j, l, k);
  }
  return {
    vertices: verts,
    faces,
    validFaces: faces.length,
    limitations: ['Organized metric point grid only. No missing points filled; edges over threshold excluded. Not watertight.']
  };
}
rd7Register('vision.meshGrid', 'Build local surface triangles from an organized metric point grid; never bridge missing grid vertices or large discontinuities.', {
  points: [{
    pixel: [0, 0],
    pointMeters: [0, 0, 2]
  }, {
    pixel: [1, 0],
    pointMeters: [.1, 0, 2]
  }, {
    pixel: [0, 1],
    pointMeters: [0, .1, 2]
  }, {
    pixel: [1, 1],
    pointMeters: [.1, .1, 2]
  }],
  stride: 1,
  maxEdgeMeters: .2
}, rd9GridMesh);
rdTools['asset.stereo'].description += ' Optional subpixel:true refines disparity locally; integer default preserved.';
