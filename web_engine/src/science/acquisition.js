// Phase 10: explicit, reversible acquisition normalization and provenance.
const rd10Cols = ['time_s', 'accel_including_gravity_x_m_s2', 'accel_including_gravity_y_m_s2', 'accel_including_gravity_z_m_s2', 'gyro_x_rad_s', 'gyro_y_rad_s', 'gyro_z_rad_s', 'linear_accel_x_m_s2', 'linear_accel_y_m_s2', 'linear_accel_z_m_s2'];
function rd10Stats(v) {
  const n = v.length;
  if (!n) return {
    n: 0
  };
  const sorted = v.slice().sort((a, b) => a - b),
    mean = v.reduce((s, x) => s + x / n, 0);
  return {
    n,
    min: sorted[0],
    max: sorted.at(-1),
    mean,
    median: (sorted[Math.floor((n - 1) / 2)] + sorted[Math.ceil((n - 1) / 2)]) / 2,
    standardDeviation: Math.sqrt(v.reduce((s, x) => s + (x - mean) ** 2 / n, 0))
  };
}
function rd10Normalize(m) {
  if (m?.schema !== 'rdbg.recording-acquisition.v1' || !Array.isArray(m.sensorSamples) || m.sensorSamples.length > 100000) throw Error('Expected a supported acquisition manifest (up to 100000 events)');
  const finite = x => Number.isFinite(x) ? x : null;
  let last = -Infinity,
    invalidTime = 0,
    nonIncreasing = 0,
    unsupportedSource = 0;
  const rows = [];
  for (const s of m.sensorSamples) {
    if (!s || s.source !== 'devicemotion') {
      unsupportedSource++;
      continue;
    }
    if (!Number.isFinite(s.t) || s.t < 0) {
      invalidTime++;
      continue;
    }
    if (s.t <= last) {
      nonIncreasing++;
      continue;
    }
    last = s.t;
    rows.push([s.t, ...[s.x, s.y, s.z].map(finite), ...[s.rx, s.ry, s.rz].map(x => Number.isFinite(x) ? x * Math.PI / 180 : null), ...[s.lx, s.ly, s.lz].map(finite)]);
  }
  const intervals = rows.slice(1).map((r, i) => r[0] - rows[i][0]),
    dt = rd10Stats(intervals),
    acc = rows.filter(r => r.slice(1, 4).every(Number.isFinite)).map(r => Math.hypot(...r.slice(1, 4))),
    gyro = rows.filter(r => r.slice(4, 7).every(Number.isFinite)).map(r => Math.hypot(...r.slice(4, 7)));
  const duration = rows.length > 1 ? rows.at(-1)[0] - rows[0][0] : null;
  const safeSettings = (Array.isArray(m.settings) ? m.settings : []).slice(0, 4).map(t => ({
    kind: t.kind,
    settings: Object.fromEntries(Object.entries(t.settings || {}).filter(([k]) => !['deviceId', 'groupId', 'label'].includes(k)))
  }));
  return {
    columns: rd10Cols,
    rows,
    summary: {
      receivedEvents: m.sensorSamples.length,
      retainedEvents: rows.length,
      invalidTime,
      nonIncreasing,
      unsupportedSource,
      firstTime: rows[0]?.[0] ?? null,
      lastTime: rows.at(-1)?.[0] ?? null,
      durationSeconds: duration,
      meanSamplingHz: duration ? (rows.length - 1) / duration : null,
      intervalSeconds: dt,
      gapsOver50ms: intervals.filter(t => t > .05).length,
      accelerationMagnitude: rd10Stats(acc),
      angularSpeedRadS: rd10Stats(gyro),
      validByColumn: Object.fromEntries(rd10Cols.map((c, i) => [c, rows.filter(r => Number.isFinite(r[i])).length])),
      cameraAudioSettings: safeSettings,
      sourceVideoId: m.sourceAssetId ?? null,
      sensorTimeBasis: m.sensorTimeBasis ?? 'unspecified',
      videoTimeBasis: m.videoTimeBasis ?? 'unspecified',
      truncated: m.truncated ?? null
    },
    limitations: ['DeviceMotion beta/gamma/alpha mapped to x/y/z rotation rates; degrees/s converted to radians/s. Browser delivery is not hardware sampling.', 'Acceleration including gravity is not linear acceleration. Missing channels stay null.', 'No exact frame synchronization, absolute position, calibrated focus distance or absolute orientation inferred.']
  };
}
async function rd10Manifest(c, choices, packet) {
  const asset = rd8Get(c.args.assetId, c, choices, packet);
  if (asset.blob.size > 20 * 1024 * 1024) throw Error('Acquisition manifest too large');
  const m = JSON.parse(await asset.blob.text());
  if (m.projectId !== packet.projectId) throw Error('Acquisition manifest belongs to another project');
  const n = rd10Normalize(m);
  return {
    n,
    m,
    provenance: {
      sourceAssetId: asset.id,
      sourceVideoId: m.sourceAssetId ?? null,
      sha256: await rd8Hash(asset),
      normalization: 'rdbg.devicemotion.si.v1'
    }
  };
}
function rd10Resample(a) {
  const rows = rdArray(a.rows, 2, 5000, 'rows').map(r => {
    if (!Array.isArray(r) || r.length !== 2 || !Number.isFinite(r[0]) || !(r[1] === null || Number.isFinite(r[1]))) throw Error('Expected [seconds,value or null]');
    return r;
  });
  if (rows.some((r, i) => i && r[0] <= rows[i - 1][0])) throw Error('Times must strictly increase');
  const dt = rdPositive(a.stepSeconds, 'step');
  const gap = rdPositive(a.maxGapSeconds ?? .05, 'max gap');
  const start = rows[0][0], end = rows.at(-1)[0];
  const steps = (end - start) / dt;
  if (steps >= 5000) throw Error('Resampling budget exceeded');
  const nearest = Math.round(steps);
  const onGrid = Math.abs(steps - nearest) <= 4 * Number.EPSILON * Math.max(1, steps);
  const count = (onGrid ? nearest : Math.floor(steps)) + 1;
  if (count > 5000) throw Error('Resampling budget exceeded');
  const out = [];
  let j = 0;
  for (let i = 0; i < count; i++) {
    const t = i > 0 && onGrid && i === nearest ? end : start + i * dt;
    while (j < rows.length - 2 && rows[j + 1][0] < t) j++;
    const [x, y] = rows[j],
      [z, w] = rows[j + 1];
    let value = null;
    const tolerance = Math.min(dt, z - x) / 4;
    const roundoff = 4 * Number.EPSILON * Math.max(Math.abs(t), Math.abs(x), Math.abs(z));
    if (Math.abs(t - x) <= Math.min(tolerance, roundoff)) value = y;
    else if (Math.abs(t - z) <= Math.min(tolerance, roundoff)) value = w;
    else if (t > x && t < z && z - x <= gap + roundoff && Number.isFinite(y) && Number.isFinite(w)) value = y + (w - y) * (t - x) / (z - x);
    out.push([t, value]);
  }
  return {
    columns: ['time_s', 'value'],
    rows: out,
    missing: out.filter(r => r[1] === null).length,
    limitations: ['Linear interpolation only within permitted bracketing gaps; no extrapolation or anti-alias filter.']
  };
}
function rd10Residual(a) {
  const r = rdArray(a.rows, 2, 5000, 'observed/predicted rows').map(r => rdVector(r, 3));
  return {
    metrics: rd7Metrics(r.map(x => x[1]), r.map(x => x[2])),
    columns: ['x', 'residual_predicted_minus_observed'],
    rows: r.map(x => [x[0], x[2] - x[1]]),
    limitations: ['Argument-based comparison; does not independently establish provenance or measurement accuracy.']
  };
}
rd7Register('data.resample', 'Resample an ordered scalar time series with explicit missing values and maximum gap; no extrapolation.', {
  rows: [[0, 0], [.1, 1], [.2, 2]],
  stepSeconds: .05,
  maxGapSeconds: .11
}, rd10Resample);
rd7Register('data.residuals', 'Compute residual series and quantitative agreement for supplied [x,observed,predicted] triples.', {
  rows: [[0, 2, 2.1], [1, 4, 3.9]]
}, rd10Residual);
for (const [name, desc, example] of [['asset.acquisitionSummary', 'Inspect original recording companion: timing jitter, missing channels, gravity and angular-speed statistics, sanitized camera/audio settings and video linkage.', {
  assetId: 'acquisition JSON'
}], ['asset.acquisitionSeries', 'Extract an original acquisition channel in explicit SI units and optionally resample without bridging missing data. Column must be from acquisition summary.', {
  assetId: 'acquisition JSON',
  column: 'gyro_x_rad_s'
}], ['asset.acquisitionOrientation', 'Estimate relative quaternion attitude from directly linked browser samples. Initial orientation must be known or explicitly assumed; no absolute yaw, position or exact camera timing.', {
  assetId: 'acquisition JSON',
  initialQuaternion: [1, 0, 0, 0],
  tiltGain: 0,
  maxGapSeconds: .05
}]]) rd7Register(name, desc, example, () => {
  throw Error('Requires selected original evidence');
});
rd7Register('research.crossref', 'Search scholarly bibliographic metadata by non-sensitive topic; only when research consent is enabled. Titles/DOIs are not full text or proof.', {
  query: 'measurement uncertainty pendulum experiment'
}, () => {
  throw Error('Requires authorized research connection');
});
async function rdAcquisition(c, choices, packet) {
  let result;
  const {
    n,
    provenance
  } = await rd10Manifest(c, choices, packet);
  if (c.tool === 'asset.acquisitionSummary') result = {
    ...n.summary,
    columns: n.columns,
    limitations: n.limitations,
    provenance
  };else if (c.tool === 'asset.acquisitionSeries') {
    const i = n.columns.indexOf(c.args.column);
    if (i <= 0) throw Error('Unknown acquisition channel');
    if (n.rows.length > 5000) throw Error('Select a bounded recording segment (5000 event limit)');
    const rows = n.rows.map(r => [r[0], r[i]]);
    result = {
      ...(c.args.stepSeconds == null ? {
        rows,
        missing: rows.filter(r => r[1] === null).length
      } : rd10Resample({
        rows,
        stepSeconds: c.args.stepSeconds,
        maxGapSeconds: c.args.maxGapSeconds
      })),
      columns: ['time_s', c.args.column],
      provenance,
      limitations: n.limitations
    };
  } else {
    if (!Array.isArray(c.args.initialQuaternion)) throw Error('Supply known or explicitly assumed initial quaternion');
    const rows = n.rows.filter(r => r.slice(1, 7).every(Number.isFinite));
    if (rows.length !== n.rows.length || n.summary.invalidTime || n.summary.nonIncreasing) throw Error('Incomplete or nonmonotonic sensor data; do not silently integrate gaps');
    const gap = rdPositive(c.args.maxGapSeconds ?? .05, 'max gap');
    if (gap > .2 || rows.some((r, i) => i && r[0] - rows[i - 1][0] > gap)) throw Error('Sensor timing gap exceeds selected tolerance');
    result = {
      ...rd7Attitude({
        samples: rows.map(r => [r[0], ...r.slice(4, 7), ...r.slice(1, 4)]),
        initialQuaternion: c.args.initialQuaternion,
        tiltGain: c.args.tiltGain ?? 0
      }),
      provenance,
      initialAttitude: 'user/model supplied; not independently verified',
      limitations: [...n.limitations, 'Uncalibrated gyro bias and yaw drift remain; no camera-to-body calibration.']
    };
  }
  return result;
}
async function rdEvidenceSummary(a) {
  const e = await rdEvidence(a);
  if (/\.acquisition\.json$/i.test(a.name || '') && a.blob?.size <= 20 * 1024 * 1024) {
    try {
      const n = rd10Normalize(JSON.parse(await a.blob.text()));
      delete e.text;
      e.acquisition = n.summary;
      e.acquisitionColumns = n.columns;
      e.contentStatus = 'Structured sensor summary supplied; full original accessible to local acquisition tools.';
    } catch (err) {
      delete e.text;
      e.readError = String(err);
    }
  }
  return e;
}
;
function rdCsv(columns, rows) {
  const cell = v => {
    if (v === null || v === undefined) return '';
    let s = String(v);
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return '"' + s.replaceAll('"', '""') + '"';
  };
  return [columns, ...rows].map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
;
