'use strict';

/* Compositional output contract. Measurement math is independent of the language model. */
const RDPlanner = (() => {
  const F = Number.isFinite,
    fmt = n => F(n) ? String(+n.toPrecision(5)) : 'unavailable';
  const labels = {
    speed: 'Speed magnitude',
    vx: 'Horizontal velocity (vₓ)',
    vy: 'Vertical velocity (vᵧ)',
    abs_vx: 'Horizontal speed |vₓ|',
    abs_vy: 'Vertical speed |vᵧ|',
    velocity: 'Velocity components',
    acceleration: 'Acceleration magnitude',
    ax: 'Horizontal acceleration',
    ay: 'Vertical acceleration',
    acceleration_components: 'Acceleration components',
    tangential_acceleration: 'Rate of change of speed',
    position: 'Position components',
    x: 'Horizontal position',
    y: 'Vertical position',
    path: 'Spatial trajectory',
    distance: 'Path length',
    displacement: 'Displacement',
    duration: 'Duration'
  };
  const kinds = new Set(Object.keys(labels));
  const columns = {
    speed: 'speed_px_s',
    vx: 'vx_px_s',
    vy: 'vy_px_s',
    abs_vx: 'abs_vx_px_s',
    abs_vy: 'abs_vy_px_s',
    ax: 'ax_px_s2',
    ay: 'ay_px_s2',
    x: 'x_px',
    y: 'y_px'
  };
  const pattern = {
    speed: /\b(?:speed|speeds|pace)\b/,
    velocity: /\bvelocit(?:y|ies)\b/,
    acceleration: /\bacceleration\b/,
    distance: /\b(?:distance|path length|how far)\b/,
    displacement: /\b(?:displacement|net change in position)\b/,
    position: /\b(?:position|coordinates)\b/,
    path: /\b(?:trajectory|spatial path|locus)\b/,
    duration: /\b(?:duration|runtime|length of (?:the )?clip)\b/
  };
  function parse(q, choices, prior) {
    const text = String(q).toLowerCase().replace(/[ₓ]/g, 'x').replace(/[ᵧ]/g, 'y').replace(/[_−]/g, ' ').replace(/\b(horizontal|x)\s+and\s+(vertical|y)\s+(velocity|speed|acceleration|position)(?:s| components?)?\b/g, '$1 $3 and $2 $3');
    const video = choices.some(a => /^video\//.test(a.type || a.mime || '') || /\.(mp4|webm|mov)$/i.test(a.name || ''));
    if (!video) return null;
    const old = RDRequest.plan(q, choices.map(a => a.type || a.mime || (/\.(mp4|webm|mov)$/i.test(a.name || '') ? 'video/mp4' : '')), prior);
    if (old.kind === 'identity_unsupported') return null;
    const ops = [];
    const put = (quantity, format = 'graph') => {
      if (!ops.some(o => o.quantity === quantity && o.format === format)) ops.push({
        quantity,
        format
      });
    };
    let format = null;
    const parts = text.split(/\b(?:and|also|then|plus)\b|[,;\n]+/).map(s => s.trim()).filter(Boolean);
    const formats = /\b(?:graph|graphs|plot|plots|chart|draw|curve|versus|vs\.?|against time|over time)\b/;
    const overview = /\b(?:tell (?:me )?(?:some )?information|describe|summari[sz]e|overview|information about|what is happening)\b/.test(text);
    let ambiguous = false;
    for (const c of parts) {
      if (/\b(?:average|mean)\b/.test(c)) format = 'mean';else if (/\b(?:maximum|peak|max|fastest)\b/.test(c)) format = 'max';else if (/\b(?:minimum|min|slowest)\b/.test(c)) format = 'min';else if (formats.test(c)) format = 'graph';else if (/\b(?:csv|table|export)\b/.test(c)) format = 'csv';
      const f = format || 'value';
      let k = null;
      const axisX = /\b(?:x(?:\s*axis|\s*component|\s*direction)?\s+(?:speed|velocity|acceleration|position)|(?:horizontal|x direction)\s+(?:speed|velocity|acceleration|position)|v\s*x|a\s*x)\b/.test(c),
        axisY = /\b(?:y(?:\s*axis|\s*component|\s*direction)?\s+(?:speed|velocity|acceleration|position)|(?:vertical|y direction)\s+(?:speed|velocity|acceleration|position)|v\s*y|a\s*y)\b/.test(c);
      const mag = /\b(?:magnitude|overall|resultant|scalar|sqrt|square root|root over)\b|√/.test(c);
      if (/\b(?:rate of change of speed|tangential acceleration)\b/.test(c)) k = 'tangential_acceleration';else if (axisX && axisY && !mag) k = pattern.acceleration.test(c) ? 'acceleration_components' : 'velocity';else if ((axisX || axisY) && !mag) {
        const a = axisX ? 'x' : 'y';
        k = pattern.acceleration.test(c) || /\ba\s*[xy]\b/.test(c) ? 'a' + a : pattern.position.test(c) ? a : /\b(?:absolute|unsigned|absolute value)\b/.test(c) ? 'abs_v' + a : 'v' + a;
      } else if (pattern.acceleration.test(c)) k = /\b(?:components|vector)\b/.test(c) && !mag ? 'acceleration_components' : 'acceleration';else if (pattern.speed.test(c) || mag && pattern.velocity.test(c)) k = 'speed';else if (pattern.velocity.test(c)) k = 'velocity';else for (const s of ['displacement', 'distance', 'path', 'position', 'duration']) if (pattern[s].test(c)) {
        k = s;
        break;
      }
      if (k) {
        if (f === 'value' && ['speed', 'velocity', 'vx', 'vy', 'acceleration', 'acceleration_components', 'position', 'x', 'y', 'path'].includes(k)) {
          if (parts.length === 1 && old.time !== null) return null;
          put(k, 'graph');
        } else put(k, f);
        if (k === 'vx' && /\bx\s*(?:axis\s*)?speed\b/.test(c)) ambiguous = true;
      }
    }
    // Explicit formula with split '+' must remain one magnitude, not two axes.
    if (/(?:sqrt|square root|root over|√).*v\s*x.*v\s*y/.test(text) && ops.length === 1) ops[0].quantity = 'speed';
    if (!ops.length) return null;
    // Single supported requests stay on established, tested planner except explicit axes and summaries.
    const specialized = ops.length > 1 || ops.some(o => ['vx', 'vy', 'abs_vx', 'abs_vy', 'ax', 'ay', 'x', 'y'].includes(o.quantity) || o.format === 'mean' && ['speed', 'velocity'].includes(o.quantity));
    if (!specialized) return null;
    return {
      ops: ops.slice(0, 12),
      target: old.target,
      metricRequested: old.metricRequested,
      overview,
      ambiguous,
      scope: 'all selected videos',
      focus: true,
      kind: 'multi',
      unsupported: /\b(?:derive|predict|forecast|force|energy|quantum|hamiltonian|damping|frequency|rotation|slipping|slip)\b/.test(text)
    };
  }
  function intervalStats(rows, dt) {
    const valid = rows.filter(r => F(r[0]) && F(r[1]) && F(r[2]));
    if (valid.length < 2) return null;
    let path = 0,
      time = 0,
      dx = 0,
      dy = 0,
      gaps = 0;
    for (let i = 1; i < rows.length; i++) {
      const a = rows[i - 1],
        b = rows[i],
        h = b[0] - a[0];
      if (![a[0], a[1], a[2], b[0], b[1], b[2]].every(F) || h <= 0 || h > 1.6 * dt) {
        gaps++;
        continue;
      }
      const x = b[1] - a[1],
        y = b[2] - a[2];
      path += Math.hypot(x, y);
      time += h;
      dx += x;
      dy += y;
    }
    const a = valid[0],
      b = valid.at(-1),
      span = b[0] - a[0];
    if (!time || !span) return null;
    return {
      path,
      time,
      gaps,
      speed: path / time,
      vx: (b[1] - a[1]) / span,
      vy: (b[2] - a[2]) / span,
      velocityMagnitude: Math.hypot(b[1] - a[1], b[2] - a[2]) / span,
      span,
      dx: b[1] - a[1],
      dy: b[2] - a[2],
      start: a[0],
      end: b[0],
      observedVx: dx / time,
      observedVy: dy / time
    };
  }
  function makeSeries(r, op, target) {
    const k = op.quantity;
    const map = {
      vx: 'velocity',
      vy: 'velocity',
      abs_vx: 'velocity',
      abs_vy: 'velocity',
      ax: 'acceleration_components',
      ay: 'acceleration_components',
      x: 'position',
      y: 'position'
    };
    let s = RDRequest.series(r, {
      kind: map[k] || k,
      target
    });
    if (!s) return null;
    if (map[k]) {
      const j = ['vy', 'abs_vy', 'ay', 'y'].includes(k) ? 2 : 1;
      s = {
        ...s,
        points: s.points.map(v => [v[0], F(v[j]) ? k.startsWith('abs_') ? Math.abs(v[j]) : v[j] : null]),
        columns: ['time_s', columns[k]]
      };
    }
    return s;
  }
  function modelPlan(raw, choices) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.outputs) || raw.outputs.length > 12 || raw.target != null && !['candidate', 'head'].includes(raw.target)) return null;
    const ops = [];
    for (const o of raw.outputs) {
      if (!o || !kinds.has(o.quantity) || !['graph', 'csv', 'mean', 'max', 'min', 'value'].includes(o.format)) return null;
      if (!ops.some(p => p.quantity === o.quantity && p.format === o.format)) ops.push({
        quantity: o.quantity,
        format: o.format
      });
    }
    if (!ops.length || !choices.some(a => /^video\//.test(a.type || a.mime || '') || /\.(mp4|webm|mov)$/i.test(a.name || ''))) return null;
    return {
      ops,
      target: ['candidate', 'head'].includes(raw.target) ? raw.target : 'candidate',
      overview: raw.overview === true,
      scope: 'all selected videos',
      focus: true,
      kind: 'multi',
      source: 'pretrained model proposal'
    };
  }
  function compose(choices, q, m, prior, assess, clean, override = null) {
    const p = override || parse(q, choices, prior);
    if (!p) return null;
    const sections = [],
      primaryPlots = [],
      missing = [],
      limits = [],
      sources = m.results.filter(x => x.tool === 'auto.motion' && x.result);
    const byId = new Map(choices.map(a => [a.id, a.name]));
    const metric = (label, value, unit = '') => ({
      label,
      value: fmt(value),
      unit
    });
    for (const item of sources) {
      const r = item.result,
        id = item.evidenceIds?.[0],
        name = byId.get(id) || 'Video',
        a = assess(r, q);
      r.reasoningAssessment = a;
      const head = p.target === 'head',
        rows = head ? RDRequest.headRows(r) : r.rows,
        dt = head && rows?.length > 1 ? (rows.at(-1)[0] - rows[0][0]) / (rows.length - 1) : r.medianSampleIntervalSeconds || .1;
      if (!head && !a.candidateUsable || !rows) {
        sections.push({
          title: name,
          paragraphs: ['The requested moving region could not be tracked reliably.'],
          metrics: []
        });
        missing.push(name + ': reliable target measurements unavailable.');
        continue;
      }
      const st = intervalStats(rows, dt),
        ms = [],
        paragraphs = [];
      if (p.overview && st) paragraphs.push(`${fmt(r.durationSeconds || st.span)} s video; ${fmt(st.path)} px observed path. ${r.registration ? 'Conditional image translation compensation applied.' : 'Image-plane motion; camera motion not removed.'}`);
      if (p.ambiguous) paragraphs.push('“X speed” is interpreted as signed horizontal velocity vₓ (right positive).');
      for (const op of p.ops) {
        const k = op.quantity,
          f = op.format,
          unit = k.includes('acceleration') || k === 'ax' || k === 'ay' ? 'px/s²' : k === 'position' || k === 'x' || k === 'y' || k === 'path' || k === 'distance' || k === 'displacement' ? 'px' : k === 'duration' ? 's' : 'px/s';
        if (st && (f === 'mean' || f === 'value')) {
          if (k === 'speed' && f === 'mean') {
            ms.push(metric('Average speed', st.speed, 'px/s'));
            if (st.gaps) paragraphs.push(`Average speed uses ${fmt(st.time)} s of observed adjacent intervals; missing intervals are excluded.`);
            continue;
          }
          if (k === 'velocity' && f === 'mean') {
            ms.push(metric('Average velocity x', st.vx, 'px/s'), metric('Average velocity y', st.vy, 'px/s'), metric('Average velocity magnitude', st.velocityMagnitude, 'px/s'));
            continue;
          }
          if (k === 'vx' && f === 'mean' || k === 'vy' && f === 'mean') {
            ms.push(metric('Average ' + labels[k], k === 'vx' ? st.vx : st.vy, 'px/s'));
            continue;
          }
          if (k === 'distance') {
            ms.push(metric('Path length', st.path, 'px'));
            continue;
          }
          if (k === 'displacement') {
            ms.push(metric('Displacement x', st.dx, 'px'), metric('Displacement y', st.dy, 'px'), metric('Displacement magnitude', Math.hypot(st.dx, st.dy), 'px'));
            continue;
          }
          if (k === 'duration') {
            ms.push(metric('Duration', r.durationSeconds || st.span, 's'));
            continue;
          }
        }
        const s = makeSeries(r, op, p.target);
        if (!s) {
          missing.push(name + ': ' + labels[k] + ' unavailable.');
          continue;
        }
        const valid = s.points.filter(v => v.slice(1).every(F));
        if (f === 'graph' || f === 'csv') {
          primaryPlots.push({
            title: name + ' — ' + labels[k] + (k === 'path' ? '' : ' vs time'),
            points: s.points,
            columns: s.columns,
            kind: k === 'path' ? 'xy' : 'time',
            showGraph: f === 'graph',
            unit: s.unit || unit,
            evidenceId: id
          });
        } else if (['mean', 'min', 'max'].includes(f)) {
          for (let j = 1; j < s.columns.length; j++) {
            const points = s.points.map(v => [v[0], v[j]]),
              vs = valid.map(v => v[j]);
            const v = f === 'mean' ? RDRequest.meanWeighted(points, s.dt)?.value : f === 'max' ? Math.max(...vs) : Math.min(...vs);
            if (F(v)) ms.push(metric(f + ' ' + labels[k] + (s.columns.length > 2 ? ' ' + s.columns[j] : ''), v, s.unit || unit));else missing.push(name + ': ' + f + ' ' + labels[k] + ' unavailable.');
          }
        } else missing.push(name + ': specify time or summary for ' + labels[k] + '.');
      }
      if (!paragraphs.length && !ms.length) paragraphs.push('Requested graphs are below.');
      sections.push({
        title: name,
        paragraphs,
        metrics: ms
      });
      if (st?.gaps) limits.push(name + ': average velocity uses first and last valid positions over elapsed time; observed path excludes gaps.');
      if (head) limits.push(name + ': face-region center only; not head pose.');
      if (p.metricRequested) missing.push(name + ': spatial calibration is required for requested physical units.');
    }
    for (const a of choices.filter(a => /^video\//.test(a.type || a.mime || '') || /\.(mp4|webm|mov)$/i.test(a.name || ''))) if (!sources.some(x => x.evidenceIds?.includes(a.id))) missing.push(a.name + ': no completed motion measurement.');
    if (!sources.length) missing.push('No usable video measurement.');
    if (p.unsupported) missing.push('Additional scientific interpretation was requested but not completed by this measurement plan.');
    for (const e of m.results.filter(x => x.error)) missing.push((byId.get(e.evidenceIds?.[0]) || e.tool) + ': ' + e.error);
    limits.push('Image coordinates: +x right, +y down. Speed magnitude is √(vₓ²+vᵧ²). Average speed is observed path divided by observed interval time; average velocity is net displacement divided by elapsed time. Derivative curves use local fits and may omit boundary samples. Target identity and metric scale are not established.');
    const presentation = {
      schema: 'rdbg.local-answer.v1',
      plan: {
        intents: ['motion'],
        primary: 'multi',
        unknown: false
      },
      requestPlan: p,
      sections,
      primaryPlots,
      focused: true,
      missing: clean(missing),
      limitations: clean(limits),
      status: missing.length ? 'partial' : 'answered'
    };
    return {
      ...m,
      presentation,
      answer: sections.map(s => [s.title, ...s.paragraphs, ...s.metrics.map(v => v.label + ': ' + v.value + ' ' + v.unit)].join('\n')).join('\n\n'),
      assumptions: presentation.limitations,
      missingEvidence: presentation.missing
    };
  }
  /* Evidence-type-specific output contracts, independent of motion. */
  function dataCompose(choices, q, m, clean) {
    const text = String(q).toLowerCase(),
      sources = m.results.filter(x => x.tool === 'auto.table' && x.result),
      audio = m.results.filter(x => x.tool === 'asset.audio' && x.result);
    if (!sources.length && !audio.length) return null;
    const graph = /\b(?:graph|plot|chart|draw|curve|versus|vs|visuali[sz]e)\b/.test(text),
      csv = /\b(?:csv|export|table|data points)\b/.test(text),
      mean = /\b(?:mean|average|expectation(?: value)?)\b/.test(text),
      variance = /\bvariance\b/.test(text),
      sd = /\b(?:standard deviation|std dev)\b/.test(text),
      normalize = /\b(?:normali[sz]\w*|normalization|integral|total probability)\b/.test(text),
      extrema = /\b(?:minimum|maximum|min|max|range)\b/.test(text),
      model = /\b(?:model|equation|fit|decay|time constant|damping|frequency|phase|amplitude|equilibrium|asymptote)\b/.test(text),
      forecast = /\b(?:predict|forecast|extrapolate)\b/.test(text),
      audioQ = /\b(?:sound|audio|spectrum|harmonics?|pitch|frequencies|frequency|fundamental)\b/.test(text);
    if (!graph && !csv && !mean && !variance && !sd && !normalize && !extrema && !model && !forecast && !audioQ) return null;
    const sections = [],
      primaryPlots = [],
      missing = [],
      limits = [],
      byId = new Map(choices.map(a => [a.id, a.name]));
    const metric = (label, value, unit = '') => ({
      label,
      value: fmt(value),
      unit
    });
    const titleFor = x => byId.get(x.evidenceIds?.[0]) || x.tool;
    const add = (title, paragraphs, metrics) => {
      if (paragraphs.length || metrics.length) sections.push({
        title,
        paragraphs,
        metrics
      });
    };
    for (const x of sources) {
      const r = x.result;
      let selected = r.series || [];
      const match = selected.filter(s => {
        const name = s.columns[1].toLowerCase().replace(/_/g, ' ');
        return text.includes(name) || text.includes(name.split(' ')[0]);
      });
      if (match.length) selected = match;
      for (const s of selected) {
        const ms = [],
          p = [],
          title = titleFor(x) + ' · ' + s.columns[1],
          rows = s.rows || [],
          prob = s.probability;
        const v = rows.map(r => r[1]).filter(F),
          n = v.length;
        if (s.interpretationError) {
          p.push(s.interpretationError);
          missing.push(title + ': probability moments unavailable.');
          add(title, p, ms);
          continue;
        }
        if (!n) {
          missing.push(title + ': no numeric data.');
          continue;
        }
        if (prob) {
          if (normalize) ms.push(metric('Integral before normalization', prob.integral), metric('Normalized integral', 1));
          if (mean) ms.push(metric('Expectation value', prob.mean));
          if (variance) ms.push(metric('Variance', prob.variance));
          if (sd) ms.push(metric('Standard deviation', prob.standardDeviation));
          if (extrema) ms.push(metric('Minimum sampled density', Math.min(...v)), metric('Maximum sampled density', Math.max(...v)));
          if (graph || csv) {
            const use = normalize ? prob.rows : rows;
            primaryPlots.push({
              title: title + (normalize ? ' — normalized density' : ' — supplied density'),
              columns: normalize ? prob.columns : s.columns,
              points: use,
              kind: 'time',
              showGraph: graph,
              xLabel: s.columns[0],
              unit: normalize ? 'Normalized density' : s.columns[1],
              evidenceId: x.evidenceIds?.[0]
            });
          }
          if (/\b(?:wavefunction|hamiltonian|phase|state)\b/.test(text)) {
            p.push('A possible wavefunction amplitude is √(normalized density). Its phase is undetermined; the density alone cannot establish a unique state or Hamiltonian.');
          }
          limits.push('Probability moments use numerical integration over sampled support only.');
        } else {
          const mu = v.reduce((a, b) => a + b, 0) / n,
            va = v.reduce((a, b) => a + (b - mu) ** 2, 0) / n;
          if (mean) ms.push(metric('Mean of observed samples', mu));
          if (variance) ms.push(metric('Population variance of observed samples', va));
          if (sd) ms.push(metric('Population standard deviation', Math.sqrt(va)));
          if (extrema) ms.push(metric('Minimum', Math.min(...v)), metric('Maximum', Math.max(...v)));
          if (normalize) missing.push(title + ': normalization convention is not specified (e.g. probability, min-max, z-score).');
          if (graph || csv) primaryPlots.push({
            title: title + ' vs ' + s.columns[0],
            points: rows,
            columns: s.columns,
            kind: 'time',
            showGraph: graph,
            xLabel: s.columns[0],
            unit: s.columns[1],
            evidenceId: x.evidenceIds?.[0]
          });
          const fit = s.scientificModel?.selected;
          if (model && fit) {
            p.push('Selected candidate: ' + fit.name + '. Held-out RMSE ' + fmt(fit.holdoutRMSE) + ' in supplied dependent units.');
            if (fit.name === 'Offset exponential') {
              ms.push(metric('Asymptote', fit.coefficients[0]), metric('Decay coefficient', fit.decayPerUnit), metric('Time constant', 1 / fit.decayPerUnit));
            }
            if (fit.name === 'Damped sinusoid') {
              ms.push(metric('Amplitude', fit.amplitude), metric('Angular frequency', fit.angularFrequency), metric('Phase', fit.phaseRad, 'rad'), metric('Damping coefficient', fit.decayPerUnit));
            }
          } else if (model) missing.push(title + ': no selected model available.');
          if (forecast) {
            const t = RDReason.targetTime(q, rows.at(-1)[0]),
              sm = s.scientificModel,
              ok = fit && sm.models?.some(b => b.name === 'Constant' && fit.holdoutRMSE < b.holdoutRMSE * .7);
            if (F(t) && ok && Math.abs(t - sm.timeOrigin) <= 1.5 * sm.timeScale) ms.push(metric('Conditional prediction at ' + fmt(t), RDReason.predict(sm, t)));else missing.push(title + ': prediction outside supported range or no validated model.');
          }
          limits.push('Table summaries use supplied numerical units. Sample means are not time-weighted; a fitted model is not proof of a physical law.');
        }
        if (!ms.length && !p.length && graph) p.push('Requested data graph below.');
        add(title, p, ms);
      }
    }
    for (const x of audio) {
      if (!audioQ) continue;
      const a = x.result.spectralInterpretation,
        peaks = a?.peaks || x.result.analysis?.peaks || [],
        ms = [],
        p = [];
      if (/\bfundamental\b|\bharmonics?\b/.test(text) && a?.fundamental) {
        ms.push(metric('Candidate common harmonic spacing', a.fundamental.frequencyHz, 'Hz'));
        p.push(a.fundamental.observed ? 'The candidate fundamental is among measured prominent peaks.' : 'The candidate fundamental is not among measured prominent peaks.');
      }
      if (/\b(?:frequency|frequencies|spectrum|peaks|pitch|decompose|components)\b/.test(text) || !ms.length) for (const [i, h] of peaks.slice(0, 8).entries()) ms.push(metric('Peak ' + (i + 1), h.frequencyHz, 'Hz'));
      if ((graph || csv) && peaks.length) primaryPlots.push({
        title: titleFor(x) + ' — prominent spectral peaks',
        columns: ['frequency_hz', 'amplitude'],
        points: peaks.map(h => [h.frequencyHz, h.amplitude]).filter(r => r.every(F)).sort((a, b) => a[0] - b[0]),
        kind: 'time',
        showGraph: graph,
        xLabel: 'Frequency (Hz)',
        unit: 'Amplitude (relative)',
        evidenceId: x.evidenceIds?.[0]
      });
      if (/\b(?:speech|transcribe|words|said|saying)\b/.test(text)) missing.push('Speech transcription is not available.');
      limits.push('Audio results describe a finite decoded window; prominent peaks do not establish a sound source.');
      add(titleFor(x), p, ms);
    }
    if (!sections.length && !primaryPlots.length) return null;
    const presentation = {
      schema: 'rdbg.local-answer.v1',
      plan: {
        intents: ['data'],
        primary: 'requested evidence statistics',
        unknown: false
      },
      sections,
      primaryPlots,
      focused: true,
      missing: clean(missing),
      limitations: clean(limits),
      status: missing.length ? 'partial' : 'answered'
    };
    return {
      ...m,
      presentation,
      answer: sections.map(s => [s.title, ...s.paragraphs, ...s.metrics.map(v => v.label + ': ' + v.value + (v.unit ? ' ' + v.unit : ''))].join('\n')).join('\n\n'),
      assumptions: presentation.limitations,
      missingEvidence: presentation.missing
    };
  }
  return {
    parse,
    compose,
    dataCompose,
    modelPlan,
    intervalStats,
    makeSeries,
    labels
  };
})();
globalThis.RDPlanner = RDPlanner;
