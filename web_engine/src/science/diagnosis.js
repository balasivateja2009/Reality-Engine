// Generalized hypothesis comparison and discrepancy diagnosis without a predefined fault catalog.
// Evaluates structural discrepancy models (null/noise, constant bias, scale error, linear drift,
// quadratic/nonlinear divergence) using held-out RMSE, BIC parsimony, and Durbin-Watson autocorrelation.

function rdAlignExpected(observed, expected) {
  const obs = rdArray(observed, 6, 5000, 'observed').map(r => rdVector(r, 2, 'observed pair')).sort((a, b) => a[0] - b[0]);
  const exp = rdArray(expected, 2, 5000, 'expected').map(r => rdVector(r, 2, 'expected pair')).sort((a, b) => a[0] - b[0]);
  if (exp.some((r, i) => i && r[0] <= exp[i - 1][0])) throw Error('Expected series independent variable must strictly increase');
  const aligned = [];
  let j = 0;
  for (const [x, yObs] of obs) {
    if (x < exp[0][0] - 1e-9 || x > exp.at(-1)[0] + 1e-9) continue;
    while (j < exp.length - 2 && exp[j + 1][0] < x) j++;
    const [x0, y0] = exp[j], [x1, y1] = exp[j + 1];
    const yExp = Math.abs(x - x0) < 1e-12 ? y0 : Math.abs(x - x1) < 1e-12 ? y1 : y0 + (y1 - y0) * (x - x0) / (x1 - x0);
    aligned.push([x, yObs, yExp, yObs - yExp]);
  }
  if (aligned.length < 6) throw Error('At least 6 overlapping points required for discrepancy diagnosis');
  return aligned;
}

function rdDurbinWatson(res) {
  let num = 0, den = 0;
  for (let i = 0; i < res.length; i++) {
    den += res[i] * res[i];
    if (i > 0) num += (res[i] - res[i - 1]) ** 2;
  }
  return den > 1e-24 ? num / den : 2;
}

function rdDiagnoseDiscrepancy(a) {
  const aligned = rdAlignExpected(a.observed, a.expected);
  const n = aligned.length;
  const xs = aligned.map(r => r[0]);
  const yObs = aligned.map(r => r[1]);
  const yExp = aligned.map(r => r[2]);
  const rawRes = aligned.map(r => r[3]);
  const x0 = xs[0], span = Math.max(1e-12, xs.at(-1) - x0);
  const z = xs.map(x => (x - x0) / span);

  const baseline = rd7Metrics(yObs, yExp);
  const dw = rdDurbinWatson(rawRes);
  const trainIdx = aligned.map((_, i) => i).filter(i => i % 4 !== 3);
  const testIdx = aligned.map((_, i) => i).filter(i => i % 4 === 3);
  const meanObserved = yObs.reduce((sum, y) => sum + y, 0) / n;
  const meanExpected = yExp.reduce((sum, y) => sum + y, 0) / n;
  // Match the backend's scale-relative floor so numerical differences in
  // nearly exact fits do not overwhelm the BIC complexity penalty.
  const mseFloor = Math.max(Number.MIN_VALUE, 1e-8 * aligned.reduce(
    (sum, [, observed, expected]) => sum + (observed - meanObserved) ** 2 + (expected - meanExpected) ** 2, 0
  ) / (2 * n));

  const evalHypothesis = (id, label, featuresFn, kParams, interpretation, fixedExpected = false) => {
    try {
      const A = trainIdx.map(i => featuresFn(i));
      const b = trainIdx.map(i => fixedExpected ? rawRes[i] : yObs[i]);
      const coeffs = kParams === 0 ? [] : rd7LeastSquares({ A, b }).solution;
      const predAll = aligned.map((_, i) =>
        (kParams === 0 || fixedExpected ? yExp[i] : 0) + (kParams ? rdDot(featuresFn(i), coeffs) : 0));
      const trainRMSE = rd7Metrics(trainIdx.map(i => yObs[i]), trainIdx.map(i => predAll[i])).rmse;
      const holdoutRMSE = rd7Metrics(testIdx.map(i => yObs[i]), testIdx.map(i => predAll[i])).rmse;
      const fullRes = yObs.map((y, i) => y - predAll[i]);
      const bic = n * Math.log(Math.max(mseFloor, rdDot(fullRes, fullRes) / n)) + kParams * Math.log(n);
      return {
        id,
        label,
        parameters: coeffs,
        kParams,
        trainRMSE,
        holdoutRMSE,
        bic,
        residualDurbinWatson: rdDurbinWatson(fullRes),
        predicted: predAll,
        interpretation
      };
    } catch {
      return null;
    }
  };

  const candidates = [
    evalHypothesis('nominal_noise', 'Nominal model (zero-mean random residual)', () => [], 0,
      'Discrepancy is consistent with unmodeled measurement noise around the expected model.'),
    evalHypothesis('constant_offset', 'Systematic additive offset / zero-point bias', () => [1], 1,
      'Observed values differ by a constant additive bias (calibration zero-offset or unmodeled constant background).', true),
    evalHypothesis('scale_calibration', 'Multiplicative scale / gain error', (i) => [yExp[i]], 1,
      'Observed values are proportional to expected values with a scale factor != 1 (calibration gain or parameter scaling error).'),
    evalHypothesis('affine_calibration', 'Combined scale + offset discrepancy', (i) => [1, yExp[i]], 2,
      'Discrepancy combines a multiplicative scale factor and an additive zero-point offset.'),
    evalHypothesis('linear_drift', 'Time/coordinate-dependent linear drift', (i) => [1, z[i], yExp[i]], 3,
      'Discrepancy grows linearly across the independent coordinate (sensor drift, unmodeled constant force/rate, or clock rate mismatch).'),
    evalHypothesis('nonlinear_divergence', 'Nonlinear / unmodeled dynamics divergence', (i) => [1, z[i], z[i] * z[i], yExp[i]], 4,
      'Residual exhibits curvature across the coordinate domain, suggesting unmodeled damping, restoring nonlinearity, or missing governing term.')
  ].filter(Boolean);

  candidates.sort((a, b) => a.bic - b.bic);
  const best = candidates[0];
  const competitive = candidates.filter(c => c.bic <= best.bic + 4 || c.holdoutRMSE <= best.holdoutRMSE * 1.12);
  const ambiguous = competitive.length > 1;

  // Recommend where an additional measurement best distinguishes top two hypotheses
  let recommendedMeasurement = {
    reason: 'Collect an independent calibration reference or extend the observation domain.',
    targetCoordinate: xs.at(-1) + span * 0.25
  };
  if (competitive.length >= 2) {
    const h1 = competitive[0], h2 = competitive[1];
    let maxDiff = -1, bestX = xs[0];
    for (let i = 0; i < n; i++) {
      const d = Math.abs(h1.predicted[i] - h2.predicted[i]);
      if (d > maxDiff) { maxDiff = d; bestX = xs[i]; }
    }
    recommendedMeasurement = {
      distinguishes: [h1.id, h2.id],
      maxInDomainSeparation: maxDiff,
      suggestedCoordinate: maxDiff < baseline.rmse * 0.2 ? xs.at(-1) + span * 0.5 : bestX,
      reason: maxDiff < baseline.rmse * 0.2
        ? `Top hypotheses (${h1.id} vs ${h2.id}) are nearly indistinguishable on the current domain; extend measurements beyond x = ${Number(xs.at(-1).toPrecision(5))} or perform independent calibration.`
        : `Greatest divergence between ${h1.id} and ${h2.id} occurs near x = ${Number(bestX.toPrecision(5))}; acquire higher-precision replicates there.`
    };
  }

  return {
    observedCount: n,
    baselineMetrics: baseline,
    residualAutocorrelationDW: dw,
    structuredDiscrepancyDetected: dw < 1.3 || dw > 2.7 || best.id !== 'nominal_noise',
    ambiguous,
    leadingHypothesis: best.id,
    competitiveHypotheses: competitive.map(c => c.id),
    hypotheses: candidates.map(({ predicted, ...rest }) => rest),
    recommendedMeasurement,
    epistemicNote: ambiguous
      ? 'Multiple discrepancy hypotheses are statistically competitive on the supplied data; no unique physical fault is claimed.'
      : 'Leading hypothesis is supported by parsimony (BIC) and held-out error, not proven as unique physical cause.',
    limitations: [
      'BIC uses a numerical MSE floor relative to the variance of the input signals; this floor is not a measurement uncertainty estimate.',
      'Tests general mathematical discrepancy families; cannot prove physical root cause without independent experimental intervention.'
    ]
  };
}

function rdSceneCompareObservation(a) {
  const sim = rdSimulateScene({ scene: a.scene, durationSeconds: a.durationSeconds, stepSeconds: a.stepSeconds, maxSamples: 500 });
  const axis = ['x', 'y', 'z'].indexOf(a.axis || 'y');
  if (axis < 0) throw Error('axis must be "x", "y", or "z"');
  const expected = sim.rows.map(r => [r[0], r[axis + 1]]);
  const diagnosis = rdDiagnoseDiscrepancy({ observed: a.observed, expected });
  return {
    sceneId: sim.sceneId,
    primaryEntityId: sim.primaryEntityId,
    axis: a.axis || 'y',
    simulationDiagnostics: sim.diagnostics,
    diagnosis
  };
}

rd7Register('diagnose.discrepancy', 'Diagnose systematic discrepancies between observed and expected series across competing structural hypotheses without a hardcoded fault catalog.', {
  observed: [[0, 1.5], [1, 3.5], [2, 5.5], [3, 7.5], [4, 9.5], [5, 11.5], [6, 13.5], [7, 15.5]],
  expected: [[0, 1.0], [1, 3.0], [2, 5.0], [3, 7.0], [4, 9.0], [5, 11.0], [6, 13.0], [7, 15.0]]
}, rdDiagnoseDiscrepancy);

rd7Register('scene.compareObservation', 'Simulate an rdbg.scene.v1 physical model and run generalized discrepancy diagnosis against measured observations.', {
  scene: { name: 'Free Fall', entities: [{ id: 'ball', pose: { position: [0, 10, 0] }, dynamics: { mass: 1, velocity: [0, 0, 0] } }] },
  durationSeconds: 1,
  stepSeconds: 0.01,
  axis: 'y',
  observed: [[0, 10], [0.2, 9.8], [0.4, 9.2], [0.6, 8.2], [0.8, 6.8], [1.0, 5.1]]
}, rdSceneCompareObservation);
