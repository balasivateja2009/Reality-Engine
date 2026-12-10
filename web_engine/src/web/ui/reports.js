function plotLine(root, points, title, opts = {}) {
  if (points.length < 2 || !points.some(p => p.slice(1, 3).some(Number.isFinite))) return;
  const panel = elem('div', null, 'plot'),
    c = document.createElement('canvas');
  c.width = 800;
  c.height = 340;
  const ctx = c.getContext('2d'),
    xs = points.map(p => p[0]).filter(Number.isFinite),
    ys = points.flatMap(p => p.slice(1, 3)).filter(Number.isFinite);
  if (!xs.length || !ys.length) return;
  let x0 = Math.min(...xs),
    x1 = Math.max(...xs),
    y0 = Math.min(...ys),
    y1 = Math.max(...ys);
  if (opts.nonnegative) y0 = 0;
  if (y0 === y1) {
    if (opts.nonnegative) y1 = y0 + 1;else {
      const pad = Math.max(1, Math.abs(y0) * .05);
      y0 -= pad;
      y1 += pad;
    }
  }
  if (x0 === x1) x1 = x0 + 1;
  const L = 75,
    R = 765,
    T = 32,
    B = 275,
    X = x => L + (R - L) * (x - x0) / (x1 - x0),
    Y = y => B - (B - T) * (y - y0) / (y1 - y0);
  ctx.fillStyle = '#0b131a';
  ctx.fillRect(0, 0, 800, 340);
  ctx.font = '12px system-ui';
  ctx.strokeStyle = '#263a45';
  ctx.fillStyle = '#bdcbd0';
  for (let i = 0; i <= 5; i++) {
    const y = y0 + (y1 - y0) * i / 5,
      x = x0 + (x1 - x0) * i / 5;
    ctx.beginPath();
    ctx.moveTo(L, Y(y));
    ctx.lineTo(R, Y(y));
    ctx.moveTo(X(x), T);
    ctx.lineTo(X(x), B);
    ctx.stroke();
    ctx.fillText(Number(y.toPrecision(4)).toString(), 8, Y(y) + 4);
    ctx.fillText(Number(x.toPrecision(4)).toString(), X(x) - 12, B + 17);
  }
  ctx.strokeStyle = '#82939e';
  ctx.beginPath();
  ctx.moveTo(L, T);
  ctx.lineTo(L, B);
  ctx.lineTo(R, B);
  ctx.stroke();
  ctx.fillText(opts.xLabel || 'Time / input coordinate', L + (R - L) / 2 - 55, 320);
  ctx.fillText(opts.yLabel || 'Measured value', L, T - 12);
  for (let j = 1; j <= 2; j++) {
    if (!points.some(p => Number.isFinite(p[j]))) continue;
    ctx.strokeStyle = j === 1 ? '#66e5d3' : '#e9bc72';
    ctx.lineWidth = 2;
    ctx.beginPath();
    let first = true;
    for (const p of points) {
      if (!Number.isFinite(p[0]) || !Number.isFinite(p[j])) {
        first = true;
        continue;
      }
      if (first) {
        ctx.moveTo(X(p[0]), Y(p[j]));
        first = false;
      } else ctx.lineTo(X(p[0]), Y(p[j]));
    }
    ctx.stroke();
    ctx.fillStyle = ctx.strokeStyle;
    for (const p of points) {
      if (!Number.isFinite(p[0]) || !Number.isFinite(p[j])) continue;
      ctx.beginPath();
      ctx.arc(X(p[0]), Y(p[j]), 1.8, 0, Math.PI * 2);
      ctx.fill();
    }
    if (opts.labels?.[j - 1]) ctx.fillText(opts.labels[j - 1], R - 130 + (j - 1) * 65, 18);
  }
  c.setAttribute('aria-label', title);
  panel.append(elem('strong', title), c);
  root.append(panel);
  return c;
}
function renderPrimaryPlots(root, r) {
  for (const p of r.presentation?.primaryPlots || []) {
    if (!Array.isArray(p.points) || !p.points.length) continue;
    const panel = elem('section', null, 'primary-plot');
    let c;
    if (p.showGraph !== false) {
      if (p.kind === 'xy') {
        const source = (r.rounds || []).flatMap(z => z.results || []).find(x => x.tool === 'auto.motion' && x.evidenceIds?.includes(p.evidenceId))?.result;
        if (source && source.originalWidth && source.originalHeight) {
          plotTrajectory(panel, {
            ...source,
            rows: p.points
          });
          c = panel.querySelectorAll('canvas')[0];
        }
      } else c = plotLine(panel, p.points, p.title, {
        xLabel: p.xLabel || 'Time (s)',
        yLabel: p.unit,
        nonnegative: /^speed_|^acceleration_px/.test(p.columns?.[1] || ''),
        labels: p.columns?.slice(1).map(v => v.split('_')[0])
      });
    }
    const actions = elem('div', null, 'graph-actions');
    if (c) {
      const b = elem('button', 'Download graph', 'secondary small');
      b.onclick = () => c.toBlob(blob => {
        if (blob) downloadBlob(blob, (p.title || p.columns[1]).replace(/[^a-z0-9_-]+/gi, '_').slice(0, 100) + '_graph.png');
      });
      actions.append(b);
    }
    csvButton(actions, p.columns, p.points, (p.title || p.columns[1]).replace(/[^a-z0-9_-]+/gi, '_').slice(0, 100));
    panel.append(actions);
    root.append(panel);
  }
}
function plotCloud(root, r) {
  const pts = r.points.map(p => p.pointMeters || p.pointRelative).filter(p => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite));
  if (!pts.length) return;
  const panel = elem('div', null, 'plot'),
    c = document.createElement('canvas');
  c.width = 720;
  c.height = 350;
  const angle = document.createElement('input');
  angle.type = 'range';
  angle.min = '-180';
  angle.max = '180';
  angle.value = '25';
  angle.setAttribute('aria-label', 'Rotate point cloud');
  const ctx = c.getContext('2d'),
    center = [0, 1, 2].map(j => pts.reduce((s, p) => s + p[j] / pts.length, 0)),
    rad = Math.max(...pts.map(p => Math.hypot(...p.map((x, j) => x - center[j]))), .00001);
  const draw = () => {
    const a = Number(angle.value) * Math.PI / 180,
      cs = Math.cos(a),
      sn = Math.sin(a);
    ctx.fillStyle = '#0b131a';
    ctx.fillRect(0, 0, c.width, c.height);
    const q = pts.map(p => {
      const [x, y, z] = p.map((v, j) => v - center[j]);
      return [x * cs + z * sn, y, -x * sn + z * cs];
    }).sort((p, q) => q[2] - p[2]);
    for (const p of q) {
      ctx.fillStyle = `rgba(101,229,211,${Math.max(.3, .8 - .2 * p[2] / rad)})`;
      ctx.beginPath();
      ctx.arc(360 + 145 * p[0] / rad, 175 + 145 * p[1] / rad, 2.3, 0, Math.PI * 2);
      ctx.fill();
    }
  };
  angle.oninput = draw;
  draw();
  panel.append(elem('strong', `Point cloud · ${pts.length} points`), c, angle, elem('p', r.scale || 'Metric only under supplied calibration; sampled visible points, not a complete mesh.', 'muted'));
  root.append(panel);
}
async function replayMeasurement(r, result) {
  try {
    const id = r.savedEvidenceMapping?.[result.provenance.sourceAssetId] || result.provenance.sourceAssetId,
      a = assets.find(x => x.id === id);
    if (!a) throw Error('The original video is no longer attached to this project.');
    const blob = await original(a),
      url = URL.createObjectURL(blob),
      dialog = $('previewDialog'),
      wrap = elem('div', null, 'measurement-replay'),
      v = elem('video'),
      c = elem('canvas');
    v.src = url;
    v.controls = true;
    v.playsInline = true;
    c.width = result.originalWidth;
    c.height = result.originalHeight;
    const ctx = c.getContext('2d'),
      sx = result.originalWidth / result.analysisWidth,
      sy = result.originalHeight / result.analysisHeight,
      draw = () => {
        ctx.clearRect(0, 0, c.width, c.height);
        for (const g of result.visualRegions?.recurringRegions || []) {
          const sample = g.samples.reduce((best, d) => !best || Math.abs(d.t - v.currentTime) < Math.abs(best.t - v.currentTime) ? d : best, null);
          if (sample && Math.abs(sample.t - v.currentTime) < .10) {
            const [a, b, w, h] = sample.box;
            ctx.strokeStyle = '#f1b45e';
            ctx.lineWidth = Math.max(2, c.width / 240);
            ctx.strokeRect(a * sx, b * sy, w * sx, h * sy);
          }
        }
        let nearest = null;
        for (const d of result.diagnostics || []) {
          if (!nearest || Math.abs(d.t - v.currentTime) < Math.abs(nearest.t - v.currentTime)) nearest = d;
        }
        if (!nearest?.box || Math.abs(nearest.t - v.currentTime) > Math.max(.01, result.medianSampleIntervalSeconds * .55)) return;
        const [x, y, w, h] = nearest.box;
        ctx.strokeStyle = '#42ffc6';
        ctx.lineWidth = Math.max(2, c.width / 240);
        ctx.strokeRect(x * sx, y * sy, w * sx, h * sy);
      };
    v.addEventListener('timeupdate', draw);
    v.addEventListener('seeked', draw);
    v.addEventListener('loadeddata', draw);
    let frameId = null;
    const tick = () => {
      draw();
      if (!v.paused && !v.ended) frameId = requestAnimationFrame(tick);
    };
    v.addEventListener('play', () => {
      if (frameId !== null) cancelAnimationFrame(frameId);
      tick();
    });
    wrap.append(v, c);
    $('previewName').textContent = a.name;
    $('previewContent').replaceChildren(wrap, elem('p', 'Green: generic candidate track. Amber: sparse trained visual detections, when available. Unmeasured intervals are left blank.', 'muted'));
    dialog.onclose = () => {
      v.pause();
      if (frameId !== null) cancelAnimationFrame(frameId);
      URL.revokeObjectURL(url);
      $('previewContent').replaceChildren();
    };
    dialog.showModal();
  } catch (e) {
    status(e.message);
  }
}
function plotTrajectory(root, r) {
  const points = r.rows.filter(p => Number.isFinite(p[1]) && Number.isFinite(p[2]));
  if (!points.length) return;
  const panel = elem('div', null, 'plot'),
    c = document.createElement('canvas');
  c.width = 720;
  c.height = 440;
  const ctx = c.getContext('2d'),
    s = Math.min(660 / r.originalWidth, 380 / r.originalHeight),
    ox = (720 - r.originalWidth * s) / 2,
    oy = (440 - r.originalHeight * s) / 2;
  ctx.fillStyle = '#11151a';
  ctx.fillRect(0, 0, 720, 440);
  ctx.strokeStyle = '#66717d';
  ctx.strokeRect(ox, oy, r.originalWidth * s, r.originalHeight * s);
  ctx.strokeStyle = '#7fe6d6';
  ctx.lineWidth = 2;
  ctx.beginPath();
  let connected = false;
  for (const p of r.rows) {
    if (!Number.isFinite(p[1])) {
      connected = false;
      continue;
    }
    const x = ox + p[1] * s,
      y = oy + p[2] * s;
    if (connected) ctx.lineTo(x, y);else ctx.moveTo(x, y);
    connected = true;
  }
  ctx.stroke();
  for (const p of points) {
    ctx.fillStyle = '#e6f5f5';
    ctx.beginPath();
    ctx.arc(ox + p[1] * s, oy + p[2] * s, 2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.font = '13px system-ui';
  ctx.fillText(r.registration ? 'Reference image plane · px · conditional translation' : 'Image plane · px · y down', 12, 18);
  panel.append(elem('strong', 'Candidate trajectory'), c);
  root.append(panel);
}
function csvButton(root, columns, rows, name) {
  const b = elem('button', 'Download data (CSV)', 'small secondary');
  b.onclick = () => downloadBlob(new Blob([E.csv(columns, rows)], {
    type: 'text/csv'
  }), name + '.csv');
  root.append(b);
}
function inlineText(root, value) {
  const pieces = String(value).split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/g);
  for (const part of pieces) {
    if (part.startsWith('**') && part.endsWith('**')) root.append(elem('strong', part.slice(2, -2)));else if (part.startsWith('`') && part.endsWith('`')) root.append(elem('code', part.slice(1, -1)));else root.append(document.createTextNode(part));
  }
}
function renderReadable(root, value) {
  root.replaceChildren();
  let list = null,
    paragraph = [];
  const flush = () => {
    if (paragraph.length) {
      const p = elem('p');
      inlineText(p, paragraph.join(' '));
      root.append(p);
      paragraph = [];
    }
    list = null;
  };
  for (const raw of String(value || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || /^[-*•_\s]+$/.test(line)) {
      flush();
      continue;
    }
    const heading = line.match(/^#{1,6}\s+(.+)$/) || line.match(/^\*\*([^*]+)\*\*:?$/);
    if (heading) {
      flush();
      const h = elem('h3');
      inlineText(h, heading[1]);
      root.append(h);
      continue;
    }
    const bullet = line.match(/^[-*•]\s+(.+)$/) || line.match(/^\d+[.)]\s+(.+)$/);
    if (bullet) {
      if (paragraph.length) flush();
      if (!list) {
        list = elem('ul');
        root.append(list);
      }
      const li = elem('li');
      inlineText(li, bullet[1]);
      list.append(li);
      continue;
    }
    if (list) flush();
    paragraph.push(line);
  }
  flush();
}
function renderAnswer(root, r) {
  root.replaceChildren();
  if (r.presentation?.schema !== 'rdbg.local-answer.v1') {
    renderReadable(root, r.answer || r.error || 'No result.');
    return;
  }
  for (const s of r.presentation.sections || []) {
    const p = elem('section', null, 'answer-section');
    p.append(elem('h3', s.title));
    for (const value of s.paragraphs || []) {
      if (typeof value === 'string' && value.trim()) {
        const el = elem('p');
        inlineText(el, value);
        p.append(el);
      }
    }
    if (s.metrics?.length) {
      const grid = elem('dl', null, 'answer-metrics');
      for (const m of s.metrics) {
        if (!m || m.value == null || m.value === 'not available') continue;
        const box = elem('div');
        box.append(elem('dt', m.label), elem('dd', String(m.value) + (m.unit ? ' ' + m.unit : '')));
        grid.append(box);
      }
      if (grid.children.length) p.append(grid);
    }
    if (p.children.length > 1) root.append(p);
  }
}
function renderReport(r) {
  shownReport = r;
  show('result');
  $('resultQuestion').textContent = r.objective || 'Investigation';
  $('resultTitle').textContent = r.state === 'answered' ? 'Results' : r.state === 'partial' ? 'Partial results' : r.state === 'error' ? 'Investigation error' : 'Investigation';
  renderAnswer($('answer'), r);
  for (const [id, label, data] of [['missing', 'What is missing', r.missingEvidence], ['assumptions', 'Measurement limitations', r.assumptions]]) {
    const root = $(id);
    root.replaceChildren();
    const items = (Array.isArray(data) ? data : []).map(v => typeof v === 'string' ? v.trim() : v == null ? '' : JSON.stringify(v)).filter(v => v && v !== '[]' && v !== '{}' && !/^[-*•_\s]+$/.test(v));
    if (items.length) {
      const d = elem('details');
      d.open = id === 'missing';
      d.append(elem('summary', label));
      const ul = elem('ul');
      for (const v of items) ul.append(elem('li', v));
      d.append(ul);
      root.append(d);
    }
  }
  const plotHost = $('plots');
  plotHost.replaceChildren();
  $('primaryPlots').replaceChildren();
  renderPrimaryPlots($('primaryPlots'), r);
  const plotDetails = elem('details', null, 'measurement-details'),
    plots = elem('div', null, 'measurement-content');
  plotDetails.append(elem('summary', r.presentation?.focused ? 'All measurements and diagnostics (optional)' : 'Measurements, replay and graphs'), plots);
  const entries = (r.rounds || []).flatMap(x => x.results || []);
  for (const [index, round] of (r.rounds || []).entries()) {
    const nodes = (round.results || []).filter(item => item.node?.schema === 'rdbg.call-node.v1');
    if (!nodes.length) continue;
    const group = elem('details');
    group.append(elem('summary', 'Calculation record · round ' + (index + 1)));
    for (const item of nodes) {
      const n = item.node;
      group.append(elem('p', n.id + ' · ' + item.tool + ' · ' + n.state));
      if (n.dependsOn.length) group.append(elem('p', 'Inputs from ' + n.dependsOn.join(', ')));
      if (item.error) group.append(elem('p', item.error));
      if (item.result) {
        const detail = elem('details');
        detail.append(elem('summary', 'Computed output'));
        detail.addEventListener('toggle', () => {
          if (detail.open && detail.children.length === 1) detail.append(elem('pre', JSON.stringify(item.result, null, 2)));
        });
        group.append(detail);
      }
    }
    plots.append(group);
  }
  for (const x of entries) {
    const v = x.result;
    if (!v) continue;
    if (x.tool === 'auto.motion') {
      plots.append(elem('h3', r.evidence?.find(a => a.id === x.evidenceIds?.[0])?.name || 'Video measurements'));
      if (/^data:image\/jpeg;base64,/.test(v.contactSheet || '')) {
        const im = elem('img');
        im.src = v.contactSheet;
        im.alt = 'Sampled video frames and candidate boxes';
        im.className = 'contact-sheet';
        plots.append(im);
        const b = elem('button', 'Download sampled frames', 'small secondary');
        b.onclick = () => {
          const a = elem('a');
          a.href = v.contactSheet;
          a.download = 'Sampled_frames.jpg';
          a.click();
        };
        plots.append(b);
      }
      const replay = elem('button', 'Replay measurement', 'secondary small');
      replay.onclick = () => replayMeasurement(r, v);
      plots.append(replay);
      if (!v.reasoningAssessment || v.reasoningAssessment.candidateUsable) plotTrajectory(plots, v);else plots.append(elem('p', 'The candidate track is not validated against the intended subject. Replay remains available for inspection.', 'muted'));
      if (v.circularGeometry?.angularRows?.length && (!v.reasoningAssessment || v.reasoningAssessment.pendulumCandidate)) {
        plotLine(plots, v.circularGeometry.angularRows, 'Time (s) · angular displacement (rad)');
        csvButton(plots, ['time_s', 'angle_rad'], v.circularGeometry.angularRows, 'Angular_displacement');
      }
      if (!v.reasoningAssessment || v.reasoningAssessment.candidateUsable) plotLine(plots, v.rows, 'Time (s) · x (teal), y (amber), px');
      if (v.derivativeRows?.length && (!v.reasoningAssessment || v.reasoningAssessment.candidateUsable)) {
        plotLine(plots, v.derivativeRows.map(r => r.slice(0, 3)), 'Velocity components (px/s)');
        plotLine(plots, v.derivativeRows.map(r => [r[0], r[3], r[4]]), 'Acceleration components (px/s²)');
        csvButton(plots, ['time_s', 'vx_px_s', 'vy_px_s', 'ax_px_s2', 'ay_px_s2'], v.derivativeRows, 'Motion_derivatives');
      }
      if (v.speedRows?.length && (!v.reasoningAssessment || v.reasoningAssessment.candidateUsable)) plotLine(plots, v.speedRows, 'Adjacent sample speed (s, px/s)');
      csvButton(plots, v.columns, v.rows, 'Trajectory');
    } else if (x.tool === 'auto.table') {
      for (const s of v.series || []) {
        plotLine(plots, s.rows, s.columns.join(' / '));
        csvButton(plots, s.columns, s.rows, 'Measured_series');
        if (s.probability?.rows?.length) {
          plotLine(plots, s.probability.rows, 'Normalized probability density');
          csvButton(plots, s.probability.columns, s.probability.rows, 'Normalized_density');
        }
      }
    } else if (Array.isArray(v.points) && v.points.some(p => p.pointMeters || p.pointRelative)) plotCloud(plots, v);else if (Array.isArray(v.predictions) && v.predictions.every(p => Array.isArray(p) && Number.isFinite(p[0]))) plotLine(plots, v.predictions.slice(0, 5000).map(p => p.slice(0, 3)), 'Observed / predicted');else if (Array.isArray(v.rows) && v.rows.length && v.rows.every(p => Array.isArray(p) && Number.isFinite(p[0]))) {
      plotLine(plots, v.rows.slice(0, 5000).map(p => p.slice(0, 3)), v.columns?.slice(0, 3).join(' / ') || 'Calculated series');
      csvButton(plots, v.columns?.length === v.rows[0].length ? v.columns : v.rows[0].map((_, i) => 'column_' + i), v.rows, 'Calculated_series');
    }
    if (x.tool === 'research.crossref' && Array.isArray(v.items)) {
      for (const item of v.items) {
        const line = elem('p', item.title + ' · ' + item.venue);
        if (item.doi) {
          const l = elem('a', ' DOI');
          l.href = 'https://doi.org/' + encodeURI(item.doi);
          l.target = '_blank';
          l.rel = 'noopener noreferrer';
          line.append(l);
        }
        plots.append(line);
      }
    }
  }
  for (const [i, c] of Array.from(plots.querySelectorAll('canvas')).entries()) {
    const b = elem('button', 'Download graph', 'small secondary');
    b.onclick = () => c.toBlob(blob => {
      if (blob) downloadBlob(blob, 'Scientific_graph_' + (i + 1) + '.png');
    });
    c.parentElement.append(b);
  }
  if (plots.children.length) plotHost.append(plotDetails);
  $('verification').textContent = entries.length && !r.presentation?.focused ? `${entries.filter(x => !x.error).length} completed measurements/calculations · ${entries.filter(x => x.error).length} failed. Full data and provenance in report.` : '';
  if (r.storageWarning) $('verification').append(document.createTextNode(' ' + r.storageWarning));
  $('followUp').disabled = busy;
}
