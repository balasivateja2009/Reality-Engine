const rdTools = {
  'math.linearSolve': {
    description: 'Solve square Ax=b (up to 32)',
    example: {
      A: [[2, 1], [1, 3]],
      b: [5, 7]
    },
    run: a => ({
      solution: rdSolve(a.A, a.b)
    })
  },
  'math.ode': {
    description: 'Numerical initial-value system y_i prime=rhs_i; RK4 and step comparison. Expression trees, no code.',
    example: {
      initial: [1, 0],
      t0: 0,
      t1: 6,
      steps: 200,
      rhs: ['y1', ['neg', 'y0']]
    },
    run: rdODE
  },
  'math.integrate': {
    description: 'Numerical definite integral of expression in x',
    example: {
      expression: ['pow', 'x', 2],
      lo: 0,
      hi: 1
    },
    run: a => rdScalar(a, 'integral')
  },
  'math.root': {
    description: 'Bracketed root of continuous expression in x',
    example: {
      expression: ['sub', ['pow', 'x', 2], 2],
      lo: 0,
      hi: 2
    },
    run: a => rdScalar(a, 'root')
  },
  'math.fit': {
    description: 'Fit user/AI-defined nonlinear expression to ordered x,y pairs using p0...; held-out error',
    example: {
      expression: ['add', ['mul', 'p0', 'x'], 'p1'],
      initial: [1, 0],
      pairs: [[0, 1], [1, 3], [2, 5], [3, 7], [4, 9], [5, 11], [6, 13], [7, 15]]
    },
    run: rdFit
  },
  'data.analyze': {
    description: 'Analyze numeric pairs, differentiation/integration/regression; caller must establish units and ordering',
    example: {
      pairs: [[0, 1], [1, 3], [2, 5]]
    },
    run: a => analyzeScientificPairs(rdArray(a.pairs, 3, 5000, 'pairs').map(v => rdVector(v, 2)), 0)
  },
  'data.compareModels': {
    description: 'Compare existing candidate models against held-out pairs',
    example: {
      pairs: [[0, 1], [1, 4], [2, 9], [3, 16], [4, 25]]
    },
    run: a => compareScientificModels(rdArray(a.pairs, 5, 5000, 'pairs').map(v => rdVector(v, 2)))
  },
  'vision.backproject': {
    description: 'Metric 3D points from calibrated undistorted pixels and independent optical-axis depth in metres',
    example: {
      fx: 1000,
      fy: 1000,
      cx: 500,
      cy: 500,
      points: [[500, 500, 2], [600, 500, 3]]
    },
    run: rdBackproject
  },
  'vision.triangulate': {
    description: 'Triangulate matching point from calibrated rays in shared metric world coordinates',
    example: {
      rays: [{
        origin: [0, 0, 0],
        direction: [0, 0, 1]
      }, {
        origin: [1, 0, 0],
        direction: [-1, 0, 4]
      }]
    },
    run: rdTriangulate
  },
  'vision.plane': {
    description: 'Map undistorted image points to calibrated plane in metres from four reference correspondences',
    example: {
      imagePoints: [[0, 0], [100, 0], [100, 100], [0, 100]],
      planePointsMeters: [[0, 0], [1, 0], [1, 1], [0, 1]],
      points: [[0, 0], [100, 100]]
    },
    run: rdPlane
  },
  'vision.focus': {
    description: 'Interpolate device-specific calibrated focus reading to depth, not focal-length-only ranging',
    example: {
      profileId: 'user-calibrated lens profile',
      calibration: [[1, 0.5], [2, 1]],
      focusReading: 1.5
    },
    run: rdFocus
  },
  'time.align': {
    description: 'Estimate clock rate and offset from paired source/reference events in seconds',
    example: {
      eventPairsSeconds: [[0, 1], [10, 11.01], [20, 21.02]]
    },
    run: rdAlign
  },
  'signal.correlate': {
    description: 'Normalized lag correlation of uniformly sampled comparable signals',
    example: {
      x: [0, 1, 4, 2, 0, 3, 1, 0],
      y: [0, 0, 1, 4, 2, 0, 3, 1],
      sampleIntervalSeconds: 0.1,
      maxLag: 2
    },
    run: rdCorrelation
  }
};
function rdSpectrum(a) {
  const samples = rdArray(a.samples, 8, 65536, 'samples').map(x => rdNum(x)),
    fs = rdPositive(a.sampleRate, 'sample rate'),
    n = 2 ** Math.ceil(Math.log2(samples.length)),
    mean = samples.reduce((s, x) => s + x / samples.length, 0),
    r = new Float64Array(n),
    i = new Float64Array(n);
  let gain = 0;
  for (let k = 0; k < samples.length; k++) {
    const w = 0.5 * (1 - Math.cos(2 * Math.PI * k / (samples.length - 1)));
    r[k] = (samples[k] - mean) * w;
    gain += w;
  }
  computeFFT(r, i);
  const bins = Array.from({
    length: n / 2 + 1
  }, (_, k) => [k * fs / n, Math.hypot(r[k], i[k]) * (k === 0 || k === n / 2 ? 1 : 2) / gain]);
  const peaks = bins.filter((b, k) => k > 0 && k < bins.length - 1 && b[1] > 0 && b[1] >= bins[k - 1][1] && b[1] >= bins[k + 1][1]).sort((a, b) => b[1] - a[1]).slice(0, 8);
  return {
    sampleRate: fs,
    observedSamples: samples.length,
    fftLength: n,
    binSpacingHz: fs / n,
    observedDurationSeconds: samples.length / fs,
    peaks: peaks.map(([frequencyHz, amplitude]) => ({
      frequencyHz,
      amplitude
    })),
    rms: Math.sqrt(samples.reduce((s, x) => s + x * x / samples.length, 0)),
    limitations: ['Hann-windowed mean-removed spectrum; bin spacing is not frequency accuracy', 'Amplitudes are input units, not calibrated sound pressure', 'Dominant peaks need not be fundamental frequencies']
  };
}
function rdSimilarity(a) {
  const pairs = rdArray(a.backgroundPairs, 3, 40, 'background pairs').map(p => {
    if (!Array.isArray(p) || p.length !== 2) throw Error('Each pair needs current and reference pixel points');
    return p.map(v => rdVector(v, 2));
  });
  const tol = rdPositive(a.inlierPixels ?? 2, 'inlier threshold');
  const solve = p => {
    const n = p.length,
      avg = j => [0, 1].map(k => p.reduce((s, r) => s + r[j][k] / n, 0)),
      x = avg(0),
      y = avg(1);
    let d = 0,
      c = 0,
      s = 0;
    for (const [u, v] of p) {
      const [ux, uy] = u.map((q, k) => q - x[k]),
        [vx, vy] = v.map((q, k) => q - y[k]);
      d += ux * ux + uy * uy;
      c += ux * vx + uy * vy;
      s += ux * vy - uy * vx;
    }
    if (d < 1e-8) throw Error('Degenerate background geometry');
    const aa = c / d,
      bb = s / d;
    return [aa, bb, y[0] - aa * x[0] + bb * x[1], y[1] - bb * x[0] - aa * x[1]];
  };
  const map = (h, p) => [h[0] * p[0] - h[1] * p[1] + h[2], h[1] * p[0] + h[0] * p[1] + h[3]],
    err = (h, p) => Math.hypot(...map(h, p[0]).map((v, k) => v - p[1][k]));
  let best = [];
  let score = Infinity;
  for (let i = 0; i < pairs.length; i++) for (let j = i + 1; j < pairs.length; j++) {
    try {
      const h = solve([pairs[i], pairs[j]]),
        inliers = pairs.filter(p => err(h, p) <= tol),
        loss = inliers.reduce((s, p) => s + err(h, p) ** 2, 0);
      if (inliers.length > best.length || inliers.length === best.length && loss < score) {
        best = inliers;
        score = loss;
      }
    } catch {}
  }
  if (best.length < 3 || best.length / pairs.length < 0.6) throw Error('No reliable majority background transform');
  const h = solve(best),
    scale = Math.hypot(h[0], h[1]);
  if (scale < 1e-6 || !Number.isFinite(scale)) throw Error('Degenerate transform');
  return {
    transformedPoints: rdArray(a.points, 1, 1000, 'points').map(p => map(h, rdVector(p, 2))),
    scale,
    rotationDegrees: Math.atan2(h[1], h[0]) * 180 / Math.PI,
    translationPixels: h.slice(2),
    inliers: best.length,
    total: pairs.length,
    residualRMSEPixels: Math.sqrt(best.reduce((s, p) => s + err(h, p) ** 2, 0) / best.length),
    limitations: ['Current to reference 2D similarity from static background correspondences; does not correct arbitrary parallax, perspective or 3D camera motion'],
    uncertainty: null
  };
}
function rdDistanceUncertainty(a) {
  const p = rdPositive(a.pixelDistance, 'pixel distance'),
    s = rdPositive(a.metersPerPixel, 'scale'),
    up = rdNum(a.pixelStd),
    us = rdNum(a.scaleStd);
  if (up < 0 || us < 0) throw Error('Standard uncertainty cannot be negative');
  return {
    distanceMeters: p * s,
    standardUncertaintyMeters: Math.hypot(s * up, p * us),
    method: 'First-order propagation for independent scale and pixel-distance uncertainty',
    limitations: ['Input standard uncertainties must be independently justified; geometry and systematic error excluded']
  };
}
rdTools['signal.spectrum'] = {
  description: 'FFT peaks and RMS from actual uniformly sampled values',
  example: {
    samples: [0, 1, 0, -1, 0, 1, 0, -1],
    sampleRate: 8
  },
  run: rdSpectrum
};
rdTools['vision.compensate2D'] = {
  description: 'Robust similarity alignment of current to reference pixels using matching static background features',
  example: {
    backgroundPairs: [[[0, 0], [2, 3]], [[10, 0], [12, 3]], [[0, 10], [2, 13]]],
    points: [[5, 5]],
    inlierPixels: 1
  },
  run: rdSimilarity
};
rdTools['vision.distanceUncertainty'] = {
  description: 'Propagate supplied independent pixel distance and scale standard uncertainties',
  example: {
    pixelDistance: 100,
    metersPerPixel: 0.001,
    pixelStd: 1,
    scaleStd: 0.00001
  },
  run: rdDistanceUncertainty
};
rdTools['asset.table'] = {
  description: 'Read original selected CSV/TSV and analyze two actual numeric columns. Column indexes zero based. No manual transcription.',
  example: {
    assetId: 'selected asset id',
    delimiter: ',',
    xColumn: 0,
    yColumn: 1
  },
  run: () => {
    throw Error('Requires selected asset');
  }
};
rdTools['asset.audio'] = {
  description: 'Decode original selected audio/video and analyze a specified channel/time interval (maximum 65536 samples per window).',
  example: {
    assetId: 'selected asset id',
    channel: 0,
    startSeconds: 0,
    durationSeconds: 1
  },
  run: () => {
    throw Error('Requires selected asset');
  }
};
