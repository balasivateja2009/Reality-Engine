'use strict';

/* Frozen, supervised neural request router and deterministic measurement contract.
 * No network, private training data, executable generated code, or LLM claim. */
const RDRequest = (() => {
  const M = globalThis.RDRequestModel;
  function classify(q) {
    const s = (String(q).slice(0, 4096).toLowerCase().match(/[a-z0-9]+/g) || []).join(' '),
      w = s.split(' ').filter(Boolean),
      features = [...w.map(x => 'w:' + x), ...w.slice(1).map((x, i) => 'b:' + w[i] + ' ' + x)];
    for (let i = 0; i < s.length - 2; i++) features.push('c:' + s.slice(i, i + 3));
    const counts = new Map();
    for (const k of features) {
      const j = M.vocabulary[k];
      if (Number.isInteger(j)) counts.set(j, (counts.get(j) || 0) + 1);
    }
    const entries = [...counts].map(([j, n]) => [j, (1 + Math.log(n)) * M.idf[j]]),
      norm = Math.hypot(...entries.map(x => x[1])) || 1,
      h = M.b1.slice();
    for (const [j, v] of entries) for (let k = 0; k < h.length; k++) h[k] += v / norm * M.w1[j][k];
    const z = M.b2.slice();
    for (let j = 0; j < h.length; j++) for (let k = 0; k < z.length; k++) z[k] += Math.max(0, h[j]) * M.w2[j][k];
    const max = Math.max(...z),
      p = z.map(x => Math.exp(x - max)),
      sum = p.reduce((a, b) => a + b, 0);
    return p.map((x, i) => ({
      label: M.labels[i],
      score: x / sum
    })).sort((a, b) => b.score - a.score);
  }
  const quantities = new Set(['speed', 'velocity', 'acceleration', 'acceleration_components', 'tangential_acceleration', 'position', 'path', 'distance', 'displacement', 'duration']);
  const labels = {
    speed: 'Speed magnitude',
    velocity: 'Velocity components',
    acceleration: 'Acceleration magnitude',
    acceleration_components: 'Acceleration components',
    tangential_acceleration: 'Rate of change of speed',
    position: 'Position components',
    path: 'Spatial trajectory',
    distance: 'Observed path length',
    displacement: 'Net displacement',
    duration: 'Recording duration',
    head: 'Face-region motion',
    body: 'Body motion'
  };
  function plan(q, types = [], prior = null) {
    const raw = String(q),
      s = raw.toLowerCase().replace(/[_−]/g, ' '),
      pred = classify(raw),
      top = pred[0],
      video = types.some(t => /video/.test(t));
    const graph = /\b(graph|plot|chart|curve|versus|vs\.?|over time|as a function of time|against time|time series|draw|visuali[sz]e)\b/.test(s),
      csv = /\b(csv|table|tabulate|spreadsheet|data points|export)\b/.test(s),
      explicitExplanation = /\b(explain|why|derive|how does|meaning|define|proof)\b/.test(s),
      specificTime = s.match(/\b(?:at\s+(?:t\s*=\s*)?|t\s*=\s*)(\d+(?:\.\d+)?)\s*(?:seconds?|s\b)/),
      metricRequested = /(?:\bm\s*\/\s*s\b|\bmeters? per second\b|\bmetres? per second\b|\bkm\s*\/\s*h\b|\b(?:meters?|metres?|centimeters?|centimetres?)\b)/.test(s),
      mean = /\b(average|mean)\b/.test(s),
      maximum = /\b(maximum|max|peak|fastest|highest)\b/.test(s),
      minimum = /\b(minimum|min|slowest|lowest)\b/.test(s),
      only = /\b(only|just|nothing else)\b/.test(s);
    let target = /\b(hand|hands|arm|arms|leg|legs|foot|feet|finger|fingers|eyes|eye|neck|shoulder|shoulders|torso)\b/.test(s) ? 'bodypart' : /\b(head|face|facial)\b/.test(s) ? 'head' : /\b(person|human|body|posture|gesture|sitting|standing|walking)\b/.test(s) ? 'body' : 'candidate';
    const identity = /\b(who is|whose face|what is (?:his|her|their) name|identify (?:the|this|that) person|recognize (?:the|this|that) person)\b/.test(s);
    let kind = null;
    const sqrt = /\b(?:sqrt|square root|root over|root of|root)\b|√/.test(s),
      vx = /\bv\s*x\b/.test(s),
      vy = /\bv\s*y\b/.test(s),
      ax = /\ba\s*x\b/.test(s),
      ay = /\ba\s*y\b/.test(s),
      magnitude = /\b(magnitude|resultant|overall|scalar|norm|hypotenuse)\b/.test(s) || sqrt,
      accel = /\b(acceleration|accelerations|accelerate)\b/.test(s),
      vel = /\b(velocity|velocities)\b/.test(s),
      speed = /\b(speed|speeds|fast|quickly|pace)\b/.test(s),
      components = /\b(components?|horizontal|vertical|signed|vector|x and y)\b/.test(s);
    if (identity) return {
      kind: 'identity_unsupported',
      focus: true,
      target,
      graph: false,
      csv: false,
      neural: top
    };
    if (/\b(?:rate of change of speed|how (?:fast|quickly) (?:does |is )?(?:the |its )?speed change[s]?|tangential acceleration)\b/.test(s)) kind = 'tangential_acceleration';else if (/\b(?:rate of change of velocity|how (?:fast|quickly) (?:does |is )?(?:the |its )?velocity change[s]?)\b/.test(s)) kind = 'acceleration';else if ((sqrt || magnitude) && vx && vy) kind = 'speed';else if ((sqrt || magnitude) && ax && ay) kind = 'acceleration';else if (accel) kind = components && !magnitude ? 'acceleration_components' : 'acceleration';else if (speed || vel && magnitude) kind = 'speed';else if (vel || vx || vy) kind = 'velocity';else if (ax || ay) kind = 'acceleration_components';else if (/\b(net displacement|displacement|start(?:ing)? point to (?:the )?end)\b/.test(s) && (!graph || /\b(net|magnitude|overall|resultant)\b/.test(s))) kind = 'displacement';else if (/\b(distance|path length|how far|length of (?:the )?(?:path|route))\b/.test(s) && !/\b(3d|depth|size)\b/.test(s)) kind = 'distance';else if (/\b(trajectory|spatial path|trace of|locus|route across|y against x)\b/.test(s)) kind = 'path';else if (/\b(position|coordinates|location|displacement)\b/.test(s)) kind = 'position';else if (/\b(duration|runtime|how long (?:is|does|was))\b/.test(s)) kind = 'duration';
    const broad = /\b(derive|predict|forecast|governing|force|energy|random|damping|slip|hamiltonian|quantum|stereo|depth|probability|frequency|frequencies|spectrum)\b/.test(s);
    const standaloneConcept = /^(?:what (?:is|are)|define|explain|teach me)\s+(?:the (?:concept|meaning|definition) of )?(?:speed|velocity|acceleration|displacement|distance|position)\s*\??$/i.test(raw.trim());
    if (standaloneConcept && !video) kind = null;
    if (!kind && video && quantities.has(top.label) && top.score >= .75 && top.score - pred[1].score >= .35 && !broad) kind = top.label;
    if (!prior && /^(?:now )?(?:plot it|show (?:me )?(?:the )?graph|give (?:me )?(?:the )?csv|make it a table)\s*[?.!]?$/i.test(raw.trim())) kind = null;
    if (!kind && target === 'head') kind = 'head';
    if (!kind && (target === 'body' || target === 'bodypart')) kind = 'body';
    const multiple = /\b(?:and|also)\s+(?:show|plot|calculate|find|give|explain|derive|predict|determine|estimate)\b/.test(s) && broad;
    const previous = prior?.presentation?.requestPlan;
    if (previous?.kind && quantities.has(previous.kind) && /^(?:now )?(?:plot it|show (?:me )?(?:the )?graph|give (?:me )?(?:the )?csv|make it a table|what is (?:its|the) (?:maximum|minimum|average)|at \d)/i.test(raw.trim())) {
      kind = previous.kind;
      target = previous.target || target;
    }
    return {
      kind,
      focus: !!kind && video && !multiple && (!broad || graph || only || target !== 'candidate'),
      target,
      graph: graph || !mean && !maximum && !minimum && !specificTime && ['speed', 'velocity', 'acceleration', 'acceleration_components', 'tangential_acceleration', 'position', 'path', 'head', 'body'].includes(kind),
      csv,
      explicitExplanation,
      mean,
      maximum,
      minimum,
      only,
      time: specificTime ? +specificTime[1] : null,
      metricRequested,
      neural: top,
      model: 'Frozen supervised 58,292-parameter neural router + explicit quantities and output constraints',
      label: labels[kind] || kind
    };
  }
  function gapSeries(rows, derived, dt) {
    const result = [];
    let previous = null;
    for (const r of derived) {
      if (previous !== null && r[0] - previous > 1.6 * dt) result.push([(r[0] + previous) / 2, ...r.slice(1).map(() => null)]);
      result.push(r);
      previous = r[0];
    }
    return result;
  }
  const fmt = (x, n = 4) => Number.isFinite(x) ? Number(x.toPrecision(n)).toString() : 'unavailable';
  function meanWeighted(rows, dt) {
    let integral = 0,
      time = 0;
    for (let i = 1; i < rows.length; i++) {
      const a = rows[i - 1],
        b = rows[i],
        h = b[0] - a[0];
      if (Number.isFinite(a[1]) && Number.isFinite(b[1]) && h > 0 && h <= 1.6 * dt) {
        integral += h * (a[1] + b[1]) / 2;
        time += h;
      }
    }
    return time ? {
      value: integral / time,
      time
    } : null;
  }
  function atTime(rows, t, dt) {
    for (let i = 0; i < rows.length; i++) {
      const a = rows[i],
        b = rows[i + 1];
      if (Math.abs(a[0] - t) < 1e-8 && a.slice(1).every(Number.isFinite)) return a.slice(1);
      if (b && a[0] < t && t < b[0] && b[0] - a[0] <= 1.6 * dt && a.slice(1).every(Number.isFinite) && b.slice(1).every(Number.isFinite)) return a.slice(1).map((x, j) => x + (b[j + 1] - x) * (t - a[0]) / (b[0] - a[0]));
    }
    return null;
  }
  function headRows(r) {
    const g = r.visualRegions?.recurringRegions || [];
    if (g.length !== 1 || g[0].samples.length < 3) return null;
    const sx = r.originalWidth / r.analysisWidth,
      sy = r.originalHeight / r.analysisHeight;
    if (!(sx > 0 && sy > 0)) return null;
    const samples = g[0].samples,
      byTime = new Map(samples.map(s => [s.t, s.box]));
    const times = r.visualRegions.sampleTimes || samples.map(s => s.t);
    return times.map(t => {
      const b = byTime.get(t);
      return b ? [t, (b[0] + b[2] / 2) * sx, (b[1] + b[3] / 2) * sy] : [t, null, null];
    });
  }
  function series(r, p) {
    let rows = r.rows || [],
      d = r.derivativeRows || [],
      dt = r.medianSampleIntervalSeconds || .1,
      head = false;
    if (p.target === 'head' || p.kind === 'head') {
      rows = headRows(r);
      head = true;
      if (!rows) return null;
      const diffs = rows.slice(1).map((v, i) => v[0] - rows[i][0]).sort((a, b) => a - b);
      dt = diffs[Math.floor(diffs.length / 2)] || 1;
      d = [];
      for (let i = 1; i < rows.length; i++) {
        const a = rows[i - 1],
          b = rows[i];
        if (a.slice(1).every(Number.isFinite) && b.slice(1).every(Number.isFinite) && b[0] - a[0] > 0 && b[0] - a[0] <= 1.6 * dt) d.push([(a[0] + b[0]) / 2, (b[1] - a[1]) / (b[0] - a[0]), (b[2] - a[2]) / (b[0] - a[0]), null, null]);
      }
    }
    const kind = p.kind === 'head' ? 'position' : p.kind;
    let points = [],
      columns = [],
      unit = '',
      method = '';
    if (kind === 'speed') {
      points = d.map(v => [v[0], Number.isFinite(v[1]) && Number.isFinite(v[2]) ? Math.hypot(v[1], v[2]) : null]);
      columns = ['time_s', 'speed_px_s'];
      unit = 'px/s';
      method = head ? 'Finite differences between adjacent face-region detections, plotted at interval midpoints.' : 'Speed magnitude from local cubic velocity estimates: v = √(vₓ² + vᵧ²).';
    } else if (kind === 'velocity') {
      points = d.map(v => v.slice(0, 3));
      columns = ['time_s', 'vx_px_s', 'vy_px_s'];
      unit = 'px/s';
      method = head ? 'Adjacent face-region center differences.' : 'Local cubic derivatives of measured x and y coordinates.';
    } else if (kind === 'tangential_acceleration') {
      points = d.map(v => {
        const n = Math.hypot(v[1], v[2]);
        return [v[0], v.slice(1, 5).every(Number.isFinite) && n > 1e-8 ? (v[1] * v[3] + v[2] * v[4]) / n : null];
      });
      columns = ['time_s', 'speed_derivative_px_s2'];
      unit = 'px/s²';
      method = 'Rate of change of speed: (vₓaₓ + vᵧaᵧ)/|v|. This is not acceleration magnitude; zero-speed points are undefined.';
    } else if (kind === 'acceleration' || kind === 'acceleration_components') {
      points = d.map(v => kind === 'acceleration' ? [v[0], Number.isFinite(v[3]) && Number.isFinite(v[4]) ? Math.hypot(v[3], v[4]) : null] : [v[0], v[3], v[4]]);
      columns = kind === 'acceleration' ? ['time_s', 'acceleration_px_s2'] : ['time_s', 'ax_px_s2', 'ay_px_s2'];
      unit = 'px/s²';
      method = 'Second derivatives of local cubic coordinate fits; noise is amplified.';
    } else if (kind === 'distance' || kind === 'displacement') {
      const first = rows.find(v => v.slice(1, 3).every(Number.isFinite));
      if (!first) return null;
      let distance = 0;
      points = rows.map((v, i) => {
        if (!v.slice(1, 3).every(Number.isFinite)) return [v[0], null];
        if (kind === 'displacement') return [v[0], Math.hypot(v[1] - first[1], v[2] - first[2])];
        const a = rows[i - 1];
        if (a && a.slice(1, 3).every(Number.isFinite) && v[0] - a[0] <= 1.6 * dt) distance += Math.hypot(v[1] - a[1], v[2] - a[2]);
        return [v[0], distance];
      });
      columns = ['time_s', kind === 'distance' ? 'observed_path_px' : 'net_displacement_px'];
      unit = 'px';
      method = kind === 'distance' ? 'Cumulative path over adjacent valid samples only. Unobserved gaps add no measured distance.' : 'Distance from the first accepted image-plane position, not total distance traveled.';
    } else if (kind === 'position' || kind === 'path') {
      points = rows.map(v => v.slice(0, 3));
      columns = ['time_s', 'x_px', 'y_px'];
      unit = 'px';
      method = head ? 'Centers of repeated face-like detection boxes, not head rotation or anatomical landmarks.' : 'Measured candidate centroid in original-resolution image coordinates.';
    } else return null;
    points = gapSeries(rows, points, dt);
    if (!points.some(v => v.slice(1).every(Number.isFinite))) return null;
    return {
      points,
      columns,
      unit,
      method,
      dt,
      kind,
      head
    };
  }
  function compose(choices, q, m, prior, assess, clean) {
    const p = plan(q, choices.map(a => a.type), prior);
    if (!p.focus && p.kind !== 'identity_unsupported') return null;
    const sections = [],
      missing = [],
      limitations = [],
      primaryPlots = [];
    const add = (title, paragraphs = [], metrics = []) => sections.push({
      title,
      paragraphs: paragraphs.filter(Boolean),
      metrics
    });
    const metric = (label, value, unit) => ({
      label,
      value: fmt(value),
      unit
    });
    const sources = m.results.filter(x => x.tool === 'auto.motion' && x.result);
    const byId = new Map(choices.map(a => [a.id, a.name]));
    if (p.kind === 'identity_unsupported') {
      add('Identity cannot be determined', ['I can analyze visible motion and regions, but cannot identify a real person from a recording.']);
      missing.push('Identity recognition is not supported.');
    } else if (!sources.length) {
      add('Measurement unavailable', ['No usable video measurements were obtained.']);
      missing.push('Attach a decodable video or inspect the full report for the error.');
    }
    for (const x of p.kind === 'identity_unsupported' ? [] : sources) {
      const r = x.result,
        a = assess(r, q);
      r.reasoningAssessment = a;
      const name = byId.get(x.evidenceIds?.[0]) || 'Video',
        heading = sources.length > 1 ? ` · ${name}` : '';
      if (p.kind === 'duration') {
        add('Recording duration' + heading, [], [metric('Duration', r.durationSeconds, 's')]);
        continue;
      }
      if (p.target === 'body' || p.target === 'bodypart' || p.kind === 'body') {
        add('Visible movement' + heading, [r.visualRegions?.recurringRegions?.length ? 'Repeated face-like regions were located. That does not establish whole-body motion or the movement of individual limbs.' : 'Changing image regions were measured, but body landmarks were not identified.']);
        missing.push('A trained body-landmark or pose model is required for the requested body or limb measurement.');
        continue;
      }
      const isHead = p.target === 'head' || p.kind === 'head';
      if (!isHead && !a.candidateUsable) {
        add('Reliable measurement unavailable' + heading, ['The candidate trajectory does not reliably represent the intended moving subject. Inspect the replay or provide clearer evidence.']);
        missing.push(...a.reasons);
        continue;
      }
      if (p.metricRequested) limitations.push('No calibrated physical scale was established. The following quantities are image-plane pixels, not metres.');
      if (isHead) {
        limitations.push('Detection-box movement is an approximation to visible face-region center movement; it is not a measurement of head rotation or 3D position. Camera movement is not separated for these detections.');
        if (/\b(tilt|turn|rotat|angle|yaw|pitch|roll)\w*\b/i.test(q)) {
          missing.push('Head orientation angles require a landmark/pose model and appropriate geometry.');
          if (/\b(angle|yaw|pitch|roll|degrees|radians|angular)\b/i.test(q)) {
            add('Head orientation unavailable' + heading, ['The face-region detector does not measure the requested orientation angle.']);
            continue;
          }
        }
      } else limitations.push(r.registration ? 'Image-plane coordinates use conditional 2D translation compensation, not full 3D camera correction.' : 'Image-plane pixels; camera motion is not removed.');
      if ((p.kind === 'distance' || p.kind === 'displacement') && !p.graph && !p.csv && p.time === null) {
        const rows = isHead ? headRows(r) : r.rows;
        if (!rows) {
          missing.push('No recurring face-region track.');
          continue;
        }
        const valid = rows.filter(v => v.slice(1, 3).every(Number.isFinite));
        if (valid.length < 2) {
          missing.push('Fewer than two reliable positions.');
          continue;
        }
        if (p.kind === 'distance') {
          let path = 0,
            n = 0;
          for (let i = 1; i < rows.length; i++) if (rows[i - 1].slice(1, 3).every(Number.isFinite) && rows[i].slice(1, 3).every(Number.isFinite)) {
            path += Math.hypot(rows[i][1] - rows[i - 1][1], rows[i][2] - rows[i - 1][2]);
            n++;
          }
          if (!n) {
            missing.push('No adjacent valid positions.');
            continue;
          }
          add('Observed path length' + heading, ['Sum of adjacent measured image-plane displacements; gaps are excluded.'], [metric('Observed distance', path, 'px')]);
        } else {
          const first = valid[0],
            last = valid.at(-1),
            dx = last[1] - first[1],
            dy = last[2] - first[2];
          add('Net displacement' + heading, [`From ${fmt(first[0])} s to ${fmt(last[0])} s, not the total path length.`], [metric('Magnitude', Math.hypot(dx, dy), 'px'), metric('Δx', dx, 'px'), metric('Δy', dy, 'px')]);
        }
        continue;
      }
      const s = series(r, p);
      if (!s) {
        add('Measurement unavailable' + heading, [isHead ? 'There are not enough repeated face-region detections for this measurement.' : 'There are too few contiguous samples to estimate the requested derivatives.']);
        missing.push('Insufficient valid contiguous measurement samples.');
        continue;
      }
      const valid = s.points.filter(v => v.slice(1).every(Number.isFinite)),
        scalar = valid[0]?.length === 2,
        metrics = [];
      if (p.time !== null) {
        const v = atTime(s.points, p.time, s.dt);
        if (v) for (let i = 0; i < v.length; i++) metrics.push(metric(`${p.time} s · ${s.columns[i + 1]}`, v[i], s.unit));else missing.push(`No supported estimate at ${p.time} s (outside the sample interval or inside a gap).`);
      }
      if (scalar) {
        if (p.maximum) {
          const v = valid.reduce((a, b) => a[1] >= b[1] ? a : b);
          metrics.push(metric('Maximum sampled value', v[1], s.unit), metric('Time', v[0], 's'));
        }
        if (p.minimum) {
          const v = valid.reduce((a, b) => a[1] <= b[1] ? a : b);
          metrics.push(metric('Minimum sampled value', v[1], s.unit), metric('Time', v[0], 's'));
        }
        if (p.mean) {
          const v = meanWeighted(s.points, s.dt);
          if (v) metrics.push(metric('Time-weighted mean', v.value, s.unit));else missing.push('Insufficient contiguous samples for a time-weighted mean.');
        }
      } else if (p.mean || p.minimum || p.maximum) missing.push('Specify a component or its magnitude for a scalar summary.');
      const title = p.kind === 'head' ? 'Face-region center vs time' : p.kind === 'path' ? 'Candidate spatial trajectory' : p.graph ? `${p.label} vs time (${s.unit})` : p.label;
      add(title + heading, [s.method, isHead ? 'The graph refers to a face-like region, not verified head pose.' : null, p.metricRequested ? 'A physical-unit result needs spatial calibration.' : null], metrics);
      if (p.graph || p.csv) primaryPlots.push({
        title: title + heading,
        points: s.points,
        columns: s.columns,
        kind: p.kind === 'path' ? 'xy' : 'time',
        showGraph: p.graph,
        unit: s.unit,
        evidenceId: x.evidenceIds?.[0]
      });
      if (p.graph && valid.length < 2) missing.push('Fewer than two usable values for a graph.');
      if (!p.graph && !p.csv && !metrics.length) missing.push('No requested numerical summary could be calculated.');
      if (p.kind === 'speed' || p.kind === 'velocity' || p.kind.startsWith('acceleration') || p.kind === 'tangential_acceleration') limitations.push('Derivative estimates are approximate and gaps are not filled. The first and last few samples may not have derivative estimates.');
      if (!isHead) limitations.push('Candidate object identity is unverified; the full track and replay are retained for inspection.');
    }
    const incomplete = missing.length || p.metricRequested || m.results.some(x => x.error);
    if (p.metricRequested) missing.push('A metric spatial calibration is required for physical-unit output.');
    const presentation = {
      schema: 'rdbg.local-answer.v1',
      plan: {
        intents: ['motion'],
        primary: p.kind,
        unknown: false
      },
      requestPlan: p,
      sections,
      primaryPlots,
      focused: true,
      missing: clean(missing),
      limitations: clean(limitations),
      status: incomplete ? 'partial' : 'answered'
    };
    const answer = sections.map(s => s.title + '\n' + s.paragraphs.join('\n') + (s.metrics.length ? '\n' + s.metrics.map(v => v.label + ': ' + v.value + ' ' + v.unit).join('\n') : '')).join('\n\n');
    return {
      ...m,
      answer,
      presentation,
      assumptions: presentation.limitations,
      missingEvidence: presentation.missing
    };
  }
  return {
    classify,
    plan,
    compose,
    series,
    atTime,
    meanWeighted,
    headRows
  };
})();
globalThis.RDRequest = RDRequest;
