function parseScientificTable(text, delimiter = ',') {
  const rows = [];
  let row = [],
    cell = '',
    quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;else cell += c;
    } else if (c === '"' && !cell) quoted = true;else if (c === delimiter) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some(v => v.trim())) rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (quoted) throw Error('Unclosed quoted field');
  row.push(cell);
  if (row.some(v => v.trim())) rows.push(row);
  if (rows.length < 2) throw Error('Expected a header and data rows');
  const headers = rows.shift();
  headers[0] = headers[0].replace(/^\uFEFF/, '');
  if (rows.some(r => r.length !== headers.length)) throw Error('Inconsistent column count');
  return {
    headers,
    rows
  };
}
function analyzeScientificPairs(pairs, smoothWindow = 0) {
  if (pairs.length < 3 || pairs.some(p => !p.every(Number.isFinite))) throw Error('At least three finite pairs required');
  let processed = pairs;
  if (smoothWindow > 0) {
    processed = pairs.map((p, i) => {
      let sumY = 0,
        count = 0;
      for (let j = Math.max(0, i - smoothWindow); j <= Math.min(pairs.length - 1, i + smoothWindow); j++) {
        sumY += pairs[j][1];
        count++;
      }
      return [p[0], sumY / count];
    });
  }
  const n = processed.length;
  const mx = processed.reduce((s, p) => s + p[0] / n, 0),
    my = processed.reduce((s, p) => s + p[1] / n, 0);
  let xx = 0,
    xy = 0,
    yy = 0,
    yMin = Infinity,
    yMax = -Infinity;
  for (const [x, y] of processed) {
    xx += (x - mx) ** 2;
    xy += (x - mx) * (y - my);
    yy += (y - my) ** 2;
    if (y < yMin) yMin = y;
    if (y > yMax) yMax = y;
  }
  if (!(xx > 0) || ![xx, xy, yy].every(Number.isFinite)) throw Error('Independent variable must vary within numeric range');
  const slope = xy / xx,
    intercept = my - slope * mx;
  const residuals = processed.map(([x, y]) => y - (my + slope * (x - mx)));
  const sse = residuals.reduce((s, r) => s + r * r, 0);
  const rmse = Math.sqrt(sse / n),
    slopeSE = Math.sqrt(sse / (n - 2) / xx);
  const yStd = Math.sqrt(yy / n);
  if (![slope, intercept, sse, rmse, slopeSE].every(Number.isFinite)) throw Error('Numeric overflow');
  const sorted = [...processed].sort((a, b) => a[0] - b[0]);
  let integral = null,
    derivative = null;
  if (sorted.every((p, i) => !i || p[0] > sorted[i - 1][0])) {
    integral = 0;
    derivative = [];
    for (let i = 1; i < n; i++) {
      const [a, b] = sorted[i - 1],
        [c, d] = sorted[i];
      integral += (c - a) * (b + d) / 2;
      derivative.push([(a + c) / 2, (d - b) / (c - a)]);
    }
    if (!Number.isFinite(integral) || derivative.some(p => !p.every(Number.isFinite))) {
      integral = null;
      derivative = null;
    }
  }
  return {
    n,
    slope,
    intercept,
    rmse,
    rSquared: yy > 0 ? 1 - sse / yy : null,
    slopeStandardError: slopeSE,
    integral,
    derivative,
    stats: {
      min: yMin,
      max: yMax,
      mean: my,
      std: yStd
    },
    limitations: ['Linear fit is descriptive, not causal.', 'Slope standard error assumes independent homoscedastic residuals.', smoothWindow > 0 ? 'Data was smoothed; statistical independence is reduced.' : '', 'Integral and finite differences use sorted distinct x values; units are inherited, not inferred.', 'No independent validation or measurement uncertainty established.'].filter(Boolean)
  };
}
function compareScientificModels(pairs) {
  if (pairs.length < 5 || pairs.some(p => !p.every(Number.isFinite))) throw Error('Five finite observations required');
  const sorted = [...pairs].sort((a, b) => a[0] - b[0]);
  const train = sorted.filter((_, i) => i % 5 !== 4),
    test = sorted.filter((_, i) => i % 5 === 4);
  const mean = train.reduce((a, p) => a + p[0] / train.length, 0),
    scale = train.reduce((a, p) => Math.max(a, Math.abs(p[0] - mean)), 0);
  if (!(scale > 0)) throw Error('Independent variable must vary');
  const models = [];
  const add = (name, parameters, predict) => {
    const errors = test.map(([x, y]) => (predict(x) - y) ** 2);
    const trainErrors = train.map(([x, y]) => (predict(x) - y) ** 2);
    if ([...errors, ...trainErrors].every(Number.isFinite)) models.push({
      name,
      parameters,
      holdoutRMSE: Math.sqrt(errors.reduce((a, b) => a + b, 0) / errors.length),
      trainingRMSE: Math.sqrt(trainErrors.reduce((a, b) => a + b, 0) / train.length),
      predictions: sorted.map(([x, y]) => [x, y, predict(x)])
    });
  };
  const linear = analyzeScientificPairs(train);
  add('Linear', {
    slope: linear.slope,
    intercept: linear.intercept
  }, x => linear.slope * x + linear.intercept);
  const A = Array.from({
    length: 3
  }, () => [0, 0, 0, 0]);
  for (const [x, y] of train) {
    const z = (x - mean) / scale,
      v = [1, z, z * z];
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) A[i][j] += v[i] * v[j];
      A[i][3] += v[i] * y;
    }
  }
  let valid = true;
  for (let i = 0; i < 3; i++) {
    let k = i;
    for (let j = i + 1; j < 3; j++) if (Math.abs(A[j][i]) > Math.abs(A[k][i])) k = j;
    [A[i], A[k]] = [A[k], A[i]];
    const d = A[i][i];
    if (Math.abs(d) < 1e-10) {
      valid = false;
      break;
    }
    A[i] = A[i].map(v => v / d);
    for (let j = 0; j < 3; j++) if (j !== i) {
      const f = A[j][i];
      A[j] = A[j].map((v, k) => v - f * A[i][k]);
    }
  }
  if (valid) {
    const [a, b, c] = A.map(r => r[3]);
    add('Quadratic', {
      a,
      b,
      c,
      center: mean,
      scale
    }, x => {
      const z = (x - mean) / scale;
      return a + b * z + c * z * z;
    });
  }
  if (sorted.every(p => p[1] > 0)) {
    const f = analyzeScientificPairs(train.map(([x, y]) => [x, Math.log(y)]));
    add('Exponential (log fit)', {
      a: Math.exp(f.intercept),
      b: f.slope
    }, x => Math.exp(f.intercept + f.slope * x));
    if (sorted.every(p => p[0] > 0)) {
      const g = analyzeScientificPairs(train.map(([x, y]) => [Math.log(x), Math.log(y)]));
      add('Power law (log fit)', {
        a: Math.exp(g.intercept),
        b: g.slope
      }, x => Math.exp(g.intercept + g.slope * Math.log(x)));
    }
  }
  return {
    models: models.sort((a, b) => a.holdoutRMSE - b.holdoutRMSE),
    trainingCount: train.length,
    holdoutCount: test.length,
    limitations: ['Every fifth sorted observation held out; not independent experimental validation.', 'Log fits minimize log-space error.', 'Candidate relationships are descriptive, not physical laws.']
  };
}
